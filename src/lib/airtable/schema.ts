/**
 * Typed Airtable schema.
 *
 * Two things are true at once, which is why every field carries both an id and a name:
 *
 * - Reads and writes use field IDs, which survive an ops person renaming a column. Siege does this and says why: "robust to column renames". Stasis writes by name, so a rename silently 422s inside a fire-and-forget side effect and nobody notices until payout.
 *
 * - filterByFormula can only reference fields by NAME, so the name has to be here too. `formulaRef()` is the only sanctioned way to build one.
 *
 * The `fld…` ids are filled in once, from `GET https://api.airtable.com/v0/meta/bases/{baseId}/tables`, by running `bun scripts/dump-airtable-schema.ts` against the created base. Until then the writer falls back to names – see FIELD_MODE below.
 */

export interface FieldDef<T = unknown> {
	readonly __type?: T
	readonly id: string
	readonly name: string
}

const f = <T>(id: string, name: string): FieldDef<T> => ({ id, name })

/**
 * Writing by id requires the ids to actually be filled in. Until someone runs the schema dump against the real base, fall back to names so the integration works out of the box rather than 422-ing on every field.
 */
export const FIELD_MODE: "id" | "name" = process.env.AIRTABLE_USE_FIELD_IDS === "true" ? "id" : "name"

/**
 * The key a field is written and read by, under the deploy's `FIELD_MODE`.
 *
 * A field whose id was never filled in (the NPS table's, the dispute columns', a few others) falls back to its name even in id mode: writing to the empty string instead would fail every write to that table the moment ids were switched on, which is exactly how a survey prompt ends up asking forever without ever saving.
 */
export function fieldKey(field: FieldDef): string {
	return FIELD_MODE === "id" && field.id !== "" ? field.id : field.name
}

/** filterByFormula cannot use field ids. */
export function formulaRef(field: FieldDef): string {
	return `{${field.name}}`
}

/**
 * The `YSWS Project Submission` table, column for column.
 *
 * The names are NOT ours to choose: they are the base's own, copied verbatim from its field list, and Hack Club's pipeline reads them. A typo here means a field silently goes unfilled (see the drop-and-retry in lib/airtable/ysws).
 *
 * Every row is written by Half Life at submit time, as "Pending Review"; review happens on Half Life's review screen, and the decision moves the row on from there. The `Automation - …` columns belong to the pipeline, with one exception: `Automation - Submit to Unified YSWS`, which sends a row onward. That is an admin's call at T2 for a website approval (see lib/airtable/unified-review), and is never a submitter's.
 */
export const YSWS_SUBMISSION = {
	fields: {
		// The reviewer's internal note on the standing decision – the "Justification notes" field, stored on the review as `reason`. The pipeline merges it into `Automation - Unified Justification` with the evidence columns, so it is written when a decision is mirrored and cleared when the row no longer has one (see `syncReviewDecisionToYsws` in lib/airtable/review-decision).
		additionalJustification: f<string>("fldYswsAdditionalJustification", "Justification - Additional Justification"),
		addressLine1: f<string>("fldYswsAddress1", "Address (Line 1)"),
		addressLine2: f<string>("fldYswsAddress2", "Address (Line 2)"),
		// How the hours were tracked when there is no Hackatime or Lapse evidence to point at. Written from the devlog entries at hand-in and kept that way at the decision; the reviewer's technical features and audit note have their own columns (see lib/airtable/justification).
		alternateTracking: f<string>("fldYswsAlternateTracking", "Justification - Alternate Tracking Method"),
		birthday: f<string>("fldYswsBirthday", "Birthday"),
		// What the maker says they changed since the review that returned this phase, from the submit sheet (`PhaseSubmission.changesSinceLast`). Fabricate's base has the same column under the same name.
		changesSinceLast: f<string>("fldAB8ZEdSkWfjGrr", "Changes since last review"),
		city: f<string>("fldYswsCity", "City"),
		codeUrl: f<string>("fldYswsCodeUrl", "Code URL"),
		country: f<string>("fldYswsCountry", "Country"),
		// Why a review approved fewer hours than the row's `Hours spent (self reported)` claims, and the number it approved instead. Both are written together and cleared together (see lib/airtable/deflation).
		deflationJustification: f<string>("fldYswsDeflationJustification", "Justification - Deflation Justification"),
		description: f<string>("fldYswsDescription", "Description"),
		// When the newest dispute on this phase was raised, mirrored with `disputeStatus` (see `mirrorDisputeToYsws` in lib/airtable/dispute-sync). Written by name, and never a Loops column: a dispute emails nobody.
		disputeRaisedAt: f<string>("", "Dispute - Raised at"),
		// Where the newest dispute on this phase stands (see YSWS_DISPUTE_STATUS). Blank until the phase is first disputed.
		disputeStatus: f<string>("", "Dispute - Status"),
		email: f<string>("fldYswsEmail", "Email"),
		firstName: f<string>("fldYswsFirstName", "First Name"),
		// Stamped by the pipeline the first time the row reaches the unified base; empty for a row that never has. The only evidence a project is in the unified database, so the grant preview reads it back and only pays those (see `readUnifiedSubmitted` in lib/airtable/ysws).
		firstSubmittedAt: f<string>("fldYswsFirstSubmittedAt", "Automation - First Submitted At"),
		// The total the operator has sent this maker for their Week 1 starter, in USD, kept by hand after each HCB import. The starter export reads it to work out what is still owed, so it is never a payout signal for the pipeline (see docs/WEEK_1_STARTER_FUNDING.md).
		fundingGiven: f<number>("fldgxI3ocxBN3MFG9", "Funding given"),
		githubUsername: f<string>("fldYswsGithubUsername", "GitHub Username"),
		hackatimeId: f<string>("fldYswsHackatimeId", "Justification - Submitter Hackatime ID"),
		hackatimeProjects: f<string>(
			"fldYswsHackatimeProjects",
			"Justification - Hackatime Project Name(s) + Date Range(s)",
		),
		// Half Life's own project id for the submission, written on every write. It is the key a row is adopted by (see findExistingRow in lib/airtable/ysws), so two projects that share an email, title and stage cannot take each other's row. Its field id is not yet filled in: until the schema dump can read it, the writer falls back to the name (AIRTABLE_USE_FIELD_IDS=false).
		halfLifeProjectId: f<string>("", "Half Life project ID"),
		hoursSelfReported: f<number>("fldYswsHoursSelfReported", "Hours spent (self reported)"),
		journalUrl: f<string>("fldYswsJournalUrl", "Link to JOURNAL.md"),
		// Set by the operator for a Week 1 starter, once the maker has been offered a kit. The options are `STARTER_KIT_STATUS` in lib/starter-funding, and the starter export reads them to decide what is owed. Never written by the app.
		kitStatus: f<string>("fldpsH0TKDU6dsTlt", "Kit status"),
		lapseLinks: f<string>("fldYswsLapseLinks", "Justification - Lapse Links, comma-separated"),
		lastName: f<string>("fldYswsLastName", "Last Name"),
		// The hours figure for an approved row. When a review cut the claimed total it holds the approved hours; otherwise it holds the claimed (self-reported) hours, so it is never blank for an approved submission. Cleared on a reversal so a stale figure cannot outlive its approval.
		overrideHoursSpent: f<number>("fldYswsOverrideHoursSpent", "Optional - Override Hours Spent"),
		// When it holds text, the pipeline sends it as the justification in place of every `Justification - …` column (see `unifiedJustification` in lib/airtable/unified-justification). A website approval writes its account in Fabricate's format here (see lib/review-platform/justification) and a reversal clears it; on a row only Ari has decided it is the program team's, and Half Life leaves it alone.
		overrideHoursSpentJustification: f<string>(
			"fldYswsOverrideHoursSpentJustification",
			"Optional - Override Hours Spent Justification",
		),
		// The maker's phone number from HCA, for physical fulfilment. Filled by scripts/backfill-airtable-phone; no id yet, so it is written by name like `halfLifeProjectId`.
		phone: f<string>("", "Phone Number"),
		playableUrl: f<string>("fldYswsPlayableUrl", "Playable URL"),
		projectName: f<string>("fldYswsProjectName", "Project name"),
		// Which program week this submission is for, as the single select Loops triggers off (`Week 1` … `Week 10`). Derived from the theme and phase's own scheduled week (see `projectWeekLabel` in lib/airtable/sync-labels); a warm-up reads `Warm-up`.
		projectWeek: f<string>("fldYswsProjectWeek", "Loops - halfLifeProjectWeek"),
		requestedFunding: f<number>("fldYswsRequestedFunding", "Requested funding"),
		// The reviewer's own words on that decision, beside the status and in the same Loops family. Written by the same mirror the status is (see `syncReviewDecisionToYsws` in lib/airtable/review-decision), because a decision reaches the base only through it.
		reviewerNotes: f<string>("fldYswsReviewerNotes", "Loops - halfLifeReviewerNotes"),
		reviewStatus: f<string>("fldYswsReviewStatus", "Loops - halfLifeReviewStatus"),
		screenshot: f<{ url: string }[]>("fldYswsScreenshot", "Screenshot"),
		slackId: f<string>("fldYswsSlackId", "Slack ID"),
		// The reviewer's own account of the build, from the reviewer's technical features, written verbatim at decision
		// time. This column never holds the maker's account, journal or parts list – it carries what the reviewer enters
		// and nothing else. The pipeline merges it with the other `Justification - …` columns into one blob (see
		// lib/airtable/justification).
		specificTechnicalFeatures: f<string>(
			"fldYswsSpecificTechnicalFeatures",
			"Justification - Specific Technical Features",
		),
		stage: f<"Design" | "Build">("fldYswsStage", "Design or build"),
		// A plain checkbox, true when the maker took one of the week's starter projects rather than bringing their own idea (see `starterProjectId` on ThemeProject). Written for the reviewer, who judges a starter by whether it was made the maker's own rather than as a finished build (see STARTER_MODIFICATION_NOTE in lib/config/onboarding); the base needs the fact, not which starter it was.
		starterProject: f<boolean>("fldYswsStarterProject", "Starter project"),
		state: f<string>("fldYswsState", "State / Province"),
		// The checkbox that sends a row to the unified database. Ticked by T2 when an admin approves a website decision (see lib/airtable/unified-review); the pipeline then stamps `Automation - First Submitted At`.
		submitToUnified: f<boolean>("", "Automation - Submit to Unified YSWS"),
		// The reviewer who made the latest decision. Half Life stores that address on the review (`SubmissionReview.reviewerEmail`), and the same mirror that moves the status fills this column from it.
		t1Reviewer: f<string>("fld18druN3aIW8GAv", "T1 Reviewer"),
		// The admin who checked the row at T2 and sent it to the unified database (see `saveUnifiedReview` in lib/review-platform/unified). Cleared by any later decision or hand-in, which needs a new T2.
		t2Reviewer: f<string>("fldaOCK49laI1tkNM", "T2 Reviewer"),
		tier: f<string>("fldYswsTier", "Tier"),
		// Written by the pipeline's automation, read by us: it identifies the row's twin in the unified base, which is the only safe way to remove it.
		unifiedRecordId: f<string>("fldYswsUnifiedRecordId", "Automation - YSWS Record ID"),
		zip: f<string>("fldYswsZip", "ZIP / Postal Code"),
	},
	tableId: process.env.AIRTABLE_YSWS_TABLE_ID ?? "YSWS Project Submission",
} as const

/** What a row says while its phase is in review; a decision moves it on (see YSWS_REVIEW_STATUS). */
export const YSWS_PENDING_REVIEW = "Pending Review"

/**
 * The rest of what `Loops - halfLifeReviewStatus` can say, one per decision the console reaches.
 *
 * The column is Loops': it is how a maker hears their work was decided, and it is written by the mirror a decision makes (see `mirrorReviewDecision` in lib/airtable/review-decision). An approval's is written at T2, when the row is sent, so the maker hears it after the final check. A later rewrite of the row derives the status from the phase state rather than resetting it, so the two cannot disagree.
 *
 * Written with `typecast: false`, so each string has to already be an option in the base: a new word here is a 422 the update reports, not an option invented in the base (see the note on typecast in lib/airtable/ysws).
 */
export const YSWS_REVIEW_STATUS = {
	approved: "Approved",
	changesRequested: "Changes Requested",
	pending: YSWS_PENDING_REVIEW,
	rejected: "Rejected",
	/** A console approval held for T2: recorded at T1, not yet applied or sent on. Loops does not email on it; T2 moves the row to `Approved`, which does. */
	t1Approved: "T1 Approved",
} as const

/**
 * The two columns a review decision writes alongside the status, so the Loops workflow that reads the contact has the project this decision is about.
 *
 * The email-tools poller only forwards a `Loops - …` field when its value changed on that row. The row's normal project name and week were written at submit, so a decision on an older project changes only status and notes – the poller never re-sends the name, and the contact keeps whatever the maker submitted most recently. These `Override` columns are separate fields, so writing them in the decision changes their values and the poller forwards them; email-tools maps the `Loops - Override - ` prefix onto the same Loops property with its `override` strategy.
 *
 * They are plain single-line text fields, because the app does not know their Airtable field ids and writes them by name (see `syncReviewDecisionToYsws`).
 */
export const LOOPS_REVIEW_OVERRIDE = {
	projectName: "Loops - Override - halfLifeProjectName",
	projectWeek: "Loops - Override - halfLifeProjectWeek",
} as const

/**
 * What `Dispute - Status` can say: the newest dispute on the phase, open while the maker's second look is waiting, then how a reviewer closed it. Blank when the phase was never disputed.
 *
 * Written with `typecast: false`, so each string has to already be an option in the base (see YSWS_REVIEW_STATUS).
 */
export const YSWS_DISPUTE_STATUS = {
	open: "Open",
	returned: "Returned",
	stood: "Stood",
	superseded: "Superseded",
	upheld: "Upheld",
} as const

/**
 * The landing page's sign-up list, in its own base. The RSVP buffer drains into it and the Loops sync reads/writes its Loops columns, so both name it from here – the two modules used to default to different tables ("RSVPs" vs "Signups"), which silently split the funnel from the emails.
 */
export const RSVP_TABLE_ID = process.env.AIRTABLE_RSVP_TABLE_ID ?? "Signups"

export const RSVP = {
	fields: {
		// Lowercase in the live table. Airtable field names are case-sensitive, and `fields[]=Email` is a 422 that kills the whole list request – which is how the Loops sync never ran (see lib/airtable/loops).
		email: f<string>("fldRsvpEmail", "email"),
		// `signupPage` used to sit here as `Loops - halfLifeSignUpPage`. Pruned: the base has no such column and never did, and the `Loops - …` family in it is Loops-owned and date-shaped (`halfLifeSignUpAt`, `halfLifeLastLoginAt`, `halfLifeReferralNumber`), so this was a column that was planned and never created rather than one whose spelling had drifted. Left in the map, it cost a probe per deploy to keep learning that.
		finishedAccountCreation: f<boolean>("fldRsvpFinished", "Finished Account Creation"),
		firstName: f<string>("fldRsvpFirstName", "First Name"),
		// Lowercase too, and this map said `IP` for as long as it has existed: the probe could never find it, so every row that went through the drain lost its address while the landing's own direct write (lib/site/signups) kept it. The base has the column; only the spelling was wrong.
		ip: f<string>("fldRsvpIp", "ip"),
		lastName: f<string>("fldRsvpLastName", "Last Name"),
		pronouns: f<string>("fldRsvpPronouns", "Pronouns"),
		referredBy: f<string>("fldRsvpReferredBy", "referred_by"),
		// Stasis joins RSVPs to users on email alone, which breaks when someone RSVPs with a personal address and signs in through HCA with a school one.
		userId: f<string>("fldRsvpUserId", "Half-Life User ID"),
		// The landing's spellings, because the landing writes them itself: `utm_source` and `referred_by`, not `UTM Source` and `Referred By`. Same failure as `ip` and a worse one – referral attribution is the thing this list exists for, and it was being dropped on every buffered row (see lib/site/referrals, which had to bypass this map to read it).
		utmSource: f<string>("fldRsvpUtmSource", "utm_source"),
	},
	tableId: RSVP_TABLE_ID,
} as const

/**
 * The NPS Responses table: one row per person per round, written by the dashboard prompt (see lib/airtable/nps). Airtable is its source of truth. Fields are written by name, like the other tables here.
 */
export const NPS_RESPONSES = {
	fields: {
		answeredAt: f<string>("", "Answered at"),
		email: f<string>("", "Email"),
		howDoingWell: f<string>("", "What is going well?"),
		howHear: f<string>("", "How did you hear about Half Life?"),
		howImprove: f<string>("", "What could be better?"),
		// The round and the person (or Round 1 row id), e.g. "2:<Half-Life User ID>". The upsert key.
		key: f<string>("", "Key"),
		round: f<string>("", "Round"),
		score: f<number>("", "Score"),
		source: f<string>("", "Source"),
		userId: f<string>("", "Half-Life User ID"),
	},
	tableId: process.env.AIRTABLE_NPS_TABLE_ID ?? "NPS Responses",
} as const

interface FieldMap {
	[_: string]: FieldDef
}

type ValuesFor<S extends FieldMap> = Partial<{
	[K in keyof S]: S[K] extends FieldDef<infer T> ? T : never
}>

/** Build an Airtable `fields` payload, keyed however FIELD_MODE says. */
export function toFields<S extends FieldMap>(schema: S, values: ValuesFor<S>): { [_: string]: unknown } {
	const out: { [_: string]: unknown } = {}
	for (const [key, value] of Object.entries(values)) {
		if (value === undefined) continue
		const field = schema[key]
		if (!field) continue
		out[fieldKey(field)] = value
	}
	return out
}
