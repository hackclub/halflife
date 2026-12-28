/**
 * The shapes the review platform hands its client components.
 *
 * Plain JSON only – strings, numbers, booleans and ISO dates – because every one of these crosses the server/client boundary, and a field put here is a field any reviewer can read in their browser. Contact and risk fields are filled server-side only for the roles that may see them (`ReviewViewer`).
 */
import type { BomLine } from "@/lib/bom-schema"
import type { Theme, TimelineCommentTargetKind } from "@/lib/enums"
import type { HoursBreakdown } from "@/lib/hours"
import type { JustificationContext } from "@/lib/review-platform/justification"

export type ReviewStatus = "pending" | "approved" | "returned" | "rejected"
export type ReviewKind = "design" | "build"

/** What the signed-in reviewer may see and do, decided once on the server from their roles. */
export interface ReviewViewer {
	/** OVERRIDE_DECISIONS: un-approve or reopen a decided phase. */
	canOverride: boolean
	/** REVIEW_HOURS: approve journal and Hackatime hours. */
	canReviewHours: boolean
	/** REVIEW_UNIFIED: check a website approval's Airtable row and send it to the unified database (T2). */
	canReviewUnified: boolean
	/** MANAGE_CREDIT: set a grant amount, or raise a tier past what the maker asked for. */
	canSetGrant: boolean
	displayName: string
	id: string
	isAdmin: boolean
	/** ADMIN or AUDITOR: the maker's email, and reviewers' emails where that is all a past review recorded. */
	seesEmail: boolean
	/** ADMIN, AUDITOR or REVIEW_HOURS: fraud flag, verification status and internal notes. */
	seesRiskFlags: boolean
}

export interface ReviewRow {
	ageDays: number
	claimExpiresAt: string | null
	flagged: boolean
	hoursClaimed: number
	id: string
	kind: ReviewKind
	makerId: string
	makerName: string
	projectId: string
	projectName: string
	requestedTier: number | null
	resubmission: boolean
	reviewerName: string | null
	status: ReviewStatus
	submittedAt: string
	themeLabel: string
	tier: number | null
}

/** One choice in a queue picker, with how many rows choosing it would list. */
export interface ReviewOption {
	count: number
	label: string
	value: string
}

export interface ReviewFacets {
	starters: ReviewOption[]
	tiers: ReviewOption[]
	weeks: ReviewOption[]
}

export interface ReviewQueue {
	counts: { [_: string]: number }
	/** The pickers' options, counted over the current tab. */
	facets: ReviewFacets
	next: string | null
	previous: string | null
	rows: ReviewRow[]
	/** How long the pending ships have been waiting, oldest and median. Null off the pending tab and when nothing waits. */
	waits: { medianDays: number; oldestDays: number } | null
}

export interface ReviewEntry {
	approvedSeconds: number | null
	bodyHtml: string
	/** False for an entry whose time arrives through a Hackatime link: it is evidence, not hours. */
	countsHours: boolean
	date: string
	id: string
	imageUrls: string[]
	/** Missing own-bucket journal images in this entry. Absent from offline packs saved before this field existed. */
	missingImageCount?: number
	reviewerNote: string | null
	secondsSpent: number
	timelapseSeconds: number
	timelapseUrls: string[]
	title: string
}

export interface ReviewHistoryItem {
	feedback: string | null
	id: string
	kind: ReviewKind
	reason: string | null
	reviewedAt: string | null
	reviewerName: string | null
	status: ReviewStatus
	submittedAt: string
	/** The hand-in time as an instant, for placing this ship in a dispute timeline. Missing from offline packs saved before it was sent. */
	submittedAtMs?: number
	tier: number | null
}

export interface ReviewDisputeMessage {
	at: string
	author: string
	/** The author's user id, so a reviewer's name can link to their profile. Missing from offline packs saved before it was sent. */
	authorId?: string | null
	authorImage?: string | null
	body: string
	fromReviewer: boolean
	id: string
}

export interface ReviewDispute {
	createdAt: string
	id: string
	messages: ReviewDisputeMessage[]
	note: string
	outcome: string | null
	resolvedAt: string | null
	/** Who closed the dispute, named in the closed line. Missing from offline packs saved before it was sent. */
	resolvedById?: string | null
	resolvedByImage?: string | null
	resolvedByName?: string | null
}

/** One staff-only comment pinned to a dispute timeline entry. Missing from offline packs saved before it was sent. */
export interface ReviewTimelineComment {
	authorId: string
	authorImage?: string | null
	authorName: string
	body: string
	createdAt: string
	id: string
	targetId: string
	targetKind: TimelineCommentTargetKind
}

/** A reviewer's note, or the project's standing flag, from "Flags & notes". Never shown to the maker. */
export interface ReviewNote {
	at: string
	author: string
	authorId: string
	body: string
	flag: boolean
	id: string
}

export interface ReviewDecision {
	/** Why fewer hours were approved than claimed, when Ari's reviewer said. */
	deflationReason: string | null
	feedback: string
	grantUsd: number | null
	hours: number | null
	/** The reviewer typed the total because Hackatime could not be read, rather than deflating to it. Missing from offline packs saved before it was sent. */
	hoursSetByHand?: boolean
	/** A website approval's justification as written to the row. Null for Ari's decisions, which go through the base's formula. */
	justification: string | null
	/** Set when the time was deflated for the whole project rather than per entry (see `SubmissionReview.projectHours`); `deflationReason` is its account. Missing from offline packs saved before it was sent. */
	projectHours?: number | null
	reason: string | null
	reviewedAt: string
	/** The decision time as an instant, for the dispute timeline's date-and-time stamp. Missing from offline packs saved before it was sent. */
	reviewedAtMs?: number
	reviewerId?: string | null
	reviewerImage?: string | null
	reviewerName: string
	/** The review row's own id, so internal comments can pin to this decision. Missing from offline packs saved before it was sent. */
	reviewId?: string
	technicalFeatures: string | null
	tier: number | null
	/** A website approval's T2 state: when it reached the unified database, or null while it waits. Null for Ari's decisions, which T2 does not see. */
	unified: { reviewId: string; sentAt: string | null } | null
}

export interface ReviewShip {
	ageDays: number
	/** A standing decision the viewer made, or one T2 may check, not yet sent on at T2, so its entries or project time can be re-deflated, an approval re-paid (see `adjustDecidedHours`). */
	canAdjustHours: boolean
	/** The viewer's own decision, recent enough and still standing, so they can put the ship back into review (see `takeBackDecision`). */
	canTakeBack: boolean
	/** The phase's last decision deflated the whole project and no journal entry has been written since, so this hand-in starts from that time and account. Missing from offline packs saved before it was sent. */
	carriedDeflation?: { hours: number; note: string } | null
	/** What the maker says changed since the review that returned this phase. Only a resubmission made since the field existed has it. */
	changesSinceLast: string | null
	claimExpiresAt: string | null
	claimedByViewer: boolean
	claimerName: string | null
	decision: ReviewDecision | null
	/** The maker's optional notes about the project, from the submit sheet. */
	/** A build's demo video, shown on its own above everything else. Missing from offline packs saved before it was sent, which carry it in `imageUrls`. */
	demoVideoUrl?: string | null
	extraNotes: string | null
	/** How the maker would fix it: the second half of a build's failure write-up. Only a split write-up made since the field existed has it. Missing from offline packs saved before it was sent. */
	failureHowToFix?: string | null
	/** What broke: the first half of a build's failure write-up. Only a split write-up made since the field existed has it. Missing from offline packs saved before it was sent. */
	failureWhatBroke?: string | null
	fundingCapUsd: number | null
	fundingDeclined: boolean
	/** Why a decision's hours can't be changed by a viewer who reviews hours, or null when they can. Missing from offline packs saved before it was sent. */
	hoursLocked?: string | null
	id: string
	imageUrls: string[]
	kind: ReviewKind
	notes: string | null
	onTime: boolean
	partialFundingAccepted: boolean
	requestedBomUsd: number | null
	resubmission: boolean
	/** Pending here and in review on the project – the only state a decision can be made in. */
	reviewable: boolean
	status: ReviewStatus
	submittedAt: string
	/** The hand-in time as an instant, for placing this ship and the project's other hand-ins in a dispute timeline. Missing from offline packs saved before it was sent. */
	submittedAtMs?: number
	submittedInWeek: number | null
}

export interface ReviewProject {
	description: string | null
	/** `owner/name` when the repository is on GitHub, which is what the file viewer can read. */
	githubRepo: string | null
	id: string
	phaseStatus: string
	repoLink: string | null
	requestedTier: number | null
	theme: string
	/** The week's theme, which decides what the repo has to hold (see `THEME_REPO_REQUIREMENTS`). Missing from offline packs saved before it was sent. */
	themeKey?: Theme
	tier: number | null
	title: string
}

export interface ReviewMaker {
	email: string | null
	fraudFlagged: boolean
	/** Whether there is a Telescreen profile to link to, through `/api/reviews/[id]/telescreen`. */
	hasTelescreen: boolean
	id: string
	/** The maker's profile picture, for beside their name in the dispute timeline. Missing from offline packs saved before it was sent. */
	image?: string | null
	name: string
	slackId: string | null
	verificationStatus: string | null
}

export interface ReviewTier {
	estimate: string
	grantUsd: number
	id: number
	name: string
}

/** A build's design phase, shown under the build's own journal and never counted with it. */
export interface ReviewDesignJournal {
	approvedAt: string | null
	approvedHours: number | null
	entries: ReviewEntry[]
	/** The design hand-in to link to: the approved one, or the latest while none is. Null when the project has none. */
	submissionId: string | null
}

export interface ReviewDetail {
	bom: BomLine[]
	bomTaxShippingUsd: number
	breakdown: HoursBreakdown
	/** Null for a design. Missing from offline packs saved before it was sent. */
	design?: ReviewDesignJournal | null
	dispute: ReviewDispute | null
	entries: ReviewEntry[]
	history: ReviewHistoryItem[]
	/** What the decision panel composes the approval's justification from. */
	justification: JustificationContext
	/** The ship the viewer last decided, when it is not this one. */
	lastDecisionId: string | null
	maker: ReviewMaker
	makerShips: ReviewRow[]
	nextId: string | null
	notes: ReviewNote[]
	project: ReviewProject
	ship: ReviewShip
	/** Telescreen's Spork copy check on this project, and any old Robert verdict (see lib/telescreen). */
	telescreen: ReviewTelescreen
	tiers: ReviewTier[]
	/** Staff-only comments on this ship's dispute timeline entries. Missing from offline packs saved before it was sent. */
	timelineComments?: ReviewTimelineComment[]
}

/** What Robert, Telescreen's fraud review, decided on a project it scored before it stopped taking hardware in December 2026. */
export interface ReviewRobert {
	outcomeAt: string | null
	outcomeReason: string | null
	outcomeStatus: string | null
	reviewedAt: string | null
	reviewerName: string | null
	reviewFields: (readonly [string, string | number | boolean])[]
	reviewNote: string | null
	/** `awaiting_review`, `awaiting_outcome`, `rejected_fraud` or `decided`. */
	state: string | null
	trustScore: number | null
}

/** A repo Spork found a near-identical KiCad board (`pcb`) or STEP model (`cad`) in. */
export interface ReviewSporkMatch {
	/** How much of this design is in that repo, 0-1. */
	containment: number | null
	mode: string | null
	repo: string | null
	url: string | null
}

export interface ReviewSporkVerdict {
	at: string | null
	by: string | null
	verdict: "real" | "false_flag"
}

export interface ReviewTelescreen {
	/** Every repo Spork flagged, from its direct screen and Robert's old one, best match per repo first. */
	matches: ReviewSporkMatch[]
	robert: ReviewRobert | null
	/** Robert's Spork saw another person submit this exact repo. */
	robertSporkSameRepo: boolean
	/** The last direct Spork screen, null before one ran. */
	spork: { checkedAt: string | null; error: string | null } | null
	sporkConfigured: boolean
	/** A reviewer's call on the flag, while it still covers every flagged repo. */
	sporkVerdict: ReviewSporkVerdict | null
}

/** One editable column on the T2 screen. */
export interface UnifiedField {
	/** What Half Life writes on its own, which "reset" puts back. */
	generated: string
	/** A key of `YSWS_SUBMISSION.fields` (see `UNIFIED_EDITABLE`). */
	key: string
	/** The base's own column name. */
	label: string
	/** What the row will hold: the generated value, or the admin's override of it. */
	value: string
}

export type UnifiedStatus = "waiting" | "sent"

/** The T2 dashboard's filters, each "" for everything. */
export interface UnifiedFilters {
	kind: "" | ReviewKind
	q: string
	/** The approving reviewer's user id. */
	reviewer: string
	/** The admin who sent it from T2, or "base" for one ticked by hand in Airtable. Only on the sent tab. */
	sender: string
	status: UnifiedStatus
}

/** What a T2 note is for: the first two show as tags in the T2 queue while the note is open. */
export const UNIFIED_NOTE_KINDS = Object.freeze({
	check: "Check thoroughly",
	note: "Note",
	waiting: "Waiting on maker",
} as const)
export type UnifiedNoteKind = keyof typeof UNIFIED_NOTE_KINDS
/** The kinds in the order the note form offers them. */
export const UNIFIED_NOTE_KIND_IDS = Object.freeze(["waiting", "check", "note"] as const)
export const isUnifiedNoteKind = (value: string): value is UnifiedNoteKind =>
	(UNIFIED_NOTE_KIND_IDS as readonly string[]).includes(value)

/** An admin's note on an approval waiting at T2. Never shown to the maker or written to Airtable. */
export interface UnifiedNote {
	authorName: string
	body: string
	createdAt: string
	id: string
	kind: UnifiedNoteKind
	/** Written by the admin viewing it, who alone may delete it. */
	mine: boolean
	/** When and by whom it was marked done, or null while it is open. */
	resolved: { at: string; by: string } | null
}

/** One website approval on the T2 dashboard. */
export interface UnifiedRow {
	ageDays: number
	approvedAt: string
	id: string
	kind: ReviewKind
	makerName: string
	/** The kinds of its open T2 notes, so the queue can show "waiting on maker" and "check thoroughly" at a glance. */
	noteKinds: UnifiedNoteKind[]
	projectName: string
	reviewerName: string
	sentAt: string | null
	sentBy: string | null
	tier: number | null
}

export interface UnifiedList {
	counts: { [_ in UnifiedStatus]: number }
	/** The pickers' options, counted over the current tab. */
	reviewers: ReviewOption[]
	rows: UnifiedRow[]
	senders: ReviewOption[]
}

/** A website approval as T2 checks it before it goes to the unified database. */
export interface UnifiedReviewDetail {
	/** Why the row can't be written from here, or null when it can. */
	airtableProblem: string | null
	/** For a build: the maker handed it in saying it does not work yet, with a write-up in place of a demo video. Such a build can be sent with no Playable URL. */
	buildFailureWriteup: boolean
	claimedHours: number
	/** For a build: when its design reached the unified database, "" when it hasn't. Null for a design. */
	designSentAt: string | null
	fields: UnifiedField[]
	generatedScreenshots: string[]
	/** True when the maker is banned on Hackatime, which stops the send. False too when Hackatime gave no answer; the send asks again. */
	hackatimeBanned: boolean
	/** The approval's id (`SubmissionReview.id`), which the T2 address is keyed by. */
	id: string
	kind: ReviewKind
	makerName: string
	maxScreenshots: number
	nextId: string | null
	/** T2's notes on this approval, open ones first. */
	notes: UnifiedNote[]
	/** Where this approval sits in the waiting queue, 1-based. Null once it has been sent. */
	position: number | null
	projectId: string
	projectName: string
	reviewedAt: string
	/** The approving reviewer's message to the maker, shown read-only. "" when left empty. */
	reviewerMessage: string
	reviewerName: string
	screenshotOptions: string[]
	/** What to show for a screenshot whose own link will not load here: a README's pasted GitHub image, by its freshly signed URL. */
	screenshotPreviews: { [url: string]: string }
	screenshots: string[]
	/** When it reached the unified database, and who sent it from T2 – null for one ticked by hand in the base. Null while it waits. */
	sent: { at: string; by: string | null } | null
	submissionId: string
	tier: number | null
	total: number
}
