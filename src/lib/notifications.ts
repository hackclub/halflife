import "server-only"
import { disputeThreadUrl, projectUrl, reviewDecisionUrl } from "@/lib/app-url"
import { AuditAction, logAudit } from "@/lib/audit"
import { participantProjectTitle } from "@/lib/config/program"
import { Phase, ReviewResult } from "@/lib/enums"
import { messageOf } from "@/lib/errors"
import type { InputJsonObject } from "@/lib/json"
import { safeSrc } from "@/lib/markdown"
import { formatUsd } from "@/lib/money"
import db from "@/lib/prisma8"
import { formatProgramDate, getProgramSettings } from "@/lib/program"
import { SUBMISSION_LIMIT, submissionBudget } from "@/lib/resubmissions"
import { HELP_CHANNEL_URL } from "@/lib/routes"
import { trackSideEffect } from "@/lib/side-effects"
import { postMessage, sendDM } from "@/lib/slack"
import { escapeLikePattern } from "@/lib/text"
import { parseDbTimestamp } from "@/lib/time"

/**
 * Telling a maker what a review decided.
 *
 * A Slack DM, and nothing else: email is sent from the submission's Airtable row by a Loops workflow, so nothing here mails anyone.
 *
 * Best-effort: a decision must never fail because Slack is down, so a failure becomes a `NOTIFICATION_FAILURE` audit row rather than an error. The in-app project page is still the source of truth, so a missed message is inconvenient, not lost.
 *
 * Called after the decision transaction has committed, from the decision routes (the review console and the admin override), so the two cannot drift.
 */

export interface ReviewOutcomeNotice {
	/**
	 * The reviewer's note to the maker, or null when there was none.
	 *
	 * Null is ordinary rather than exceptional: Ari decides without a note often enough that substituting its generic fallback would put "Reviewer's note: Ari asked for changes before this can be approved." into a maker's DM – a line that says the same thing twice and tells them nothing they can act on. The project page keeps whatever the review itself recorded; this is only what goes in the message.
	 */
	note: string | null
	phase: Phase
	result: ReviewResult
	themeProjectId: string
}

/** The body of one outcome, in the voice the platform uses everywhere else. */
function headline(
	result: ReviewResult,
	phase: string,
	title: string,
	resubmitBy: string | null,
	submissionsLeft: number | null,
): { body: string; next?: string } {
	const what = `${phase} for ${title}`
	switch (result) {
		case ReviewResult.APPROVED:
			return { body: `Good news: your ${what} was approved.` }
		case ReviewResult.RETURNED:
			return {
				// A returned submission is a request to do something, so the maker needs to know who is asking. A console decision was made by a volunteer, and this deliberately does not name them: a reviewer's address has no business in a participant's DM, and the project page already shows the review it came from.
				body: `A Half Life reviewer asked for changes on your ${what}.`,
				// The half that makes it actionable. What the status now permits is more work rather than less, and without this line the message reads as a verdict while the trail's own wording does the explaining somewhere a maker may never look. A return has just granted a week, so the date is worth more than "until it closes": it is the one thing the maker will come back to.
				next:
					submissionsLeft === 0
						? `You've used all ${SUBMISSION_LIMIT} submissions for this phase, so you cannot submit it again. If you think the decision is wrong, open a ticket in #half-life-help: ${HELP_CHANNEL_URL}`
						: resubmitBy
							? `Fix it and submit it again from the project page. You have until ${resubmitBy} to resubmit.`
							: "Fix it and submit it again from the project page. Your week still takes submissions until it closes.",
			}
		case ReviewResult.REJECTED:
			return { body: `Your ${what} was not approved.` }
		default:
			return { body: `There is an update on your ${what}.` }
	}
}

export interface ReviewOutcomeMessage {
	/**
	 * The reviewer's own words, or null.
	 *
	 * Kept as its own field rather than a paragraph among the rest, because it is the one part a human typed and the only part with line breaks worth keeping: a channel that folds it into a sentence loses where one request ended and the next began.
	 */
	note: string | null
	/** Our words, in order. The reviewer's note is deliberately not among them. */
	prose: string[]
}

/**
 * The message a decision produces, as pure data.
 *
 * Separated from the sending so that what a maker is actually told can be read, and checked, without a Slack call: the words are the part that is easy to get wrong and the part nobody notices until a participant is confused by one.
 */
export function reviewOutcomeMessage(
	notice: Pick<ReviewOutcomeNotice, "result" | "note">,
	context: { phase: Phase; title: string; resubmitBy?: string | null; submissionsLeft?: number | null },
): ReviewOutcomeMessage {
	const phaseLabel = context.phase === Phase.DESIGN ? "design" : "build"
	const { body, next } = headline(
		notice.result,
		phaseLabel,
		context.title,
		context.resubmitBy ?? null,
		context.submissionsLeft ?? null,
	)
	const note = notice.note?.trim() || ""
	return { note: note || null, prose: [body, ...(next ? [next] : [])] }
}

/**
 * The message as flat paragraphs, in the one order a plain-text channel wants.
 *
 * Ours first and the reviewer's last, so the note lands under the line that explains it. One definition instead of each caller reassembling the message, because the order is part of what the note means.
 */
function plainLines(message: { prose: readonly string[]; note: string | null }): string[] {
	return [...message.prose, ...(message.note ? [message.note] : [])]
}

/**
 * Write one notice to the maker as a Slack DM.
 *
 * The only channel: email goes out from the submission's Airtable row through a Loops workflow, so a decision is not mailed from here. A maker with no Slack id is told nothing by this deployment, which is the accepted trade – the project page still shows the decision.
 *
 * `note` is a reviewer's own words when there are any; a notice whose reason is ours (a failed send, say) passes none and says so in `prose` instead.
 */
async function deliverToMaker(input: {
	themeProjectId: string
	phase: Phase
	/** Recorded on the audit row, so a failure names the notice it belonged to. */
	kind: string
	prose: readonly string[]
	note: string | null
	slackId: string | null
	/** Extra fields for the audit row, for a notice whose kind and phase alone do not say enough. */
	meta?: InputJsonObject
}): Promise<void> {
	const { slackId } = input
	if (!slackId) return

	// Every word here except our own link is interpolated: the reviewer's note from Ari, the maker's project title, a send's refusal reason. Slack mrkdwn turns `<@U…>`, `<!channel>` and `<url|text>` into mentions and links, so the text is escaped before it goes out; the link is ours and stays live.
	const url = projectUrl(input.themeProjectId)
	const link = url ? `\n<${url}|Open the project>` : ""
	const images = noteImages(input.note)
	// Mrkdwn has no image syntax, so a pasted picture is its bare link in the text and an image block in the blocks.
	const plain = `${plainLines({ ...input, note: images.linked })
		.map(escapeSlackText)
		.join("\n\n")}${link}`

	await trackSideEffect(
		"slack",
		{
			actorId: null,
			metadata: { kind: input.kind, phase: input.phase, ...input.meta },
			targetId: input.themeProjectId,
			targetType: "ThemeProject",
		},
		async () => {
			if (images.urls.length === 0) return sendDM(slackId, plain)
			const text = `${plainLines({ ...input, note: images.stripped })
				.map(escapeSlackText)
				.join("\n\n")}${link}`
			const blocks = [
				...chunk(text, SECTION_LIMIT).map(part => ({ text: { text: part, type: "mrkdwn" }, type: "section" })),
				...images.urls.map(src => ({ alt_text: "Image from the reviewer", image_url: src, type: "image" })),
			]
			// Slack fetches each picture itself and refuses the whole message when one will not load, which must not cost the maker the decision.
			await sendDM(slackId, plain, blocks).catch(async (err: unknown) => {
				console.warn("[notifications] image blocks refused, sending text only:", err)
				await sendDM(slackId, plain)
			})
		},
	)
}

/** Slack's ceiling on one section block's text. */
const SECTION_LIMIT = 3000
const MAX_IMAGE_BLOCKS = 10
const MD_IMAGE = /!\[[^\]]*\]\(([^)\s]+)\)/g

/** A reviewer's note with its Markdown images taken out: as bare links for plain text, removed for blocks, and the sources Slack can draw. */
function noteImages(note: string | null): { linked: string | null; stripped: string | null; urls: string[] } {
	if (!note) return { linked: note, stripped: note, urls: [] }
	const urls: string[] = []
	for (const m of note.matchAll(MD_IMAGE)) {
		const src = m[1] === undefined ? undefined : safeSrc(m[1])
		if (src?.startsWith("https://") && !urls.includes(src) && urls.length < MAX_IMAGE_BLOCKS) urls.push(src)
	}
	const linked = note.replaceAll(MD_IMAGE, (_, src: string) => src)
	const stripped = note
		.replaceAll(MD_IMAGE, (_whole, src: string) => (urls.includes(src) ? "" : src))
		.replaceAll(/\n{3,}/g, "\n\n")
		.trim()
	return { linked, stripped: stripped || null, urls }
}

function chunk(text: string, size: number): string[] {
	const parts: string[] = []
	for (let at = 0; at < text.length; at += size) parts.push(text.slice(at, at + size))
	return parts
}

/**
 * Tell the maker, whatever happens.
 *
 * Nothing in here may reach the caller: the decision is already committed by the time this runs, so a throw would turn a finished decision into an error for the reviewer while the maker heard nothing. So a failure here is caught and written down, where an admin can see that somebody needs chasing.
 */
export async function notifyReviewOutcome(notice: ReviewOutcomeNotice): Promise<void> {
	try {
		await deliverReviewOutcome(notice)
	} catch (err) {
		const message = messageOf(err)
		console.error(`[notifications] review outcome notice failed for ${notice.themeProjectId}:`, err)
		await logAudit({
			action: AuditAction.NOTIFICATION_FAILURE,
			metadata: {
				error: message,
				kind: "review_outcome",
				phase: notice.phase,
				result: notice.result,
				// Which half of the send gave up. The channel records its own; this is everything before it, which is exactly the part nothing else watches.
				stage: "before_channels",
			},
			targetId: notice.themeProjectId,
			targetType: "ThemeProject",
		})
	}
}

/** Website approvals decided before this were messaged when they were decided, so T2 sending them on must not message them again. */
const APPROVAL_NOTICE_AT_T2_FROM = "2026-12-07T16:54:00Z"

/**
 * Tell the makers of website approvals that T2 has just sent on, which is when a website approval is announced: the decision route holds it back (see `publishReviewDecision`), so a maker is not told before an admin has checked it. Best-effort, like every notice here.
 */
export async function notifyApprovalSentOn(reviewIds: readonly string[]): Promise<void> {
	if (reviewIds.length === 0) return
	const reviews = await db.orm.public.SubmissionReview.where(review => review.id.in([...reviewIds]))
		.select("createdAt", "feedback", "invalidated", "result")
		.include("submission", handIn => handIn.select("phase", "themeProjectId"))
		.all()
	const from = new Date(APPROVAL_NOTICE_AT_T2_FROM)
	for (const review of reviews) {
		if (!review.submission || review.invalidated || review.result !== ReviewResult.APPROVED) continue
		if (parseDbTimestamp(review.createdAt) < from) continue
		await notifyReviewOutcome({
			note: review.feedback || null,
			phase: review.submission.phase,
			result: ReviewResult.APPROVED,
			themeProjectId: review.submission.themeProjectId,
		})
	}
}

/** A maker's grant card was issued, and they are told at the moment it happens rather than whenever they next look. */
export interface FundingIssuedNotice {
	/** The issued card's amount, in cents. */
	amountCents: number
	phase: Phase
	themeProjectId: string
}

/**
 * The message a card issuance produces, as pure data – same split as {@link reviewOutcomeMessage}, for the same reason.
 *
 * HCB emails the card itself; this DM is the signpost that it exists and what to do with it, since the email is easy to miss and the funding chip alone never said the money had moved.
 */
export function fundingIssuedMessage(notice: FundingIssuedNotice, context: { title: string }): ReviewOutcomeMessage {
	return {
		note: null,
		prose: [
			`Good news: your grant card for ${context.title} was issued (${formatUsd(notice.amountCents / 100)}). Check your email from HCB for the card, then order your parts from the vendors on your BOM.`,
		],
	}
}

/**
 * Tell the maker their grant card was issued.
 *
 * Called from the issuance paths (the card process and the CSV reconcile) once the card row stands issued, never before: a notice for money that then failed to record would send the maker shopping with nothing to pay with. Best-effort, like every notice here.
 */
export async function notifyFundingIssued(notice: FundingIssuedNotice): Promise<void> {
	try {
		await deliverFundingIssued(notice)
	} catch (err) {
		const message = messageOf(err)
		console.error(`[notifications] funding-issued notice failed for ${notice.themeProjectId}:`, err)
		await logAudit({
			action: AuditAction.NOTIFICATION_FAILURE,
			metadata: {
				error: message,
				kind: "funding_issued",
				phase: notice.phase,
				stage: "before_channels",
			},
			targetId: notice.themeProjectId,
			targetType: "ThemeProject",
		})
	}
}

async function deliverFundingIssued(notice: FundingIssuedNotice): Promise<void> {
	const project = await db.orm.public.ThemeProject.whereUnique({ id: notice.themeProjectId })
		.select("theme", "title")
		.include("user", user => user.select("slackId"))
		.first()
	if (!project?.user) return
	const message = fundingIssuedMessage(notice, { title: participantProjectTitle(project) })
	await deliverToMaker({
		kind: "funding_issued",
		meta: { amountCents: notice.amountCents },
		note: message.note,
		phase: notice.phase,
		prose: message.prose,
		slackId: project.user.slackId,
		themeProjectId: notice.themeProjectId,
	})
}

async function deliverReviewOutcome(notice: ReviewOutcomeNotice): Promise<void> {
	const project = await db.orm.public.ThemeProject.whereUnique({ id: notice.themeProjectId })
		.select("submissionExtensionUntil", "theme", "title")
		.include("user", user => user.select("slackId"))
		.first()
	if (!project?.user) return

	const title = participantProjectTitle(project)
	// A return grants the project a week, so its message can name the day the maker can resubmit through. Formatted in the program's timezone, the same one the dashboard's own deadlines use, rather than the server's.
	const resubmitBy =
		notice.result === ReviewResult.RETURNED && project.submissionExtensionUntil
			? formatProgramDate(
					parseDbTimestamp(project.submissionExtensionUntil),
					(await getProgramSettings()).programTimezone,
				)
			: null
	// A return is a request to submit again, so the message must not ask for one the cap refuses. Read from the same rows the gate reads: the submission just decided is already counted, and a return that spends the last one says so.
	let submissionsLeft: number | null = null
	if (notice.result === ReviewResult.RETURNED) {
		const rows = await db.orm.public.PhaseSubmission.where({
			phase: notice.phase,
			themeProjectId: notice.themeProjectId,
		})
			.select("createdAt", "id", "phase")
			.all()
		submissionsLeft = submissionBudget(
			rows.map(row => ({ createdAt: parseDbTimestamp(row.createdAt), id: row.id, phase: row.phase })),
			notice.phase,
		).remaining
	}
	const message = reviewOutcomeMessage(notice, { phase: notice.phase, resubmitBy, submissionsLeft, title })

	await deliverToMaker({
		kind: "review_outcome",
		meta: { result: notice.result },
		note: message.note,
		phase: notice.phase,
		prose: message.prose,
		slackId: project.user.slackId,
		themeProjectId: notice.themeProjectId,
	})
}

/** Escapes the three characters Slack mrkdwn gives meaning to, so interpolated text cannot become a mention or a link. */
function escapeSlackText(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

/**
 * Who decided the submission a dispute is about, and where its review and thread live.
 *
 * A console decision carries the reviewer's own account, so the id is one join away. An Ari decision has no account link by design (see `finalizeReview`), so the address Ari reported is matched to an account instead – the same resolution the daily review summary makes – and a reviewer with no account here pings nobody rather than the wrong person.
 *
 * Both links name the local submission: `/admin/disputes/<id>` is where the dispute thread is read and answered, and `/reviews/<id>` is the decision screen on the review platform.
 */
async function disputeContext(
	submissionId: string,
): Promise<{ decisionUrl: string; threadUrl: string; slackId: string | null }> {
	const submission = await db.orm.public.PhaseSubmission.whereUnique({ id: submissionId })
		.select("themeProjectId")
		.include("reviews", reviews =>
			reviews
				.orderBy(rev => rev.createdAt.desc())
				.where({ invalidated: false })
				.limit(1)
				.select("reviewerEmail")
				.include("reviewer", reviewer => reviewer.select("slackId")),
		)
		.first()

	const review = submission?.reviews[0]
	let slackId = review?.reviewer?.slackId ?? null
	const email = review?.reviewerEmail?.trim()
	if (!slackId && email) {
		const account = await db.orm.public.User.where(user => user.email.ilike(escapeLikePattern(email)))
			.select("slackId")
			.first()
		slackId = account?.slackId ?? null
	}

	return {
		decisionUrl: reviewDecisionUrl(submissionId),
		slackId,
		threadUrl: disputeThreadUrl(submissionId),
	}
}

/**
 * Ask staff to look again at a decision a maker has disputed.
 *
 * Posted to `SLACK_DISPUTES_CHANNEL_ID` when it is set. A deployment without it still has the dispute in the console and the audit log, so nothing is lost.
 *
 * The reviewer who made the disputed decision is pinged and given links straight to the hand-in: the review console thread, where the dispute can be answered, and the decision screen on the review platform, where it can be re-read and made again. Both are additions to the same channel post rather than a DM: the point is that whoever picks it up has the reviewer named and the conversation a click away. A reviewer with no account on this deployment simply drops the ping.
 */
export async function notifyStaffDispute(input: {
	/** The decided submission the dispute is against, so the reviewer and links can be found. */
	submissionId: string
	themeProjectId: string
	title: string
	phase: Phase
	note: string
	participant: string
}): Promise<void> {
	const channel = process.env.SLACK_DISPUTES_CHANNEL_ID
	if (!channel) return
	const phase = input.phase === Phase.DESIGN ? "design" : "build"

	const { decisionUrl, threadUrl, slackId } = await disputeContext(input.submissionId)
	const disputeUrl = projectUrl(input.themeProjectId)
	// A participant's words land in staff's channel, where `<@U…>` and `<!channel>` are live mentions and `<url|text>` is a link; quoting does not neutralise them, so the three characters Slack mrkdwn gives meaning to are escaped. The reviewer ping and our own links are ours, so they stay outside the escaping.
	const quoted = escapeSlackText(input.note)
		.trim()
		.split("\n")
		.map(line => `> ${line}`)
		.join("\n")
	const links = [
		disputeUrl ? `<${disputeUrl}|Open the project>` : null,
		// Empty when the deployment names no origin (lib/app-url), so the link is left out rather than sent with no URL in it.
		threadUrl ? `<${threadUrl}|Open the dispute thread>` : null,
		decisionUrl ? `<${decisionUrl}|Open the review decision>` : null,
	].filter(link => link !== null)
	const text = `${slackId ? `<@${slackId}> ` : ""}Review dispute on *${escapeSlackText(input.title)}* (${phase}) by ${escapeSlackText(input.participant)}:\n\n${quoted}${
		links.length > 0 ? `\n\n${links.join("\n")}` : ""
	}`
	await trackSideEffect(
		"slack",
		{ actorId: null, metadata: { kind: "review_dispute" }, targetId: input.themeProjectId, targetType: "ThemeProject" },
		() => postMessage(channel, text),
	)
}

/**
 * Tell the maker a reviewer has answered their dispute.
 *
 * Slack only, and best-effort: the thread on the project page is the record, the DM is the nudge. A dispute's state is mirrored to `Dispute - Status` on the row (see `mirrorDisputeToYsws`), never to a Loops column, so opening or closing one emails nobody and the conversation stays in Half Life. Quiet in the same way as a review notice: a failure becomes a `NOTIFICATION_FAILURE` row rather than an error, because a reply that has already been written must not fail over a Slack outage.
 */
export async function notifyDisputeReply(input: { body: string; phase: Phase; themeProjectId: string }): Promise<void> {
	try {
		const project = await db.orm.public.ThemeProject.whereUnique({ id: input.themeProjectId })
			.select("theme", "title")
			.include("user", user => user.select("slackId"))
			.first()
		if (!project?.user) return

		const phase = input.phase === Phase.DESIGN ? "design" : "build"
		await deliverToMaker({
			kind: "dispute_reply",
			meta: { phase: input.phase },
			note: input.body,
			phase: input.phase,
			prose: [`A reviewer replied to your dispute on the ${phase} for ${participantProjectTitle(project)}.`],
			slackId: project.user.slackId,
			themeProjectId: input.themeProjectId,
		})
	} catch (err) {
		const message = messageOf(err)
		console.error(`[notifications] dispute reply notice failed for ${input.themeProjectId}:`, err)
		await logAudit({
			action: AuditAction.NOTIFICATION_FAILURE,
			metadata: { error: message, kind: "dispute_reply", phase: input.phase, stage: "before_channels" },
			targetId: input.themeProjectId,
			targetType: "ThemeProject",
		})
	}
}
