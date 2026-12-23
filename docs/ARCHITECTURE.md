# Architecture notes

Short version of the decisions that are not obvious from the code, and what each one is defending against. Most were learned from reading `hackclub/siege` and `hackclub/stasis`, the two sibling program platforms.

## Postgres is the source of truth; Airtable is a sink

Both siege and stasis are described as "Airtable programs" and neither uses Airtable as its datastore. Airtable holds three things in both: the RSVP funnel, the `YSWS Project Submission` rows Loops reads, and a few ops-curated tables the app only reads. Everything transactional is Postgres.

That split is not incidental. Airtable has no transactions, no unique constraints, a 5 req/s cap and 100 records per page. The review claim lock, the credit ledger and shop purchases all need exactly the guarantees it lacks.

## The ledger reconciles to a target instead of reversing

`reconcileGrant(tx, { userId, themeProjectId, kind, target })` appends one delta row so that `SUM(amount)` over that triple equals `target`. Approving a build five times converges on one balance; un-approving is the same call with `target: 0`.

Stasis instead pairs each ledger kind with a `*_REVERSED` twin and cancels by hand, which means every aggregate over the ledger has to remember to include the twin. Its `lib/currency.ts` carries a long comment about the query that forgot:

> Do NOT compute this by summing every DESIGN_APPROVED entry: no build approval ever nets out a project-less credit, so a blind sum overcounts forever and hides real spendable bits once the credit has been spent.

Having no reversal code path means there is no reversal code path to get wrong. `bun run verify:ledger` asserts the property end to end.

## Credit mutations take a per-user advisory lock

The balance is `SUM(amount)` over an append-only table, so there is no row a transaction can lock, and Postgres's default READ COMMITTED lets two concurrent transactions both read the same pre-existing balance and both commit. The first version of `purchase()` relied on `@@unique([shopOrderId, kind])` and was wrong: that constraint stops one order being charged twice, but two concurrent purchases mint two different order ids and collide with nothing. Eight parallel requests bought eight things with one balance.

`lockUserCredit(tx, userId)` takes a `pg_advisory_xact_lock` as the first statement inside every transaction that reads a balance and then writes against it – purchase, refund, admin adjustment, and the review reconcile. It releases with the transaction, including on rollback. `scripts/verify-ledger.ts` fires eight concurrent purchases and asserts exactly one succeeds.

## Tiers are assigned at design approval

The tier's dollars are parts money. A participant cannot buy components for a build whose budget has not been decided, so the tier lands when the design is approved. The `YSWS Project Submission` row for the Design stage is the one that carries `Requested Grant Amount`, and the Build row is written at zero.

## Banking is paced by the printer, not by the tier

A tier decides one thing: how many of a design week's hours the project itself eats. Everything above that funded block banks toward a machine, and how much has to bank each week is a property of the machine, not of the tier – so Tier 1 and Tier 3 both reach a Bambu P1S, and Tier 3 simply has more funded hours underneath the same banking.

It used to be a tier property (a fixed 2, 5 or 10 hours a week), which quietly made the expensive machines unreachable from Tier 1 and over-funded the cheap ones from Tier 3 – and sized the whole programme against a 175-coin printer that was not the price of anything. The cheapest machine on the budget sheet is $218.90.

`lib/config/printers.ts` is that sheet transcribed, column for column, and the identity it has to keep is: five design weeks at a goal's banking rate, plus five build weeks of `BUILD_HOURS`, clears that goal's price. `verify:ledger` checks it for all eight machines, because the failure mode is a season that ends with no printer and no error message.

Banked hours round UP to coins. The sheet paces in fractions and coins are whole; flooring costs a coin a week, which leaves an A1 Mini saver one coin short of the machine the goal tracker spent ten weeks promising them.

## The trail is derived, not stored

The platform's shape – how many nodes a week has, where the progress reels fall, which node is live, what is locked and why – is computed by one pure function (`lib/curriculum.ts`) from one map of checkpoint states. The server's only job is to say which checkpoints are done and with what; `lib/queries/store.ts` reads that map out of the projects, sessions, posts and submissions that already exist.

There is deliberately no checkpoint table. It would be a second source of truth for "has this week had its idea reel", and the first time the two disagreed the trail would lie to someone about work they had really done.

Reels bind to their node by `Post.checkpointKey` rather than by counting posts of a kind: the 5h and the 15h reel are both `PROGRESS`, so counting would tick the 20h node the moment the 10h one landed.

## Three hours sources, two ways to double-count

- **Journal + Hackatime are additive**, so a session whose time is already tracked by a linked Hackatime project must not also count as journal hours. `WorkSession.hoursSource = HACKATIME_TRACKED` marks those; they still exist as a journal entry and as evidence, but contribute zero. Stasis sums both unconditionally and relies on reviewers noticing.
- **Timelapse is evidence, not a bucket.** Its duration is never added to a total; it becomes a coverage ratio against claimed time. `coveredSeconds` (wall-clock time represented) is stored separately from `runtimeSeconds` (the video's length), because stasis stores only the runtime and then reports it as hours – so a 30× timelapse of eight hours displays as 0.27h and looks like the participant did nothing.

Approving refuses outright when Hackatime data is stale, rather than treating a failed fetch as zero. Stasis's client returns 0 on any error including a timeout, and that zero flows into the hours field on the grant row with no trace: a blip during an approval silently underpays someone. It likewise refuses when the overlap with Lapse recordings could not be checked (an unwindowed or unmeasured recording): lapse-covered heartbeats left in the total are hours nobody can point at a devlog, so the decision waits for the check or for a reviewer's explicit hours.

## Weeks are derived, themes are constants

Week number is counted in program-timezone calendar days from the program start's UTC date: a week flips at midnight in the program's timezone, the same instant its deadline closes. There is no `Week` table: a week is not something anyone edits, and a row would only create drift between the database and the copy on the dashboard. Siege has run a 14-week program on exactly this.

Deadlines are **soft**. The week schedule drives what the dashboard highlights and stamps an `onTime` flag on submissions for analytics. Nothing gates on it – a late joiner has to be able to finish, and someone doing week 3's theme in week 5 lands on the same row they would have in week 3. Hard gating is one settings toggle plus per-user and per-project `submissionExtensionUntil` columns, which stasis added after doing manual database surgery for every extension request. A per-week `week_extension` row covers the case those two cannot: an admin granting time on a week the participant has not started, and so has no project row to hang it on.

A **return grants its own extension**: a phase sent back as `update_requested` writes a week onto the project's `submissionExtensionUntil`, so a maker asked to fix late work can actually resubmit it, and an admin's un-approve or reopen does the same. It is the project that carries it rather than the account, so only that project's weeks reopen. Only a decision and an admin's un-approve or reopen write it, so a transient revert in between asks the maker for nothing, and a replay of an old decision cannot reopen weeks months after they closed.

## Build may be submitted before design is approved

With five concurrent themes sharing one review queue, gating submission on approval turns a reviewer-capacity problem into a participant-blocked problem: someone sits idle through their build week waiting on the queue. So submission requires only that the design has left `draft`. **Finalising** a build still requires the design to be approved, so the ordering invariant holds where money is involved and not where it only costs people time.

## The submit gate re-checks the repo, not the form

`submitPhase` runs `checkRepo` again rather than trusting the submit sheet: a public repo, a README with at least 200 characters, three lines and two images, and the file kinds the theme needs. The README BOM table is a warning, not a block – the BOM CSV is what the PCB week requires. The CAD source list is deliberately limited to editable files from accepted tools: Tinkercad, OpenSCAD, Blender and STL-only submissions fail the source check. A starter project still carrying the starter's own description is refused before the review queue, because the maker has not said what they changed; the comparison ignores case, whitespace, zero-width characters and typographic variants but not an added sentence. A build hand-in carries its evidence with it rather than as a feed reel: the demo video is attached to the submission (`demoVideoKey`, a checked upload in the posts folder), and the unified row's Playable URL is read back from that hand-in. A maker who says the build does not work yet hands in a failure write-up instead – what broke (`failureWhatBroke`) and how they would fix it (`failureHowToFix`), at least `BUILD_WRITEUP_SECTION_MIN_CHARS` characters in each half – and that waives the video at submit and the Playable URL at T2. Hand-ins from before the write-up was split carry the whole thing in the submission's notes at the older `BUILD_WRITEUP_MIN_CHARS` floor, and `hasBuildFailureWriteup` still reads those as failure write-ups, so the older hand-ins keep their waiver. A forced submit skips the gate, because an admin cannot attach the maker's video; T2 is where such a build is stopped. Hand-ins from before demo videos were attached left theirs as a closing reel, read as a fallback until `build-demo:backfill` copies the key onto the hand-in.

## Live switches are database rows, not env vars

Submissions open, shop open, event start date and the Airtable kill switch live in `ProgramSettings` and are edited at `/admin/program`. Stasis put its submission gate in `SUBMISSIONS_CLOSED` and `lib/event.ts` records the outcome: the variable "was never flipped in Coolify and submissions silently stayed open for two weeks". A row with a toggle and an audit trail cannot be forgotten in a dashboard.

Tier values are the deliberate exception: they are code, because an ops person editing a currency field at 2am must not be able to change what everyone gets paid with no review and no record. Every review freezes the numbers it used onto `SubmissionReview`, so changing them never rewrites history.

## Airtable writes

- An adopt-or-create keyed on `(email, project name, stage)` under a Postgres advisory lock per `(project, phase)`, not a plain read-then-write. Two concurrent writes – an admin double-click, a retried request, the submit hook racing the retry job – would both read zero rows and both create, putting duplicate grant rows into the payout sink. (Airtable's `performUpsert` on a `(Half-Life ID, Stage)` field pair is the better key when those fields exist; the lock is what makes the current key safe.)
- `typecast: false`, or a typo in a theme name silently adds a sixth option to the single-select.
- A `Justification - …` column is written with what we hold and left alone when we hold nothing: the column is omitted from the payload rather than written blank. Airtable reads an empty string as "clear this cell", and the base is the only place the evidence for the pre-season rows exists – their Lapse links came from the form and were never handed to Postgres as timelapses. The pipeline merges these columns into one `Automation - Unified Justification` blob, so a column left empty is a gap in the justification a grant reviewer reads rather than a cosmetic one. The one exception is `Justification - Specific Technical Features`: it is written only by the decision mirror, carrying the reviewer's own technical-features box and nothing of the maker's account.
- Deletion from the shared unified base goes by exact record id, captured from `Automation - YSWS Record ID` before the local rows are removed. Code URL is not unique across programs, and here all five of a participant's themed projects may live in one monorepo.
- One shared token bucket plus retry-with-backoff, ported from siege. Stasis has no rate-limit handling at all; siege's per-job `sleep 0.25` only works because its sync is a single serialised job.
- Failures write an `AIRTABLE_SYNC_FAILURE` audit row and are replayable from `/admin/program` and by the hourly retry job, because approval and the row reaching Airtable are separate steps and only the first one is transactional. A review decision is replayed from where the phase stands now, not from what failed, and only when its row does not show it yet, so a maker is never emailed twice or told about a decision since reversed (`lib/airtable/decision-replay`).
- The writes made after the row exists are the Loops columns: the status, set by a decision once it applies on the maker's side (a return or rejection at T1, a console approval at T2, an admin's un-approve or reopen), the reviewer's note the email quotes, and the two `Loops - Override - …` columns that carry the project name and week. A console approval is recorded and its numbers frozen at T1, but its row only moves to `T1 Approved` (status alone, which Loops does not email on) until T2 writes `Approved` and the note with the send, so the maker hears the decision only after the final check (see the T2 paragraph). The reviewer's internal note (the "Justification notes" field, stored as `reason`) is written to `Justification - Additional Justification` with the decision and cleared when the decision no longer stands, because the pipeline merges that column into the grant reviewer's unified justification. For an approved row, `Optional - Override Hours Spent` is always written: the approved hours when a review cut the claim, else the claimed (self-reported) hours, so it is never blank. When hours were cut, `Justification - Deflation Justification` says why: the column quotes the reviewer's deflation reason, or the review's internal note when there is none, and never the maker-facing note, which belongs to the Loops column and the email; a reversal clears both. When the row has no Hackatime or Lapse evidence, `Justification - Alternate Tracking Method` names the devlog method and time; tracked evidence clears it. It stays a statement of the method, not a review note. The reviewer's technical features are written alone to `Justification - Specific Technical Features`, verbatim, replacing whatever an earlier account put there. The override values carry a zero-width stamp, because email-tools only forwards a field whose value changed and a repeated decision on the same project would otherwise be invisible. They go through `mirrorReviewDecision`, which tries the status, note, overrides, hours and alternate method together and then keeps the status load-bearing with fallbacks, so a notes or override column that refuses its value cannot cost the status its update. Best-effort and never throwing: the review is committed in Postgres first, and a base that is briefly unreachable must not roll back or repeat a decision that has already been applied.
- A decision made on Half Life's own review screen also writes a justification in Fabricate's format to `Optional - Override Hours Spent Justification`: when and by whom it was approved, the time evidence, every devlog with its claimed and approved hours, and each entry the reviewer cut with that entry's deflation note, ending with a sign-off the server appends (`lib/review-platform/justification`). The pipeline sends that column in place of every `Justification - …` column, which is the only way per-entry deflation reaches the unified database – the formula has one deflation slot. The text is kept on the review (`SubmissionReview.justification`), and a reversal clears the column only when a website approval wrote it.
- Website approvals then wait at T2 (`/reviews/unified`, ADMIN only through `REVIEW_UNIFIED`), Fabricate's unified review: an admin who doesn't own the project (they may have made the T1 call) checks the fields the unified database receives, corrects any, picks up to three screenshots, and approves, which writes the row and ticks `Automation - Submit to Unified YSWS`. T2 is also where a console approval applies: the phase moves to `approved`, the frozen hours, coins and grant land, and the row's status and note are written with the tick, so the maker hears the decision only after this check. An approval made before the hold existed was applied at T1 and still sends from T2 without a second email, because the status it writes is already on the row. Corrections are kept on the approval (`SubmissionReview.unifiedOverrides`) and laid over every later write of the row while the approval stands. Approvals whose row already has `Automation - First Submitted At` (ticked by hand in the base) are marked as sent when the queue is read, except a held approval: it has not been applied, so it stays until an admin applies it here. The approval is checked to still stand right before the tick and again when it is stamped; one taken back in between has its tick removed and is listed on `/admin/program`, because the pipeline may already have copied the row.

## RSVP is write-behind

Every RSVP lands in `RsvpBuffer` in Postgres and is drained to Airtable by a job. Stasis writes through synchronously inside the request handler, so a rate-limited Airtable becomes a failed signup – and only falls back to Postgres when someone flips an env var by hand.

## Auth and guards

Hack Club Auth is one provider carrying identity, Slack ID, YSWS `verification_status` and (optionally) address and birthday, which replaces siege's separate Slack-OAuth-plus-identity-vault dance.

It answers with two names, and the site shows one of them. HCA's `nickname` claim is copied to `User.displayName` at every sign-in and is what every surface renders, through `lib/display-name`; `User.name` keeps the full "first last" string for everything that needs a whole person – the Airtable RSVP and YSWS rows, the participant export – all of which split it into first and last. The helper falls back to `name` for a row that has not signed in since the column existed.

Two guard modules, because they fail differently: `lib/guards.ts` returns a JSON response for route handlers, `lib/page-guards.ts` redirects or 404s for server components. Page-level auth in a server component removes the auth flash and stops an unauthorised page rendering at all – stasis does admin auth in a `'use client'` layout, so `/admin` renders first and then vanishes.

Permission checks 404 rather than 403 where the resource's existence is itself information, so guessing at `/admin` tells you nothing.

A maker has to be identity-verified before a grant is sent or a positive manual coin adjustment is made. The shop already asked for it at purchase; the reward paths now ask too. `isIdentityVerified` refreshes a stale stored status from HCA, so a maker who verified since their last sign-in is not refused, and a clawback is still allowed because taking credit back is not a reward. See `docs/BACKEND.md` → Payouts.

## Uploads store keys, not URLs

`SessionMedia.objectKey` is an R2 key; the public URL is minted at read time. Stasis stores full URLs, so moving buckets or adding a CDN means rewriting every row. Keys are namespaced by user id, which makes abuse traceable and orphan cleanup possible.

Airtable attachment URLs are never handed to a browser: they are signed and expire in about two hours. Images live in R2, and Airtable is given a URL it fetches once.

## Uploads go straight to the bucket

Media does not travel through the app. The browser asks `/api/upload/presign` (or `/api/handoff/presign` for a phone) for a short-lived PUT URL, sends the bytes to R2 itself, and then calls `/confirm`, which checks what actually landed – real size, container or image signature, and for pictures the content hash the key is named after – before anything can point at it. The URL writes to `pending/<key>`, not to the key: it stays valid for minutes, so `/confirm` copies the bytes it checked to the real key (on condition that their ETag has not changed) and deletes the pending copy. Nothing sent to the URL afterwards can change a confirmed file, and confirming twice gives the same answer. The hourly `upload-sweep` empties `pending/` of anything over a day old. The key is minted server-side from the session's own user id, so a URL can only write inside that user's prefix. R2 does not enforce the Content-Type a presigned PUT was signed with, so `/confirm` checks the type and size it actually stored.

The old form path through the origin still exists, and the client falls back to it when a direct PUT cannot reach the bucket (a browser on a network that blocks it, or a deployment whose bucket has no CORS rule yet). It is the slow path: the origin cannot answer until the whole body has arrived, and Cloudflare gives an origin about 100 seconds, so that is where uploads become 524. See `docs/RUNBOOK.md` → **Create the R2 bucket** for the CORS rule.
