# HCB grant cards

Status: implementation plan.

Bulk-issue HCB card grants to approved Half Life projects.

## Summary

Admins get a **Grants** page with one button that previews every approved project, then creates one HCB card grant per project for the exact BOM total. Each issuance is recorded, auditable, resumable and safe to retry after a lost HCB response.

The existing Airtable integration stays for submission evidence, review status and Loops emails. It has never been a payout path: the YSWS table does not pay anyone, and the only payments are HCB ones.

## What already exists

There is already an HCB v4 client and a manual payout path, but no card creation and no bulk action.

- `src/lib/hcb.ts` – authenticated v4 client with token refresh, top-up, owner lookup, disbursement reads and transaction memos.
- `src/lib/grants.ts` – sends a manual top-up to an **existing** HCB card grant, one project at a time.
- `/api/admin/theme-projects/[id]/grant` – the admin route for that top-up.
- `HcbGrantTopUp` – idempotency and audit record for top-ups.
- `src/app/(platform)/(ops)/admin/users/[id]` – the current manual “Send grant” UI.

What is missing:

- creating HCB card grants,
- bulk issuance,
- batch progress and retry state,
- reconciliation for a create whose response was lost,
- switching `payoutSource` to HCB, after which the legacy top-up is read-only.

## Decisions

- **Funding decision:** design approved and a non-empty BOM.
- **Granularity:** one HCB card grant per project.
- **Amount:** exactly the BOM total, not `grantUsd`.
  - `bomTotalUsd(bomItems, bomTaxShippingUsd)`
  - sum of `quantity × unitCostUsd`, plus tax and shipping
  - converted with `Math.round(totalUsd * 100)`
  - `grantUsd` is stored for audit context only and is never the payment amount.
- **BOM over cap:** the BOM amount is paid even when it exceeds `grantUsd`. If a cap is wanted later, add `Math.min(bomTotalUsd, grantUsd)` in one place.
- **Empty BOM:** excluded.
- **Existing top-ups:** a project with a sent `HcbGrantTopUp` is excluded. The table stays for history.
- **No cards have been sent yet.** This is a clean start for `HcbGrantCard`; the only historical payout path to audit is the manual HCB top-up.

The BOM total is already the figure written to Airtable as `Requested funding` under the `AIRTABLE` source (`yswsFieldsFor` in `src/lib/airtable/submission-fields.ts`), so the amount paid from HCB matches the figure the base records.

## Payout source

The Airtable `YSWS Project Submission` rows carry the evidence, reviewer notes and Loops columns. Under `HCB` they must not carry a payable amount, so `Requested funding` is written as zero.

### Payout source switch

Add a payout source to `ProgramSettings`:

```prisma
native_enum PayoutSource {
  AIRTABLE
  HCB
}

model ProgramSettings {
  // ...
  payoutSource PayoutSource @default("AIRTABLE")
}
```

Update:

- `src/lib/program.ts` – interface and converter.
- `src/lib/schemas/admin.ts` – `programSettingsSchema`.
- `ProgramSettingsForm` and `/admin/program`.
- `src/lib/airtable/submission-fields.ts` – `yswsFieldsFor` writes `requestedFunding: 0` for a design when `payoutSource === HCB`; a build already writes `0`.
- `src/app/api/admin/program/route.ts` – audit the change with before/after values.

`airtableSyncEnabled` keeps its current meaning: whether Airtable rows and Loops columns are written at all. The payout source is separate, so changing it does not stop review and email.

### Enabling HCB

1. Backfill existing approved design rows to `requestedFunding: 0`, so the base never shows a payable figure. Do this before issuing cards.
2. Audit historical payments:
   - every design-approved project,
   - every `HcbGrantTopUp` row.
   Exclude any project already paid by either path.
3. Issue a single test card grant.
4. Enable bulk issuance.

The audit comes before any card is issued, because two payment paths running for the same project is the one failure this plan cannot fix after the fact.

### Legacy top-up path

When `payoutSource === HCB`:

- hide the manual “Send grant” form on `/admin/users/[id]`,
- refuse `sendGrant` for a project that already has a live `HcbGrantCard`,
- keep existing `HcbGrantTopUp` rows readable.

A top-up remains an HCB payment, so leaving it available alongside card issuance would create a second way to pay the same project.

## HCB v4 contract

### Create a card grant

```http
POST /api/v4/organizations/{org_slug}/card_grants
Authorization: Bearer <token>
Content-Type: application/json
```

```json
{
  "amount_cents": 3050,
  "email": "maker@example.com",
  "purpose": "Half Life parts",
  "instructions": "Parts for <project title> – https://halflife.hackclub.com/projects/<projectId>",
  "invite_message": "Your Half Life parts grant is ready."
}
```

Important behaviour:

- Requires the `card_grants:write` scope.
- Draws the amount from the organisation’s balance.
- A recipient without an HCB account gets an invitation instead of an existing card.
- `card_id` is `null` until the recipient activates the card. This is not a failure.
- Validation and insufficient balance return **422**, not 400.
- `201` returns the created card grant: `id`, `email`, `amount_cents`, `status`, `card_id`, `purpose`, `created_at`, `disbursements`.

### Other calls

| Call | Purpose |
|---|---|
| `GET /api/v4/organizations/{slug}` | Read `balance_cents` for preflight |
| `GET /api/v4/organizations/{slug}/card_grants` | Reconcile a create whose response was lost |
| `POST /api/v4/card_grants/{id}/cancel` | Cancel a grant and return the remaining balance |
| `GET /api/v4/card_grants/{id}` | Read one grant’s current status |

The docs are community-maintained, so treat the HCB source as the final authority for field names and status values.

### Request fields

- `amount_cents` – the BOM total in cents.
- `email` – the maker’s HCA email.
- `purpose` – the constant `Half Life parts`: HCB caps a purpose at 30 characters, so the project cannot ride
  there. Reconciliation matches on it being the same constant, and which project a row belongs to is read from the
  instructions instead – a lost create is matched back against email, amount and the same constant, and in that
  light a maker with several same-sized grants within the window reads as a genuine ambiguity rather than a
  retry.
- `instructions` – `Parts for <project title> – https://halflife.hackclub.com/projects/<projectId>`, the maker's
  own project link. Where the deployment names no origin it is just `Parts for <project title>`.
- `instructions` – human-readable, names the project.
- `invite_message` – shown in the HCB invitation email.
- No merchant lock, category lock, keyword lock, one-time use or pre-authorisation on the project batch in v1. Shop cards use the item's merchant allowlist; see **Shop orders** below.
- No `expiration_at` in v1. Expiry is a policy decision, not a default.

## Data model

Add to `prisma/contract.prisma`:

```prisma
native_enum HcbGrantCardStatus {
  PENDING
  ISSUED
  FAILED
  AMBIGUOUS
  SKIPPED
  CANCELED
}

native_enum HcbGrantCardBatchStatus {
  PROCESSING
  COMPLETED
  PARTIAL
  FAILED
}

model HcbGrantCardBatch {
  id              String                  @id @onCreate(cuid(2))
  status          HcbGrantCardBatchStatus @default("PROCESSING")
  fingerprint     String
  totalCents      Int
  issuedCount     Int                     @default(0)
  failedCount     Int                     @default(0)
  ambiguousCount  Int                     @default(0)
  skippedCount    Int                     @default(0)
  createdById     String?
  createdAt       TimestampString(3)      @default(now())
  completedAt     TimestampString(3)?
}

model HcbGrantCard {
  id              String                @id @onCreate(cuid(2))
  batchId         String
  userId          String
  themeProjectId  String
  phase           Phase                 @default("DESIGN")
  email           String
  amountCents     Int
  grantUsdCents   Int?
  bomLineCount    Int?
  status          HcbGrantCardStatus    @default("PENDING")
  hcbCardGrantId  String?
  hcbStatus       String?
  cardId          String?
  disbursementId  String?
  purpose         String?
  error           String?
  claimedAt       TimestampString(3)?
  issuedAt        TimestampString(3)?
  canceledAt      TimestampString(3)?
  supersededAt    TimestampString(3)?
  createdAt       TimestampString(3)    @default(now())

  @@index([themeProjectId, phase], map: "hcb_grant_card_project_phase_live_key", unique: true,
    where: sql`("status" IN ('PENDING', 'ISSUED', 'AMBIGUOUS'))`)
  @@index([hcbCardGrantId], map: "hcb_grant_card_hcbId_key", unique: true)
  @@index([batchId, status], map: "hcb_grant_card_batchId_status_idx")
  @@map("hcb_grant_card")
}
```

Add relations:

- `ThemeProject.hcbGrantCards`
- `User.hcbGrantCards`
- `HcbGrantCardBatch.cards`
- `HcbGrantCard.batch`, `.user`, `.themeProject`

Add a batch relation to `HcbGrantCard` with an index on `batchId`.

Why this shape:

- A batch is one button press: one total, one outcome summary.
- A card row is one attempt. A failed attempt stays attached to the batch that failed; pressing Issue again creates a fresh attempt.
- The partial unique index prevents two live grants for one project, even across two batches or two admin tabs.
- `hcbCardGrantId` is unique so one HCB grant cannot be claimed twice.
- Failed and skipped attempts do not block a retry. Issued and ambiguous attempts do.
- `supersededAt` leaves room for a confirmed reissue after cancellation without losing history.

Also add:

- `AuditAction.ADMIN_ISSUE_GRANT_CARD`.
- `AuditAction.ADMIN_CREATE_GRANT_CARD_BATCH`.
- `AuditAction.ADMIN_CANCEL_GRANT_CARD`.
- New relation names to the omit list in `src/lib/provisioning.ts`.
- New rows counted in `src/lib/project-delete.ts`.

After editing the contract:

```bash
bun run db:generate
bun run db:plan --name hcb_grant_cards
bun run db:migrate
bun run db:verify
```

## Server modules

### `src/lib/hcb.ts`

Reuse `hcbFetch`, the token cache and the timeout handling. Add:

- `createCardGrant(input)` – POST the organisation card grant, parse `201`.
- `listOrganizationCardGrants()` – GET the organisation’s grants.
- `readOrganizationBalanceCents()` – GET the organisation and read `balance_cents`.
- `cancelCardGrant(id)`.
- A `CardGrant` zod schema for the create and list responses.
- A `CardGrantIssueList` type, mirroring `GrantDisbursementList`:
  - `listed`
  - `unreadable`

`unreadable` and “no match” must not be the same answer. An unreadable list means a human has to look; it never means “safe to retry”.

### `src/lib/grant-card-*.ts`

A set of new server-only modules, separate from `grants.ts`. `grant-card-preview.ts` holds `previewCardGrants()`, `grant-card-batch.ts` holds batch creation, `grant-card-process.ts` holds `processCardGrantBatch()`, `grant-card-actions.ts` holds reconcile and cancel, and `grant-card-export.ts` and `grant-card-export-rows.ts` hold the CSV export and its reconciliation.

#### `previewCardGrants()`

Returns:

- eligible projects: id, title, owner id, owner name, email, theme, BOM total, BOM line count, `grantUsd`.
- excluded projects grouped by reason:
  - design not approved
  - no BOM
  - BOM total is zero
  - no `grantUsd`
  - identity not verified
  - fraud flagged
  - already sent through `HcbGrantTopUp`
  - existing live `HcbGrantCard`
- total cents
- fingerprint
- HCB configuration and balance state

The fingerprint is a SHA-256 over sorted `projectId:amountCents:email` rows. The batch endpoint recomputes it, so a stale preview cannot issue a changed amount.

#### `createCardGrantBatch({ adminId, fingerprint })`

One transaction:

1. Recompute the preview.
2. Compare the fingerprint.
3. Create the batch.
4. Insert one `PENDING` row per eligible project.
5. Return the batch id.

The partial unique index is the final guard if two admins create batches simultaneously.

#### `processCardGrantBatch({ batchId, adminId })`

Process a small chunk, around 5–10 projects per call.

For each row:

1. Claim it with a compare-and-set on `claimedAt`. Refuse a row claimed within the last 10 minutes.
2. Re-read the project.
3. Re-check: design approved, BOM unchanged, maker verified, not fraud flagged, no sent top-up, no live sibling.
4. Recompute the BOM total. If it differs from `amountCents` by one cent, fail closed.
5. Call `createCardGrant`.
6. Validate the response:
   - `amount_cents` matches.
   - `email` matches the maker, case-insensitively.
   - `id` is present.
7. On mismatch, attempt `cancelCardGrant`, mark the row `AMBIGUOUS` or `FAILED`, and audit loudly.
8. On success, mark `ISSUED`, store the HCB id, status, card id and disbursement id.
9. Write the audit row in the same transaction as the `ISSUED` update.

Do not auto-retry the POST.

#### Lost response reconciliation

A 4xx is HCB refusing the create, so it is marked `FAILED` straight away. On timeout, network failure or 5xx:

1. Call `listOrganizationCardGrants()`.
2. Match on email, amount, purpose and `created_at` no earlier than the attempt minus five minutes.
3. Exactly one match: mark `ISSUED` and record the HCB id.
4. No match: mark `AMBIGUOUS` too, because HCB can finish a create after our request has timed out. **Check HCB** marks it `FAILED`, retryable, once five minutes have passed since the attempt and there is still no match.
5. More than one match, a missing timestamp or an unreadable list: mark `AMBIGUOUS`.

`AMBIGUOUS` requires a human or an explicit “Check again” action. It never becomes a retry.

#### Cancellation

`cancelCardGrantIssue`:

- calls HCB cancel,
- records `CANCELED` and `canceledAt`,
- writes an audit row.

Add a guard in `unapprovePhase` (`src/lib/review-reversal.ts`): refuse to un-approve a design while a live `ISSUED` card grant exists, and tell the admin to cancel the grant first. This mirrors the existing in-flight top-up guard in `src/lib/review-reversal.ts`.

## API routes

| Route | Purpose |
|---|---|
| `GET /api/admin/grant-cards/preview` | Eligible/excluded projects, total, fingerprint, HCB balance |
| RPC `admin.grantCards.createBatch` (`/api/rpc/...`) | Create a batch from a fingerprint |
| RPC `admin.grantCards.processBatch` (`/api/rpc/...`) | Process the next chunk and return progress |
| RPC `admin.grantCards.createExport` (`/api/rpc/...`) | Freeze a preview into an HCB import file |
| `GET /api/admin/grant-cards/batches/[id]` | Read batch detail (returns `null` when missing) |
| `POST /api/admin/grant-cards/[id]/reconcile` | Re-check an `AMBIGUOUS` row against HCB |
| `POST /api/admin/grant-cards/[id]/cancel` | Cancel a live grant |

The writes use `withWritePermission(Permission.MANAGE_CREDIT, ...)` over REST, or the equivalent write-permission RPC procedure; the reads use `withPermission(Permission.MANAGE_CREDIT, ...)`.

Processing gets `maxDuration = 60` (declared on the RPC route). The client calls it repeatedly until no rows remain. That stays under the Cloudflare 100-second ceiling and makes a closed tab resumable.

## Admin UI

New page: `/admin/grants`, linked in `src/app/(platform)/(ops)/admin/layout.tsx` under `MANAGE_CREDIT`.

Add `MANAGE_CREDIT` to the layout’s `requireAnyPermissionPage` list.

Sections:

1. **HCB status** – configured or not, org slug, current balance, payout source, last batch.
2. **Ready to issue** – project, maker, theme, BOM total, BOM line count, and `grantUsd` for comparison.
3. **Excluded** – counts and reasons, with links to the project.
4. **Issue button** – opens a confirmation modal showing:
   - number of card grants,
   - exact total,
   - HCB balance,
   - a warning that HCB emails each recipient,
   - a statement that one card is created per project.
5. **Progress** – processed / total, amount issued, failures, ambiguous rows, per-row HCB links.
6. **Recent batches** – creator, time, total, issued/failed/ambiguous/skipped, resume action.

Client component: `src/app/components/forms/IssueGrantCardsForm.tsx`, using `useAction`, `sendJsonParsed`, `Modal`, `Table`, `Callout` and `Badge`.

Update `/admin/users/[id]` and the project row so a project shows “card grant issued” beside the existing “grant sent” top-up state.

### Confirmation copy

The modal should say, in substance:

> This creates N HCB card grants totalling $X, one per project, from the HCB balance of $Y. HCB emails each recipient. Projects already paid by top-up or card grant are not included.

Do not make this a single unlabelled button.

## Safety and edge cases

- **Double payment with the legacy top-up** – exclude sent top-ups and hide the manual form under `payoutSource = HCB`.
- **One live grant per project** – partial unique index plus application checks.
- **Identity and fraud** – fresh `isIdentityVerified` and `fraudFlagged` checks immediately before each create. Memoise verification per user within a process call so a maker with several projects is not checked several times.
- **BOM immutability** – the BOM locks after design approval, but still recompute and fail closed on any difference.
- **Invitations** – `card_id: null` is normal. The grant is issued; the recipient has not activated a card yet.
- **Owner mismatch** – cancel immediately and surface the row as ambiguous if HCB reports a different email.
- **Rate limits** – process sequentially or with concurrency 2. Never auto-retry a create on 5xx.
- **Token rotation** – HCB rotates refresh tokens. A long batch can outlive the cached token. Persist the rotated token in production, and let the admin resume if a run fails.
- **Permissions and PII** – `MANAGE_CREDIT` is ADMIN-only by default. Emails stay on admin surfaces.
- **Audit** – one row per issued grant with batch id, project id, amount, email, HCB grant id and card id.
- **Expiry** – omitted in v1.
- **Cancellation** – cancelling returns the remaining balance to the organisation. Record it; do not silently delete the row.

## Tests

### Unit

`src/lib/hcb.test.ts`

- create response parsing,
- 422 mapping,
- email mismatch,
- reconcile landed / absent / multiple / unreadable / undated.

`src/lib/grant-cards.test.ts`

- BOM total to cents,
- tax and shipping included,
- zero or empty BOM excluded,
- design not approved excluded,
- already topped-up excluded,
- fingerprint changes when amount or email changes,
- one live grant per project.

### Database

- two concurrent batch creations produce one live row for a project,
- two process calls do not both call HCB for the same row,
- a failed row can be retried,
- an issued row cannot be reissued,
- an ambiguous row blocks a retry until reconciled.

### Mock HCB run

With `HCB_BASE_URL` pointed at a local fixture server:

- `201` success,
- timeout after creation; reconciliation marks it issued,
- `422` insufficient balance,
- invitation response with `card_id: null`,
- owner email mismatch cancels and marks ambiguous.

### Commands

```bash
bun run typecheck
bun run lint
bun test --conditions=react-server src
bun run build
```

## Rollout

1. Add HCB scopes and confirm `HCB_ORG_SLUG`, balance and refresh-token persistence.
2. Ship schema, HCB client and preview with bulk issuance disabled.
3. Set `payoutSource = HCB` in staging.
4. Backfill staging Airtable rows to zero and issue one card grant.
5. Verify the HCB card, invitation, local row and audit row.
6. Repeat in production: switch source, backfill, issue one.
7. Enable bulk issuance.
8. Keep the legacy top-up route read-only for history.

## Definition of done

- `/admin/grants` previews approved projects and excludes every ineligible one with a reason.
- The amount shown and issued is the BOM total, including tax and shipping.
- One card grant is created per project, exactly once.
- A double click, two tabs or a retried request cannot create a second grant.
- A lost HCB response is reconciled before any retry.
- Every issue writes an audit row with the HCB grant id.
- Airtable no longer carries a payable amount for Half Life designs.
- The manual top-up path cannot pay a project that already has a card grant.
- The admin can resume a batch, reconcile an ambiguous row and cancel a grant.

## Open items

- Whether a BOM total above the tier cap should be paid in full or capped at `grantUsd`.
- Whether card grants should expire at the end of the season.
- Where to persist the rotated HCB refresh token in production.

## Superseded export rows

`hcb_card_grant_export_row` holds one row per card in a CSV export. A project has at most one **live** row (`supersededAt` is null), enforced by a partial unique index, so a second export cannot pay it twice. When a card is cancelled on HCB, its row is superseded rather than deleted: the history stays, and the project can be paid again. The wave preview, the starter export and the reports count only live rows.

A CSV row is live from the moment its file is generated, but HCB only creates the card when the file is uploaded. A file that was never uploaded therefore blocks its projects from being paid. `bun run grants:reconcile-csv` lists the organisation's card grants from HCB and matches each live row by maker email and amount, counting only grants with a Half Life purpose. A row with a matching grant is kept, its card row is recorded (see below), and a Week 1 starter's `Funding given` is raised to that card. A row with no matching grant is superseded, so its project can be paid again. A row HCB cannot settle (fewer grants than rows, a grant with its owner or purpose hidden, or several rows for one maker and amount whose grants' purposes do not name the projects) is reported and left alone. It is a dry run unless `--apply` is passed.

A canceled grant counts as a match only when HCB shows its balance going back, or shows that it was spent to nothing. A maker's return and an expiry both leave HCB's status at `canceled`, and that card was paid and spent from before the balance came back; treating it as no payment would supersede a row HCB already paid and offer the project a second card. The reconciler reads the disbursements of the canceled grants that could pay a live row (one request each, before the first write) and names the returned ones. A grant cancelled with nothing left on it has no return to show, because HCB only sends money back when there is a balance. An activated card with a zero balance was paid and spent, so it counts as a match too, the same as the buffer sync treats it. Any other canceled grant with no return is still no evidence.

A grant's amount also moves after it is issued: an admin can withdraw part of it, and a hand top-up raises it. The amount on the row was the amount HCB was asked for, so the reconciler reads the funding disbursement of every grant whose maker has a live row but whose current amount finds none of that maker's rows, and offers the amount HCB first gave it to the match as well. A withdrawn grant therefore still pays the row it was issued for, and a grant that never matched the row's amount (a different card, topped up later) is still left alone. Like the returns, these reads happen before the first write; only an amount a live row was written for is kept.

A withdrawal counts as money back to the organisation only when a member of the organisation's HCB team requested it. The memo ("Withdrawal from grant to …") does not say who asked, so the disbursement's sender is matched against the team, read from the organisation's `users` because HCB refuses the app's token on the organizer positions endpoint (`listOrganizationUserIds` in `hcb.ts`). A fulfilment payee is on the team but is paid for parts, so its account is excepted by id (`FULFILMENT_PAYEE_USER_IDS` in `hcb-disbursements.ts`, first Printing Legion): a withdrawal it requested is spend. A withdrawal with no requester given is spend too, so it is never paid as coins.

The card row the CSV import never wrote: uploading a file is what creates the cards on HCB, so the site records only the export row at generation time and has no `hcb_grant_card` row for the card that lands. That left a CSV-paid project reading **awaiting funding** for ever, because the funding stage is decided from the card rows. On `--apply` the reconciler records one card row per landed row, in a completed batch of its own (audited as `ADMIN_CREATE_GRANT_CARD_BATCH` with `source: "csv-import-reconcile"`), `ISSUED` while HCB still holds the grant and `RETURNED` once the balance has gone back, with the grant id, HCB's status and what the return left spent. The funding stage then reads funded, the card shows in the batch and issued lists, and the coin pass reads the returned card instead of matching it through the legacy export path. A project that already holds a live card is skipped, so nothing is paid twice.

Buffer top-ups: money added by hand on HCB straight into a card grant, usually within the tier plus the BOM margin. HCB's grant amount includes them, so a grant's amount is no longer the amount it was issued for. The `hcb-buffer-sync` job (daily, at 07:20 UTC, `POST /api/integrations/hcb-buffer-sync`) reads every card grant's disbursements, marks any grant handed back or converted to a reimbursement as `RETURNED` and stores HCB's status on it, and pays the coins a handed-back grant earns (`GRANT_RETURN_COINS`, the design's cap less what its cards spent, whole coins only; no coins for a project with no tier, no approved grant, or a declined grant, or a converted grant), and records each top-up memo "Topup of grant to …" in `hcb_buffer_top_up`, once per disbursement. Spend recorded for a tracked card is what HCB's disbursements show it was granted (the amount first given plus every top-up that landed, buffer or site) less everything HCB sent back, returns and admin takebacks alike, so a takeback is not counted as maker spend, and a row written for a planned total that already includes a later top-up (a $10 PCB grant since topped up to its planned value) does not count that top-up a second time, with a returned row's spend recomputed each run so a figure recorded under the old row-amount sum is corrected, and a design with another card still issued is held until that card comes back, so its entitlement is paid once at cap less total spend rather than paid and clawed back. Money Half Life sent itself (`HcbGrantTopUp`) is a payment and is not recorded there. A card cancelled with a zero balance has no return transfer on HCB, so the sync reads the balance of each cancelled grant with no return and counts a zero one as returned (`canceled with nothing left`), whoever cancelled it. Buffer top-ups never block a card and never count against a maker's entitlement. The reconciler takes them off a grant's amount before it matches the grant to a CSV row, so run the sync before the reconciler. Starter `Funding given` is not changed by them. A grant issued before cards were tracked (`hcb_grant_card` starts on 29 Oct) has no row, so the sync matches a returned one to its project through the CSV export row with the same owner email and amount, offering the amount HCB first gave the grant as well as its current amount net of top-ups so a withdrawal does not hide it, and pays it under the same rules. A grant that matches no row, or more than one, is left alone.

### Refreshing project card purposes

Older project cards carry an earlier purpose: the `HL:` marker, the maker's project link, or the bare `Half Life parts` line. `bun run grants:refresh-purposes` rewrites them to the current `Half Life parts – <title>` wording. Dry run unless `--apply` is passed; `--limit N` writes at most N.

A card is rewritten only when the purpose HCB shows is one Half Life wrote and nobody has changed it: the purpose recorded on the row, or, for a row from before that was recorded, one of the project's known old wordings (`legacyGrantCardPurposes`). Anything else is an edit and is left alone and listed. Canceled grants are skipped. After each rewrite the row's `purpose` is updated, since reconciliation matches on it.

Instructions are not rewritten. HCB's show response does not include `instructions` (it is write-only on the v4 API), so an edit to them on HCB cannot be seen, and a rewrite could overwrite one. Shop prize cards are not covered either.

The write is not audited yet: recording it would need a new `AuditAction` value and a migration, so the script's tab-separated report is the only record.

Starter cards are issued through `scripts/starter-funding-export.ts`. With no flags it prints the HCB import file for starters who need a new parts + PCB card, and writes a report of every starter's target and owed amount. `--record` records those new cards on the site before the file is used, so the site and HCB agree. `--confirm <file>` records the totals an admin confirmed on HCB after a manual top-up. It refuses the whole file on any problem and is a dry run unless `--apply` is passed. A confirmed total supersedes the live row it replaces, in one transaction, so a project is never paid twice and never left without a live row.

## Shop orders

### Legacy orders (placed before the delivery choice)

Orders placed before `deliveryPreference` existed keep it null, and nothing sets it until the countries we can ship to and the start of fulfilment are settled. The **Legacy DMs** tab on `/admin/fulfillment` messages those buyers on Slack. Each buyer gets one DM listing their open legacy orders, with a ship it and a grant card button per order.

`LegacyShopDm` records every DM sent or tested, and `LegacyShopDmOrder` each order a DM lists. A partial unique index on the order allows only one PENDING or SENT row, so an order is never messaged twice. A failed post releases its orders. A button press is stored on the DM's order row as the buyer's `choice`. It does not touch the order, and only the buyer the DM went to can press it while the order is still open.

A shop order can ask for its value as a card instead of shipping (`ShopDeliveryPreference.GRANT_CARD`). The order carries `grantCardCents`, fixed at purchase to the coins it spends, a dollar a coin. The card is issued for those coins, not the item's cost to us, so an item with no cost can still be bought as a card. Only an order with no coins is refused at checkout. The HCB purpose is `Half Life prize – <item>`, the instructions name the order, ask the buyer to purchase the item and link to the order's row on the buyer's orders page (`<origin>/shop/orders#order-<id>`, when an origin is configured), and the invitation names the item too.

`HcbShopGrantCard` is that card's record: one row per attempt, and at most one live row per order. Staff issue it from the order's panel on `/admin/fulfillment`:

- **Issue** claims a pending row under the buyer's credit lock, rechecks the order, the account and the HCB balance, creates the grant and records it. Recording the card marks the order fulfilled in the same transaction, so the buyer can no longer cancel it. Pressing Issue again resolves to the card already issued rather than making a second one.
- **Check HCB** reconciles an ambiguous, failed or abandoned attempt the same way the project batch does. A failure that may have committed is never retried before the list has been read, and a grant HCB does not list counts as absent only once five minutes have passed since the attempt.
- **Cancel** reads what the card has spent, then returns the remaining balance to the organisation and records the spend on the row. A cancelled shop card is not reissued automatically, so the part the buyer already spent cannot be paid twice. If nothing was spent, the order is reopened to pending, so it can be shipped, refunded or cancelled as usual. If anything was spent, the order stays fulfilled and an admin settles it. Coins the buyer paid to top the card up come back in the same transaction when nothing was spent, to the pots that paid and once only. An unsettled top-up by hand refuses the cancel (see **Unsettled top-ups by hand**). Coins for a top-up audited as unconfirmed, as they were before that, come back only if HCB's granted amount shows it landed. Otherwise they stay taken, and the cancel's audit row says how many (`topUpCoinsHeld`).

The amount is the order's, not a BOM, so shop cards do not appear in the project preview, batch or CSV export. `claimedGrantIds` includes them, so a reconcile on either path cannot pair a shop grant with a project row or the other way round.

**Card batch** (`/admin/fulfillment?tab=batch`) sends the waiting cards a whole item at a time. It reads only orders whose buyer chose a grant card, still pending or on hold, and not already carrying a live or settled card; an order with no coins, one already ordered or sent, one with a card to check on HCB, or one with a payout block is listed as not sendable with the reason rather than dropped. Each item's orders form one panel with the item's current allowlist filled in, and that list is required: a bulk send may not leave the lock empty, because an empty lock would quietly make every card in the run unrestricted. The list is saved back to the item when the box is left ticked, so later orders inherit it. A send is capped at 25 cards.

Every order still goes through the single-order Issue, one after another, with the panel's allowlist passed as the attempt's lock. That keeps the claim, the HCB check, the audit row and the order's move to fulfilled per order, and one failure leaves the rest of the run alone while its order stays on the page with HCB's reason. The allowlist is stored on the attempt, so a later reconcile checks the lock the card was issued with rather than the one snapshotted at purchase.

An item can carry `grantCardMerchantIds` from the shop item editor. The list is snapshotted onto the order at purchase and onto the card attempt, then sent as HCB's comma-separated `merchant_lock`. After issue the card follows its item: see **Prize card top-ups** below. An empty list creates an unrestricted card. HCB returns both the card's own lock and the effective allowlist (`merchant_lock` and `allowed_merchants`), and issue verifies both before recording the card. A mismatch cancels the grant and marks the row ambiguous. `Check HCB` matches on the same lock, so a grant with a different allowlist cannot settle the attempt.

The allowlist is an OR with HCB's category and keyword locks: setting those on the same card widens it rather than narrowing it, so shop cards send only `merchant_lock`. An organisation-wide merchant setting is unioned into every card and cannot be narrowed per card, so keep it empty when different items need different vendors. A merchant lock restricts where the card can spend, not what it buys; it also does not cover a courier that bills shipping separately unless that courier's ID is in the list.

A refund is refused while the order has a live card, whether the buyer cancels or staff reject it. Refunding would leave the buyer with the coins and the card. A cancelled card only allows a refund when it spent nothing: one that was used keeps the refund blocked, because the buyer already had that value.

Shipping is refused while a card is live, and a card is refused once the order has been ordered from a vendor or sent, so an order is paid either by card or by post, never both. Card issue, cancel and refund all take the buyer's credit lock, the same one shipping and refunds take.

### One-time cards

Every card issued for a shop order is one-time. It is created with `one_time_use: true` on HCB, and `HcbShopGrantCard.oneTimeUse` records it. A one-time card works for a single purchase, so it is issued for the coins its order spent, a dollar a coin, and nothing is topped up after it. The item's cost to us does not size the card.

Cards issued before this have `oneTimeUse` false and stay reusable. `scripts/backfill-shop-grant-card-one-time.ts` turns them one-time. It is a dry run unless `--apply` is passed, and it only flips a card that nothing has been spent from, that is still open and the buyer's, and that already holds its order's coins. A card that has been spent from, or is still short of its coins, stays reusable: the top-up sweep below funds it, and a later run flips it once it is funded. Each flip is made on HCB first, then recorded on the card and in the audit log as `ADMIN_UPDATE_GRANT_CARD_ONE_TIME_USE`.

### Prize card top-ups

Cards issued before one-time cards were sized at the item's cost to us, not the coins they were worth. `src/lib/shop-grant-card-topup.ts` tops each such reusable prize card up to the coins its order spent (`ShopOrder.totalCredits`) plus any the buyer paid to top the card up by hand, by the difference between that and what HCB has granted the card. One-time cards are sized at their coins up front and are never topped up. This sweep is to be retired once the backfill has flipped every card it can, so until then it keeps topping up the reusable cards that are still short. HCB's granted amount is `amount_cents`, which includes any top-up made on HCB by hand, so nothing is paid twice, and a card that has been partly spent is still topped up by the full difference. A card is never reduced: one already at or above its coins is listed and left alone.

A card is topped up only when all of these hold: the card is `ISSUED`; its order is `FULFILLED`; HCB shows the grant open, owned by the buyer; the buyer is verified and not blocked; the item has a merchant list; and the card's HCB `merchant_lock` matches that list. An item with no list never tops up, because extra money on an unrestricted card could be spent anywhere.

**Merchant locks follow the item.** When an item's list changes, every live prize card on it is updated on HCB with `PATCH /api/v4/card_grants/{cdg_id}`, in the same run, before any top-up is planned. The lock HCB answers with is checked against the list asked for, and the card's record changes only once they match. A lock is set outright, so a refused or lost request is retried on the next run, and one retry is made straight away. An item with no list never pushes an empty lock out, and a card HCB reports no lock for is left alone.

**Releasing one card.** An admin can take a single issued card off its item's list from the fulfilment sheet (**Release merchant lock**). The card's lock is cleared on HCB, the card is marked `merchantLockReleased`, and its stored list is emptied. A released card is skipped by the lock update and is never topped up, so nothing is pushed back onto it. Only that card is exempt: the item's list and every other card on it keep following the list. The flag is written before HCB is changed, so a run that starts in between leaves the card alone. If HCB does not clear the lock, the flag is taken off again.

**Runs.** `POST /api/integrations/shop-grant-topup` (scheduled) and `POST /api/admin/shop/grant-cards/top-up` (admin, from the fulfilment batch tab) share one code path. `?dryRun=true` returns the plan and writes nothing; the admin panel shows that preview before its send button is enabled. A live run:

1. settles any top-up whose request stopped before its outcome was recorded, by reading HCB back;
2. replaces the locks that differ, at most 25 per run;
3. plans again, so each top-up is judged on the lock HCB now holds;
4. refuses before sending anything if the batch is more than HCB holds;
5. sends at most 10 top-ups, each claimed first, re-read against HCB, owner-checked, and read back if its response is lost.

A top-up that HCB refused is marked failed and retried on the next run. One HCB did not answer, and does not show yet, stays in flight: the first run at least ten minutes later reads it again and marks it sent, or failed and safe to retry. Each top-up holds the same per-card lock as a top-up by hand and a cancel, and a card that is busy is left for the next run. One whose outcome cannot be read back, because HCB's amount matches neither before nor after, stays in flight and blocks its card. It is listed in the top-up panel with HCB's current figure, and an admin settles it there as landed or not landed, with an audit row. Top-ups are planned from HCB's granted amount, so a wrong answer leads to a top-up on the next run, never to more than the coins the order spent.

Every top-up writes `HcbShopGrantTopUp` (one row per attempt) and an `ADMIN_TOP_UP_SHOP_GRANT_CARD` audit row. Every lock change writes `ADMIN_UPDATE_GRANT_CARD_LOCK`. The buffer sync counts these top-ups as Half Life payments, so they are not recorded as hand-made buffer top-ups.

### Unsettled top-ups by hand

A top-up an admin sends by hand, of a parts card or a prize card, writes a `GrantCardOpenTopUp` row in the transaction that takes the maker's coins, and deletes it in the one that records the outcome. A row left behind means the request was cut off in between, or HCB's answer was lost and reading the grant back showed neither the old amount nor the new one, so HCB may or may not have the money (`src/lib/open-top-up.ts`). Until it is settled the card takes no top-up, no cancel and nothing from the sweep.

An admin settles it on `/admin/grants?tab=maker`, on the user's Grant cards tab, or with the MCP tool `admin_grantCards_settleTopUp`, after checking the grant on HCB. **It landed** writes the audit row that was never written, so unspent coins can come back later as usual. **It didn't land** gives the coins back to the pots they came from, and is refused for the first ten minutes, because HCB can still finish a request that has ended. Nobody can settle a top-up of their own card.

## Refunds on returned cards

Sending is off until **Reissue refunds on returned grant cards** is ticked on `/admin/program`. While it is off, each sync logs what it would send (`reissue is off, would send …`), and those projects are still held back from the coin pass. Read that list before switching it on: every past refund that qualifies is sent on the next run.

A merchant refund can reach a grant after its maker has returned it. HCB sweeps what is left on a cancelled grant back to the organisation under its own system account, and the `hcb-buffer-sync` job then sends that amount to the maker as a new card with the returned card's email, purpose and instructions (`lib/grant-card-reissue`). Money still on the grant is not reissued until HCB has swept it. The step runs before the coin pass, which pays nothing on a project while its refund is owed. Coins the maker paid to top up the returned card are worked out as if the refund were still spent, both while it is owed and once it has gone out as a card, so the same money is never returned twice. The new row's `reissueOfId` names the returned one and is unique, so each returned card is reissued once; a reissued card that is returned and refunded is reissued in turn.

Nothing is sent when the refund is under $1, was already paid as coins, the design is no longer approved, funding was declined, the maker is blocked from payouts or unverified, the project has another card, or HCB holds an active grant for the maker that the site did not issue. A create that failed, whether HCB refused it or its answer was lost, is retried on a later run, at least ten minutes after the attempt and after reading HCB's grant list; an ambiguous one waits for a person. Shop cards and grants with no card row (issued by CSV before 29 Oct) are not reissued. `?dryRun=true` lists what would be sent under `reissues`.

Because the sync does this, do not also pay such a refund by hand with a grant or a coin adjustment: a coin adjustment is not visible to the check.
