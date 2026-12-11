import "server-only"
import { noteAddressGap, readAddressSnapshot } from "@/lib/airtable/address"
import {
	additionalJustificationCell,
	alternateTrackingJustification,
	justificationValues,
	timelapseLinks,
} from "@/lib/airtable/justification"
import { fieldKey, toFields, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { projectWeekLabel, reviewStatusFor } from "@/lib/airtable/sync-labels"
import { overrideCells, parseUnifiedOverrides } from "@/lib/airtable/unified-overrides"
import { projectUrl } from "@/lib/app-url"
import { hasBuildFailureWriteup, scheduledWeekFor } from "@/lib/config/program"
import { projectTierId } from "@/lib/config/tiers"
import { Phase, PhaseStatus, ReviewResult } from "@/lib/enums"
import { getHoursBreakdown } from "@/lib/hours"
import { countsTowardJournalHours } from "@/lib/hours-rollup"
import { round2 } from "@/lib/money"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { buildDemoObjectKey } from "@/lib/reel-gate"
import { findRepoFile } from "@/lib/repo-checks"
import { repoRefFromLink } from "@/lib/repo-ref"
import { parseDbTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

/**
 * The fields for this submission, exactly as the table names them.
 *
 * While the phase stands approved, what an admin changed at T2 is laid over Half Life's own values (see lib/airtable/unified-overrides), so a refresh cannot undo a correction made before the row went to the unified database.
 *
 * `preview` is T2 asking what Half Life would write, to show beside each override: without the overrides, and without the address-gap trace a real write leaves, which a page view must not add to the audit log each time it is opened.
 */
export async function yswsFieldsFor(
	themeProjectId: string,
	phase: Phase,
	opts?: { preview: boolean },
): Promise<{ [_: string]: unknown } | null> {
	const preview = opts?.preview ?? false
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.include("bomItems", items => items.select("name", "purpose", "quantity", "unitCostUsd"))
		.include("hackatimeLinks", links => links.where({ phase }).select("hackatimeProject"))
		.include("workSessions", sessions =>
			sessions
				.where({ deletedAt: null, phase })
				.orderBy(session => session.createdAt.asc())
				.select("content", "createdAt", "effectiveDate", "hoursClaimed", "hoursSource", "title")
				.include("timelapses", timelapse => timelapse.select("externalId", "playbackUrl")),
		)
		.first()
	if (!project) return null

	// Fresh from HCA, so the address a grant ships to is the one on file today rather than the one from whenever they last signed in.
	const { gap, pii, user } = await readAddressSnapshot(project.userId)
	if (!preview) await noteAddressGap(gap, themeProjectId, phase)

	const week = scheduledWeekFor(project.theme, phase)
	const settings = await getProgramSettings()

	const breakdown = await getHoursBreakdown(themeProjectId, phase)

	// A design is judged from its repo; a build from the video of it working, attached to the latest hand-in. A build handed in with a write-up of why it does not work yet has no video to carry, and a build gets no repo fallback either way: the repo is already in its own column, and a Playable URL quietly pointing at it would send a build with no video to Unified looking complete. Hand-ins from before demo videos were attached left theirs as a closing reel, which is still read here until the backfill copies it onto the hand-in.
	let playableUrl = project.githubRepo ?? ""
	if (phase === Phase.BUILD) {
		const handIn = await db.orm.public.PhaseSubmission.where({ phase, themeProjectId })
			.orderBy(submission => submission.createdAt.desc())
			.select("demoVideoKey", "failureHowToFix", "failureWhatBroke", "notes")
			.first()
		const failureWriteup = hasBuildFailureWriteup(handIn ?? {})
		const demoKey =
			handIn?.demoVideoKey
			?? (failureWriteup ? null : await buildDemoObjectKey(db, project.userId, themeProjectId, project.theme))
		playableUrl = publicUrlFor(demoKey) ?? ""
	}

	const lapseLinks = timelapseLinks(project.workSessions.flatMap(s => s.timelapses))

	const [firstName, ...rest] = (user.name ?? "").trim().split(/\s+/)
	const tier = projectTierId(project)
	const journalUrl = await findRepoFile(project.githubRepo, /(^|\/)journal\.md$/i)
	const cover = publicUrlFor(project.coverImageKey)
	const phaseStatus = phase === Phase.DESIGN ? project.designStatus : project.buildStatus
	// The hand-in in front of the row: its account of what changed belongs to it, so a first hand-in writes a blank and an approved row keeps what was there.
	const openSubmission =
		phaseStatus === PhaseStatus.in_review
			? await db.orm.public.PhaseSubmission.where({ phase, resolvedAt: null, themeProjectId })
					.orderBy(submission => submission.createdAt.desc())
					.select("changesSinceLast")
					.first()
			: null
	// A phase still `in_review` whose latest hand-in was approved is an approval held for T2, which the row shows as `T1 Approved`.
	const heldApproval =
		phaseStatus === PhaseStatus.in_review
		&& (
			await db.orm.public.PhaseSubmission.where({ phase, themeProjectId })
				.orderBy(submission => submission.createdAt.desc())
				.select("resolvedResult")
				.first()
		)?.resolvedResult === ReviewResult.APPROVED

	// A hand-in nobody has decided yet. A held approval has its T1 columns on the row, which a refresh must keep as it keeps an approved row's.
	const open = phaseStatus === PhaseStatus.in_review && !heldApproval

	// The alternate method only exists when there is no tracked evidence to name. It is written at hand-in so the row is never handed to a reviewer without one. An approved row is left alone here: an admin refresh must not overwrite what a reviewer wrote.
	const hasTrackedEvidence = Boolean(user.hackatimeUserId) || project.hackatimeLinks.length > 0 || lapseLinks.length > 0
	const alternateTracking = open
		? hasTrackedEvidence
			? ""
			: alternateTrackingJustification({
					claimedHours: breakdown.journalHoursClaimed,
					entryCount: project.workSessions.filter(s => countsTowardJournalHours(s)).length,
				})
		: undefined

	const justification = justificationValues(
		{
			bomItems: project.bomItems,
			description: project.description,
			hackatimeProjects: project.hackatimeLinks.map(l => l.hackatimeProject),
			hackatimeUserId: user.hackatimeUserId,
			lapseLinks,
			workSessions: project.workSessions.map(session => ({
				...session,
				createdAt: parseDbTimestamp(session.createdAt),
			})),
		},
		{ eventStart: settings.eventStartDate, phase, theme: project.theme },
	)

	const fields = toFields(YSWS_SUBMISSION.fields, {
		// The reviewer's note belongs to the decision in front of the row. A new hand-in has none, so a re-submission clears the previous review's notes along with its status, leaving the project link; an approved row is left alone, because an admin refresh must not erase what the reviewer wrote.
		additionalJustification: open ? additionalJustificationCell(null, projectUrl(themeProjectId)) : undefined,
		codeUrl: project.githubRepo ?? "",
		email: user.email,
		firstName: firstName ?? "",
		lastName: rest.join(" "),
		...(pii.birthday ? { birthday: pii.birthday } : {}),
		// A blank phone is left out rather than written, so a number a backfill already put on the row is never cleared by a hand-in that has none stored.
		...(pii.phone ? { phone: pii.phone } : {}),
		addressLine1: pii.line1 ?? "",
		addressLine2: pii.line2 ?? "",
		alternateTracking,
		changesSinceLast: phaseStatus === PhaseStatus.in_review ? (openSubmission?.changesSinceLast ?? "") : undefined,
		city: pii.city ?? "",
		country: pii.country ?? "",
		description: project.description ?? "",
		// A GitHub-only field: for a repo on another forge there is no GitHub username to send, and the repo URL is carried in its own column anyway.
		githubUsername: (() => {
			const ref = repoRefFromLink(project.githubRepo)
			return ref?.forge.id === "github" ? ref.ownerPath : ""
		})(),
		// The `Justification - …` columns, spread rather than listed: an evidence column we have nothing for is left out of the payload entirely, so a blank is never written over evidence the base already holds (see lib/airtable/justification). A row still in review carries the no-features marker there; an approved row keeps what the decision wrote, because a refresh must not erase the reviewer's box.
		...justification,
		halfLifeProjectId: themeProjectId,
		hoursSelfReported: round2(breakdown.journalHoursClaimed + breakdown.hackatimeClaimedHours),
		journalUrl: journalUrl ?? "",
		playableUrl,
		projectName: project.title,
		projectWeek: projectWeekLabel(week) ?? undefined,
		// The parts are funded once, at design. A build asks for no new money, so its row says $0 rather than repeating the design's request.
		// Payouts are card grants, so the base is evidence rather than the payer: a zero here keeps it from showing a payable figure for a project Half Life has already funded by card grant.
		requestedFunding: 0,
		// The reviewer's note from the decision that was returned. A re-submission puts the phase back in review, so the status goes back to Pending and the note must go with it: left behind, the row shows the old return's words beside a status that says nobody has reviewed it yet.
		reviewerNotes: phaseStatus === PhaseStatus.in_review ? "" : undefined,
		reviewStatus: reviewStatusFor(phaseStatus, heldApproval),
		slackId: user.slackId ?? "",
		specificTechnicalFeatures:
			phaseStatus === PhaseStatus.approved || heldApproval ? undefined : justification.specificTechnicalFeatures,
		stage: phase === Phase.DESIGN ? "Design" : "Build",
		// `starterProjectId` is the one place the choice is kept: set when a starter is taken and cleared when the idea is written over with their own (see lib/onboarding). So the checkbox is `!== null`, derived rather than stored, and a project that left the starter behind reads as `false` here like any other.
		starterProject: project.starterProjectId !== null,
		state: pii.state ?? "",
		// A re-submission puts the row back in review, so the previous decision's T1 and T2 Reviewers no longer stand. An approved row keeps them, as the refresh must not erase who decided.
		t1Reviewer: open ? "" : undefined,
		t2Reviewer: open ? "" : undefined,
		tier: tier ? `Tier ${tier}` : "",
		zip: pii.zip ?? "",
	})
	// An attachment is written as a URL Airtable fetches, so the bytes stay in R2 and the base only references them.
	if (cover) fields[fieldKey(YSWS_SUBMISSION.fields.screenshot)] = [{ url: cover }]
	if (!preview && phaseStatus === PhaseStatus.approved)
		Object.assign(fields, await standingOverrideCells(themeProjectId, phase))
	return fields
}

/** The T2 overrides of the approval that stands for this phase, as cells. None when T2 has not saved any. */
async function standingOverrideCells(themeProjectId: string, phase: Phase): Promise<{ [_: string]: unknown }> {
	const submissions = await db.orm.public.PhaseSubmission.where({ phase, themeProjectId }).select("id").all()
	if (submissions.length === 0) return {}
	const review = await db.orm.public.SubmissionReview.where({ invalidated: false, result: ReviewResult.APPROVED })
		.where(row => row.submissionId.in(submissions.map(submission => submission.id)))
		.where(row => row.unifiedOverrides.isNotNull())
		.orderBy(row => row.createdAt.desc())
		.select("unifiedOverrides")
		.first()
	return review ? overrideCells(parseUnifiedOverrides(review.unifiedOverrides)) : {}
}
