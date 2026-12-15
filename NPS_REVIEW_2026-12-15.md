# NPS review and website fix plan – 2026-12-15

Source: Airtable base "Half Life" (`appVGSvooOShD3qtC`), table `NPS Responses` (`tblvEvYtCwu36ZmJG`), synced 2026-12-15. 1,448 responses pulled and cross-checked two ways (Airtable MCP cache and direct API) with identical counts. Analysis copy in `/tmp/opencode/nps-analysis/` (emails and user IDs stripped before analysis; no personal data in this document).

## Headline numbers

| Round | Instrument | Responses | Promoters (9-10) | Passives (7-8) | Detractors (0-6) | NPS |
|---|---|---:|---:|---:|---:|---:|
| Round 1 | Signups list (no timestamps) | 1,061 | 435 | 308 | 318 | +11 |
| Round 2 | In-app blocking prompt, 1-15 Dec 2026 | 387 | 150 | 112 | 125 | +6 |
| Pooled | | 1,448 | 585 | 420 | 443 | +10 |

Caveats: the rounds are not like-for-like instruments. Round 1 has an odd spike at score 5 (122 responses) and no dates. Round 2 is a blocking gate, so its scores are contaminated by gate frustration (see theme E1 below) and by brand-new users who have not used the site yet. 724 respondents left a "What could be better?" comment (464 R1, 260 R2); 916 left "What is going well?".

## What people praise (do not break)

From the 916 "going well" comments: guides when they work (113 mentions), projects and ideas (117), reels/doomscroller (48), trail (42), learning (51), fun/easy (51), community (32), and 86 "everything is fine" comments. The programme concept is not the problem; waits, opacity and pacing are.

## Biggest concerns – coded themes

All 724 "could be better" comments were coded independently by four coders (multi-labelled, 954 theme assignments; counts below are the merged coder counts, not keyword proxies).

| # | Theme | Docs | Share | Detractor docs (of 223) | Fix sits mainly in |
|---|---|---:|---:|---:|---|
| T11 | No complaint / praise / idk | 207 | 29% | 51 | – |
| T1 | Review speed / waiting / no ETA | 165 | 23% | 54 | Ops capacity, visibility in code |
| T5 | Week pacing, flexibility, school/life time | 129 | 18% | 44 | Programme policy |
| T7 | Parts / money / shipping / payout waits | 98 | 14% | 31 | Ops capacity, visibility in code |
| T4 | Guide quality / beginner-friendliness | 79 | 11% | 31 | Content capacity |
| T2 | Review quality, fairness, feedback, deflation | 67 | 9% | 38 | Programme policy, transparency in code |
| T3 | Clarity – how it works, rules, next step | 62 | 9% | 14 | Website code |
| T10 | Specific feature requests | 49 | 7% | 10 | Website code |
| T8 | Site bugs, mobile, auth, verification | 34 | 5% | 11 | Website code |
| T9 | Comms, notifications, community access | 26 | 4% | 9 | Ops + website code |
| T6 | Hours and Hackatime counting | 21 | 3% | 8 | Website code |

Emergent themes: forced/burdensome reels and devlogs (8 docs – required voice vlogs named as an accessibility barrier), and the NPS prompt itself blocking or repeating (5 docs in one chunk; similar complaints coded under other themes elsewhere).

Among detractors the order is: review speed (54), no-complaint-but-low-score (51), pacing (44), review quality (38), guides (31), parts/money (31). Note that 51 detractors wrote no complaint at all – their score is explained by silent waits, the gate itself, or not having started.

Representative quotes (verbatim, scores/round only):

- Review speed: "Review felt slow, and I wasn't sure when to expect feedback. A status update or an estimated timeline would help a lot." [R1 s=0]; "the reviewing is extremely slow, and people are getting multiple re-reviews before others get even the first review" [R1 s=4]; "I haven't even been able to start on building my week 1 project even though it is week 8 or 9 by now" [R2 s=7]
- Review fairness: "tell us properly in one go what is actually required in the github repo, when i checked the list for submission it never told me to add the gerber files, but the reviewer said i needed to" [R2 s=5]; "clearer explanation as to why hours were deflated" [R2 s=6]; "My project was approved and weeks later deducted like 5 more hours which lowered my coins unexpectedly" [R2 s=5]
- Pacing: "5 projects in 10 weeks is quite difficult to complete, especially with wait times in shipping and review" [R2 s=6]; "I wish I was able to go back and do the other weeks, i didnt know about this until much after it started" [R1 s=7]
- Guides: "The tutorials could be more beginner friendly cause I felt really lost for the kicad week" [R1 s=0]; "the guides don't really explain how to do certain things... I had to learn by asking people on reddit and asking ai questions" [R1 s=2]; "The onshape guide was very terrible" [R2 s=2]
- Parts/money: "shipping can sometimes cost more than the components themselves" [R2 s=6]; "waiting for funding after review" [R2 s=3]; "grants... i have not recieved anything yet" [R1 s=9]
- Gate itself: "just let me access the site instead of filling this out i haven't done half life at all and just logged in for the first time" [R1 s=2]; "stop forcing me to answer these" [R1 s=3]

Round-over-round (keyword proxies, indicative only): review-quality complaints rise R1→R2, parts/money/shipping rises, guides/confusion slightly falls. Round 2 texts are current (Dec, mid-programme), so re-run this coding on Round 2 alone before treating trends as fact.

## The pattern underneath

Most top complaints are not missing features. The machinery exists (FIFO review queue with claims, mandatory return feedback, automated repo checks, grant-card issuance, hourly return-coin reconciliation, Hackatime sync every 15 minutes, extension system, submitted-at timestamps) – but makers cannot see it. Every P0 item below is mostly surfacing data the system already stores.

## Fix plan

### P0 – Website visibility quick wins (data already exists, no policy decision needed)

1. **Review wait transparency.** Render `submittedAt` (already computed in `src/lib/queries/project-page.ts`, never rendered) plus waiting age and queue position (count of older unresolved submissions, same pending definition as `src/lib/review-platform/queue-list.ts`) in `ReviewState.tsx`. Add the distinct T1-approved-held-for-T2 chip reusing `isProvisionalApproval` (`src/lib/review-state.ts`) – held approvals currently look identical to untouched, which reads as slow review. Give build hand-ins the same receipt treatment as designs (`submit-sheet.tsx` currently just closes). Later, once positions flow, an ETA from existing admin medians (`admin-review-metrics.ts`).
2. **Maker-visible deflation reasons. – SHELVED 2026-12-15.** Implemented (surface per-entry notes + whole-project reason, notify on post-decision adjustment) and then shelved before release: thousands of existing reviewer notes/reasons were written as staff-only and were never meant for participants, so showing them verbatim is not safe without a rewrite/moderation pass. The implementation is preserved on branch `shelved/p0-2-deflation-visibility` (commits `4655007e`, `f68ef2d8`) for a future maker-written-reason version (e.g. reasons composed at decision time for the maker, or the no-policy-change alternative below). Makers see amounts ("deflated by Z") but never reasons, although per-entry notes (`WorkSession.reviewComments`) and whole-project `deflationReason` are stored. Select and render them in `PhaseHours`/`Timeline` (`project-page.ts`, `ReviewState.tsx`, `Timeline.tsx`). This needs a product call to relabel the "staff only" intent in `EntryReview.tsx`; the no-policy-change alternative is appending the reason into the maker-visible feedback at finalize time. Also notify makers on post-decision hour adjustments – today `adjustDecidedHours` states "the maker is not messaged" while coins change.
3. **Funding panel.** The maker-visible funding state is one word (`queued | awaiting funding | funded`, `src/lib/funding-state.ts`) with no amount, date or next step, and it vanishes entirely when Airtable is unreadable. Expand to a one-line panel (amount, issued date, status, and per-state next-step copy: batch issuance, "you will get an email from HCB", "then order from your BOM vendors") using `HcbGrantCard` fields already stored. Fix the mixed shipping language in `AddressReminder.tsx` ("We can't ship your parts yet" implies Half Life ships parts; makers actually buy with the card).
4. **Card-issued notification and CSV reconcile.** Issuance is a manual admin batch (`/admin/grants`); makers get no Half Life notification (only the HCB email), and CSV-paid projects can read "awaiting funding" forever until someone runs `grants:reconcile-csv --apply` (`docs/GRANT_CARDS.md`). Send the existing review-style Slack DM on `ISSUED`, and either auto-reconcile the CSV path on a schedule or show a distinct "funded, confirming with HCB" state.
5. **Take Airtable out of the hot path.** Every `(app)` page load calls `designFundingStates`, which makes a live Airtable request (`readUnifiedSubmitted`). Cache it (10-15 min) or persist the flag when first observed. There is also no `loading.tsx` anywhere under `src/app`, so navigation blocks on the full store snapshot. Add skeletons for trail/projects/shop.
6. **Hackatime freshness.** Maker totals are cache-only with no timestamp: "not synced yet" (`cachedSeconds = null`) renders as 0h, fetch failures collapse to empty (`HackatimeLinks.tsx`, `hackatime.ts`), and overlap/Lapse deductions are reviewer-visible only. Ship: keep `cachedAt` in the client schema, render "updated … · syncs every ~15 min", show the real `lastFetchError`, special-case null as "not synced yet", add a Sync now button, show phase window dates in the picker, and badge stale links like the existing overlap banner. Add one Hackatime sentence to onboarding's Tracking step (currently never mentioned).
7. **Show makers the reviewer checklist before submit.** Qualitative review steps live only in reviewer tooltips (`ReviewChecklist.tsx`); makers get automated presence checks plus a generic acknowledgement – the direct cause of "reviewer asked for things never mentioned anywhere". Extract the steps into shared plain data (seeded from `THEME_REPO_REQUIREMENTS`, `src/lib/config/repo-checks.ts`) and render read-only in the submit sheet next to live `RepoChecks` rows. Fix asymmetries in passing: link `/docs/submitting` from the design Files step (build already links its equivalent), and resolve the build-vs-design repo-check divergence in one place. Stage 2: structured return reasons (persist checklist step keys on RETURNED decisions; v1 can template them into the feedback draft with no schema change).
8. **Dashboard next-action and readiness surfacing.** Render the dead beginner primer (`WEEK_INTROS` is threaded into the onboarding view model but `WeekStep` never renders it – one paragraph, data exists). Add a current-week action card (checkpoint title + blurb + hours-to-go + deadline + guide/docs links; fixes touch-discoverability of hover-only `LockedTip`s). **Action card SHELVED 2026-12-15** at the owner's call (readiness panel and banner strips kept): implementation preserved on branch `shelved/current-action-card` to revisit later. Add a phase-status strip per week ("In review", "Returned – resubmit by <date>", "Passed – you can still submit what you have until <design deadline>", "still owed" for previous weeks). Prefer a returned Submit node for `currentCheckpointId` – today a returned phase stays `done=true` and the dashboard scrolls away from the thing needing action. Add a pre-submit readiness panel on the project page reusing `submit-gates.ts` computations (cover, description, BOM/cart, reel, budget) instead of discovering blockers inside the submit modal.
9. **Fix the NPS gate itself.** Complaints: asked before ever using the site, repeated after submitting, uncloseable. `readNpsState` already skips accounts <1 day old and unconfigured Airtable, but a >1-day account that has never used the site is still gated, and prompt fluency depends on write success. Gate on first meaningful use (first checkpoint completed or first submission) rather than account age, add a snooze/dismiss after score-only, and verify the "comes every time even if submitted" report against write-failure paths. This also decontaminates future NPS rounds.
10. **Small site-friction items.** Mobile BOM tables are `min-w-120` horizontal scroll inside an already-cramped bottom-sheet submit flow – render stacked cards below `sm` and add one 360px e2e spec for submit + BOM. Login mark failure shows only "try again" with no reason (`login-mark.tsx`). Passport/verification failures made at least three respondents give up entirely – investigate HCA verification failure modes and add fallback copy/instructions.

### P1 – Content and platform builds (small, well-scoped)

11. **Guides index and external-guide wrappers.** Weeks 1-3 guides are external GitHub files, unmirrored, and explicitly incomplete at Half Life-specific steps (Starbie: "Look up how to do this! Google is your friend" for Gerbers; MIDI tells makers to order from JLCPCB themselves, contradicting funded-after-approval; Merbl has no Half Life mapping). Week 4 displays are the good model (hosted, easiest-first with hours/level, flow strip). Build `/docs/guides` from the existing registries (`STARTER_PROJECTS`, `DISPLAY_STARTERS`, `FREESTYLE_GUIDES`) adding `hours`/`level`/`prereq` fields to `StarterProject`; wrap external guides with the `ProjectFlow` strip plus a prerequisites panel (KiCad install, care package, Onshape basics) and a Half Life submit checklist – or mirror the three Markdown files into `src/lib/starters/guides/` and render with `GuideBody`. Remove/explain the Synth banner suppression in `StarterGuideBanner.tsx`, show guides for custom projects too, and base starter visibility on the week/tool, not only the global experience answer (the eligibility cliff hides KiCad/CAD help from makers new to that tool). Content revision of the worst guides (KiCad week 1 prerequisites and ordering vs week 3, Onshape, firmware-from-scratch) is authoring work – schedule it as content capacity, with beginner testers.
12. **Maker coin ledger.** No maker-facing history exists; coins mint at approval and return-coins land unexplained up to an hour later. Render a recent-coins list (kind, amount, project, date) reusing the admin ledger query, plus a pending/paid return-coins line on the project funding panel (`grantReturnCoins` already computes the expected amount). Add expected-wait copy per shop fulfilment stage in `OrdersList` (the shop already has the richest timeline UI – extend that pattern).
13. **Reviewer-side queue aids (cheap, from existing data).** A "waiting 7d+" facet reusing `ageTone` thresholds, oldest/median wait in the queue header, and an oldest-over-threshold line in the existing Slack review summary. No assignment/caps yet – pull-FIFO plus these signals first.

### P2 – Programme policy and ops decisions (website can only mitigate)

14. **Review capacity and SLA.** The #1 complaint (165 docs, 54 detractor docs) is throughput: week-1 projects unreviewed in week 5+, makers asking to hire reviewers. Visibility (P0.1, P1.13) reduces uncertainty but does not clear backlogs. Decide: reviewer headcount/batching, a first-review age target with alerting, claim caps, and first-review vs re-review priority (respondents report multiple re-reviews landing before first reviews – verify against FIFO ordering and reviewer pull behaviour).
15. **Week flexibility.** 129 docs. The platform already supports account/project/week extensions, late hand-in of what you have on passed weeks, late-onboarder 14-day windows, and builds in any order weeks 6-10 – but passed-week polish is locked, windows are one week, and the Sunday cutoff is resented (one respondent asks 11:59 instead of 21:00). Decide: make-up/previous-week submission, self-serve exam extensions (a named feature request), deadline hour, and mid-season joining rules. Surface whatever exists (P0.8) regardless.
16. **Money and shipping policy.** 98 docs. Shipping exceeding tier grants, non-US vendor validation failures ("keeps saying the vendor isn't real"), prices quoted months earlier, requests to buy locally, bundle vendors to save shipping, merge parts+shipping grants, or convert an unrequested grant to coins. Several are policy (local purchase, grant merging); the vendor-validation failure is a bug-class item to investigate. Realistic delivery-time copy per vendor/region belongs in the BOM flow.
17. **Reel burden.** Progress/idea reels are mandatory gates, deleting the last reel holds the whole trail, phone filming forces the in-browser camera at poor quality, and required voice vlogs are an accessibility barrier for at least one respondent. Decide: optional/skippable progress reels, allow uploading an existing phone video, and a text-devlog alternative to voice.
18. **Hours rules transparency.** Undisclosed caps ("beginner projects capped at 10Hrs and nothing said about that on the website"), unclear build-week logging ("vague how you're supposed to fill the >5 hours"), and hours-to-coins ratio complaints. Publish caps and what-counts rules at tier picking and in `tiers` docs (P0 fixes surface the mechanism; the numbers themselves are policy).

## Suggested sequencing

1. Sprint 1 (P0 visibility): items 1-6, 8-10. All data-already-exists work; together they address the top four themes as experienced by makers.
2. Sprint 2: items 7, 11-13 (checklist mirroring, guides index/wrappers, coin ledger, queue aids).
3. In parallel, programme decisions (P2): review capacity/SLA, week flexibility, money/shipping rules, reel burden, hours caps. Each decision then becomes a small platform change.

## How to know it worked

- Review wait: median and P90 age of pending first reviews (admin metrics already compute this), % of week-N projects reviewed before week N+2.
- Funding wait: median approved→`ISSUED` lag; zero projects stuck in "awaiting funding" >14 days.
- Hours: % of linked projects with stale/null cache at hand-in.
- Support load: #half-life-help repeat questions about status/where-are-my-parts (Slack) should drop as panels ship.
- Next NPS round (run non-blocking, after first use): compare theme shares using this same codebook; targets – T1 and T7 shares down, T2 not up.

## Method note

Themes were multi-labelled independently by four coders on shuffled chunks of the 724 comments (inter-coder spread visible in chunk counts; merged totals above). Codebase claims were verified by three explorer passes over `src/` with file-level evidence. Keyword-proxy round comparisons are indicative only and should be re-run with this codebook on Round 2 alone before driving decisions.
