import "server-only"
import { and } from "@prisma/orm-postgres/orm-client"
import type { Models } from "@/app/generated/prisma8/contract.d"
import { markChecksPassed } from "@/lib/analytics"
import { partsFundingFor } from "@/lib/bom"
import { fundingAgreementMissing } from "@/lib/bom-policy"
import { usesStarterDefaultDescription } from "@/lib/config/onboarding"
import { submitFloorFor } from "@/lib/config/printers"
import { BUILD_WRITEUP_SECTION_MIN_CHARS, MIN_PROJECT_DESCRIPTION_CHARS, scheduledWeekFor } from "@/lib/config/program"
import { firmwareWaiverCovers } from "@/lib/config/repo-checks"
import { getTierOrThrow, projectTierId } from "@/lib/config/tiers"
import { lockUserCredit } from "@/lib/currency"
import { Phase, PhaseStatus, ReviewResult, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { getHoursBreakdown } from "@/lib/hours"
import { lockKey } from "@/lib/locks"
import { formatUsd, round2 } from "@/lib/money"
import { phaseStatusUpdate, statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import {
	assertDesignOpen,
	assertWeekStarted,
	effectiveDateFor,
	getProgramSettings,
	getSubmissionAccess,
	ignoresSchedule,
	latestWeekExtension,
	type ProgramSettings,
	SUBMISSIONS_CLOSED_MESSAGE,
	weekNumberForDate,
} from "@/lib/program"
import { checkRepo } from "@/lib/repo-checks"
import { RESUBMISSION_LIMIT, SUBMISSION_LIMIT_MESSAGE, submissionBudget } from "@/lib/resubmissions"
import { parseDbTimestamp } from "@/lib/time"
import { requireConfirmedUploads } from "@/lib/uploads/confirmed"
import { isOwnedKey } from "@/lib/uploads/r2"
import { warmupPhaseOf } from "@/lib/warmup"

/**
 * Whether a phase can be submitted right now.
 *
 * Build may be submitted once design has been submitted at least once – not once design has been *approved*. With five concurrent themes sharing one review queue, gating on approval turns a reviewer-capacity problem into a participant-blocked problem: someone would sit idle through their build week waiting on a queue. The finalize path does require design approved before a build can be approved, so the ordering invariant holds where money is involved and not where it only costs people time.
 */
export function canSubmitPhase(
	project: Pick<Models.public_ThemeProject, "theme" | "designStatus" | "buildStatus" | "warmupPhase">,
	phase: Phase,
	resubmissionsUsed = 0,
): { ok: true } | { ok: false; code: "ALREADY_SUBMITTED" | "PHASE_LOCKED" | "SUBMISSION_LIMIT"; message: string } {
	// A warm-up is one submission, as the phase it was made for: a design asking for funding, or a finished build. Never the other, never both.
	if (project.theme === Theme.WARMUP && phase !== warmupPhaseOf(project))
		return {
			code: "PHASE_LOCKED",
			message:
				warmupPhaseOf(project) === Phase.DESIGN
					? "This warm-up project is submitted as a design"
					: "This warm-up project is submitted as a finished build",
			ok: false,
		}

	const status = statusFor(project, phase)
	if (status === PhaseStatus.in_review)
		return { code: "ALREADY_SUBMITTED", message: "This phase is already in review", ok: false }

	if (status === PhaseStatus.approved)
		return { code: "PHASE_LOCKED", message: "This phase is already approved", ok: false }

	if (status === PhaseStatus.rejected)
		return {
			code: "PHASE_LOCKED",
			message: "This phase was rejected. Ask an admin to reopen it.",
			ok: false,
		}

	// A return is the one review state a maker acts on, and each phase may turn it into a new hand-in twice before its three submissions are spent. Leaving the phase `update_requested` is deliberate: the work is still returned, so a dispute or a reviewer is the way forward rather than another trip through the queue.
	if (status === PhaseStatus.update_requested && resubmissionsUsed >= RESUBMISSION_LIMIT)
		return { code: "SUBMISSION_LIMIT", message: SUBMISSION_LIMIT_MESSAGE, ok: false }

	// A warm-up project is one phase by nature – it was handed in through the pre-season form, not designed and then built – so the design-first rule does not apply to it.
	if (phase === Phase.BUILD && project.theme !== Theme.WARMUP) {
		if (project.designStatus === PhaseStatus.draft)
			return {
				code: "PHASE_LOCKED",
				message: "Submit this project's design before submitting the build",
				ok: false,
			}
		// A rejected design can never be approved, and the build approval requires an approved design, so a build handed
		// in behind one would sit in the queue forever. Refuse it and name the way out.
		if (project.designStatus === PhaseStatus.rejected)
			return {
				code: "PHASE_LOCKED",
				message:
					"This project's design was rejected, so the build cannot be submitted. Ask an admin to reopen the design.",
				ok: false,
			}
	}

	return { ok: true }
}

/**
 * The same decision `getSubmissionAccess` makes, taken from columns read on the transaction client. `getProgramSettings` caches the settings row for the request, so only a read on `tx` sees a submissions toggle that commits between the route's pre-check and the write.
 */
function accessOpenOnClient(
	settings: Pick<ProgramSettings, "submissionsOpen" | "submissionsCloseAt"> | null,
	userExtension: string | null | undefined,
	projectExtension: string | null | undefined,
	weekExtension: Date | null,
	now: Date,
): boolean {
	const userExt = userExtension ? parseDbTimestamp(userExtension) : null
	const projectExt = projectExtension ? parseDbTimestamp(projectExtension) : null
	const weekExt = weekExtension
	if (!settings) return false
	if (settings.submissionsOpen && (!settings.submissionsCloseAt || settings.submissionsCloseAt > now)) return true
	if (userExt && userExt > now) return true
	if (projectExt && projectExt > now) return true
	if (weekExt && weekExt > now) return true
	return false
}

/** What the maker wrote for the reviewer on the submit sheet. */
export interface SubmissionMakerNotes {
	/** What changed since the review that returned this phase. Required on a resubmission, and dropped on a first hand-in. */
	changesSinceLast?: string | null
	/** Optional notes about the project, on any hand-in. */
	extraNotes?: string | null
	/** How the maker would fix it: the second half of a build's failure write-up, handed in instead of a demo video. Dropped on a design. */
	failureHowToFix?: string | null
	/** What broke: the first half of a build's failure write-up, handed in instead of a demo video. Dropped on a design. */
	failureWhatBroke?: string | null
}

/** Options for a submission made on someone else's behalf. `force` skips the programme's timing gates, the repo checks and the build demo gate, and nothing else: an admin forcing a hand-in has no way to attach the maker's video, so T2 is where a forced build without one is stopped instead. */
export interface SubmitOptions {
	force?: boolean
}

export async function submitPhase(
	userId: string,
	themeProjectId: string,
	phase: Phase,
	notes: string | null,
	attachmentKeys: string[] = [],
	demoVideoKey: string | null = null,
	partialFundingAccepted = false,
	fundingDeclined = false,
	noMicrocontroller = false,
	makerNotes: SubmissionMakerNotes = {},
	options: SubmitOptions = {},
): Promise<Omit<Models.public_PhaseSubmission, "claim" | "deferredApproval" | "dispute" | "reviews" | "themeProject">> {
	const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id: themeProjectId, userId }).first()
	if (!project) throw new HttpError("NOT_FOUND", "Project not found")

	// The programme's timing gates. An admin's forced submit skips them: the window may have closed, or the week may not have opened for this maker yet, and the reason for the hand-in is the admin's to give.
	// The design deadline holds for a forced submit too: a design the deadline has closed cannot be handed in by anyone.
	if (phase === Phase.DESIGN) await assertDesignOpen(themeProjectId)
	if (!options.force) {
		const access = await getSubmissionAccess(userId, themeProjectId)
		if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)
		await assertWeekStarted(scheduledWeekFor(project.theme, phase), userId)
	}

	const submissionRows = await db.orm.public.PhaseSubmission.where({ phase, themeProjectId })
		.select("createdAt", "id", "phase")
		.all()
	const budget = submissionBudget(
		submissionRows.map(row => ({ createdAt: parseDbTimestamp(row.createdAt), id: row.id, phase: row.phase })),
		phase,
	)

	// An admin's forced hand-in is not held to the maker's three submissions: the budget limits the maker, not the staff handing a phase in for them.
	const eligible = canSubmitPhase(project, phase, options.force ? 0 : budget.resubmissions)
	if (!eligible.ok) throw new HttpError(eligible.code, eligible.message)

	// A resubmission says what changed since the review that returned it, as Fabricate asks: the reviewer reads it first, and it is what the old "I fixed everything" box stood in for. A forced submit is an admin's, with nothing for the maker to answer. A first hand-in has no last review, so anything sent is dropped rather than stored.
	const resubmitting = statusFor(project, phase) === PhaseStatus.update_requested
	const changesSinceLast = resubmitting ? (makerNotes.changesSinceLast ?? null) : null
	if (resubmitting && !changesSinceLast && !options.force)
		throw new HttpError("VALIDATION_FAILED", "Say what you changed since the last submission before resubmitting")

	// The description floor predates the console: the Ari integration refused a ship without one, and week one's onboarding lets the maker leave it blank (the project form for other weeks does not). It stays until it is decided whether reviewers still need it, so it is enforced here, beside the hours check, where the maker can fix it.
	//
	// The floor is the same 100 characters the project page and submit sheet show: a description that only repeats the title gives a reviewer nothing to decide against.
	const descriptionLength = project.description?.trim().length ?? 0
	if (descriptionLength < MIN_PROJECT_DESCRIPTION_CHARS)
		throw new HttpError(
			"UNPROCESSABLE",
			`Write at least ${MIN_PROJECT_DESCRIPTION_CHARS} characters about your project before submitting this phase (you have ${descriptionLength})`,
		)

	// A starter's description is the guide's words, not the maker's. A project that still carries it has not said what it made or changed, and the reviewer has nothing to judge originality against – so refuse here, before the review queue, with the fix the maker can make.
	if (usesStarterDefaultDescription(project.starterProjectId, project.description))
		throw new HttpError(
			"UNPROCESSABLE",
			"Write your own project description before submitting: this is still the starter project's default description. Say what you changed, why you made it, and what makes it yours.",
		)

	if (!project.coverImageKey)
		throw new HttpError(
			"UNPROCESSABLE",
			"Upload a photo or screenshot of the project as its cover before submitting this phase",
		)

	// A build is judged from the video of it working, attached to this hand-in – or, when the maker says it does not work yet, from their failure write-up instead: what broke, and how they would fix it, at least BUILD_WRITEUP_SECTION_MIN_CHARS in each half. The write-up stands in for the video, so each half has to carry specifics a reviewer can judge, not a sentence. The submit sheet asks which it is and refuses to carry on without the matching evidence; this is that gate held by the server, so a hand-in that bypasses the sheet cannot reach review – or Unified – with nothing to judge it by. The write-up is the maker's own declaration that the build is not working, which is exactly the honest-failure path, so its presence is the evidence. A forced submit is exempt: an admin handing a phase in on a maker's behalf has no way to attach the maker's video.
	const whatBroke = (makerNotes.failureWhatBroke ?? "").trim()
	const howToFix = (makerNotes.failureHowToFix ?? "").trim()
	const failureWriteup =
		whatBroke.length >= BUILD_WRITEUP_SECTION_MIN_CHARS && howToFix.length >= BUILD_WRITEUP_SECTION_MIN_CHARS
	const partialFailureWriteup = !failureWriteup && (whatBroke.length > 0 || howToFix.length > 0)
	// Both at once is two contradictory stories for one build – a video of it working and a declaration that it
	// does not work yet – and downstream reads the video first while classifying the hand-in as a no-video
	// failure. Refuse rather than pick for the maker: the sheet sends one or the other.
	if (phase === Phase.BUILD && !options.force && demoVideoKey && (failureWriteup || partialFailureWriteup))
		throw new HttpError(
			"VALIDATION_FAILED",
			"Send the demo video of it working or the write-up of why it does not work yet, not both.",
		)
	// A half-written write-up is the maker saying the build does not work yet without giving the reviewer the
	// evidence to judge it by, so all that is missing gets named rather than the generic no-evidence refusal.
	if (phase === Phase.BUILD && !options.force && !demoVideoKey && partialFailureWriteup) {
		const short: string[] = []
		if (whatBroke.length < BUILD_WRITEUP_SECTION_MIN_CHARS)
			short.push(`what broke (${whatBroke.length} of ${BUILD_WRITEUP_SECTION_MIN_CHARS})`)
		if (howToFix.length < BUILD_WRITEUP_SECTION_MIN_CHARS)
			short.push(`how you would fix it (${howToFix.length} of ${BUILD_WRITEUP_SECTION_MIN_CHARS})`)
		throw new HttpError(
			"VALIDATION_FAILED",
			`Both halves of the failure write-up are required, at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters each. Still short: ${short.join(", ")}.`,
		)
	}
	if (phase === Phase.BUILD && !options.force && !demoVideoKey && !failureWriteup)
		throw new HttpError(
			"UNPROCESSABLE",
			`Attach a video of the project working before submitting this build, or write up what broke and how you would fix it (at least ${BUILD_WRITEUP_SECTION_MIN_CHARS} characters on each).`,
		)

	// A deleted reel still owed no longer holds a hand-in: the checkpoint reopens and stays visibly undone, but submitting (closing reel attached below) is not made to wait on re-recording it.

	// A submission must not be able to file someone else's evidence as its own. Refuse rather than filter: silently dropping a stranger's key hands back a success with the evidence missing, which the maker only finds out at review.
	const foreign = attachmentKeys.filter(key => !isOwnedKey(userId, key))
	if (foreign.length > 0) throw new HttpError("VALIDATION_FAILED", "Those uploads are not yours")

	// And the object behind the key has to be a checked upload, not a name: the confirmation record is what an upload
	// leaves behind after its bytes, size and type were verified.
	await requireConfirmedUploads(userId, attachmentKeys, ["sessions", "covers"])

	// The demo video is evidence like the carts: a design carries none, and a build's has to be the maker's own checked upload, never a name somebody typed or a stranger's key.
	if (demoVideoKey && phase !== Phase.BUILD)
		throw new HttpError("VALIDATION_FAILED", "A demo video is only handed in with a build")
	if (demoVideoKey && !isOwnedKey(userId, demoVideoKey))
		throw new HttpError("VALIDATION_FAILED", "Those uploads are not yours")
	if (demoVideoKey) await requireConfirmedUploads(userId, [demoVideoKey], ["posts"])

	const breakdown = await getHoursBreakdown(themeProjectId, phase)
	// Counted in hours rather than in entries: a HACKATIME_TRACKED entry is a journal entry that claims no time of its own, so counting entries would let a phase be handed in with no countable work at all.
	if (breakdown.journalHours <= 0 && breakdown.hackatimeHours <= 0)
		throw new HttpError("UNPROCESSABLE", "Log at least one work session with hours on it before submitting this phase")

	// A tier's funded block is the floor a design week is handed in on, and until now that floor lived only in the submit sheet. It is the gate the tier promises: a tier-3 request funds twenty hours and a hundred dollars of parts, so it cannot be handed in on an hour of work. The client refuses a tier below its floor; this is the same rule held by the server, so a request that bypasses the sheet cannot buy a grant with less work than the grant is for.
	if (phase === Phase.DESIGN) {
		// The maker's request, not a `tier` written before a decision: on an imported project the import's copy of the old platform's tier sits there and would gate a Tier 2 request at Tier 1's floor. See `projectTierId`.
		const tierId = projectTierId(project)
		const floor = submitFloorFor(getTierOrThrow(tierId).fundingHours)
		if (breakdown.effectiveHours < floor)
			throw new HttpError(
				"UNPROCESSABLE",
				`Tier ${tierId} needs ${floor}h of design time to submit and you have logged ${round2(breakdown.effectiveHours)}h. Pick a tier you have earned.`,
			)
	}

	// An account under review is stopped here. Identity verification is not: it is asked of the shop instead (see lib/shop), so a maker can explore, journal and hand work in without having verified, and meets it only when they try to spend.
	const user = await db.orm.public.User.whereUnique({ id: userId }).select("fraudFlagged").first()
	if (user?.fraudFlagged) throw new HttpError("FORBIDDEN", "Your account is under review. Reach out in Slack.")

	// The repo checks, run here rather than trusted from the sheet: what the maker was shown a minute ago is not an authorisation. They exist so a maker fixes what would get the week rejected before it is handed in, so a blocking failure refuses with its own reason. GitHub being unreachable never blocks.
	// A forced submit skips the repo checks, and does not stamp the funnel marker either: the checks did not pass, they were overridden.
	// Only a checked maker submission can waive the firmware box; a forced one has no check to waive.
	let firmwareWaived = false
	if (!options.force) {
		const repoChecks = await checkRepo(project.githubRepo, project.theme, {
			artifactLinks: project.artifactLinks,
			description: project.description,
			phase,
		})
		const blocking = repoChecks.checks.filter(check => check.blocking && check.status === "fail")
		// The Displays week asks for firmware because most display projects drive one from a microcontroller. A display driven some other way has no firmware to hand in, and the maker says so with the box; see firmwareWaiverCovers for what it may clear.
		firmwareWaived = firmwareWaiverCovers(project.theme, blocking, noMicrocontroller)
		if (blocking.length > 0 && !firmwareWaived) {
			const [first] = blocking
			throw new HttpError(
				"UNPROCESSABLE",
				first ? `${first.label}. ${first.detail ?? ""}`.trim() : "The repo is missing something this week needs",
				{ repoChecks },
			)
		}

		// The checks that gate a submission came back green, or their one waivable failure was waived by the maker. The stamp used to sit on the advisory preflight GET, which made it a GET that wrote – a cross-site top-level navigation carries the session cookie, so any site could stamp a participant's funnel marker by linking them at it. Here it sits behind the POST that hands a phase in, so the marker is written when the maker actually tries to submit, and the admin funnel's "repo checks passed" step means what its hint says: the checks that ran for a submission were satisfied.
		await markChecksPassed(userId)
	}

	// A cart past the tier's funding is not a refusal, it is a grant that covers part of it – which is something the maker has to agree to rather than something this route infers. Declining the grant is the other way out: the whole cart is theirs, so there is no shortfall to agree to. The numbers come from the database and never from the sheet: a list edited in another tab, or a tier request changed since the page was opened, decide what the maker is agreeing to.
	const funding = await partsFundingFor(project, phase)
	if (fundingAgreementMissing(funding, { fundingDeclined, partialFundingAccepted }))
		throw new HttpError(
			"UNPROCESSABLE",
			`Your parts list is ${formatUsd(funding.totalUsd)} and this tier funds ${formatUsd(funding.capUsd)}, so ${formatUsd(funding.shortfallUsd)} of it is yours to pay. Confirm you understand that before submitting, or decline parts funding.`,
			{ details: funding },
		)

	// Parts money is a design-week question, so declining it on any other phase is refused rather than recorded: a flag the reviewer cannot act on would only confuse the decision.
	if (fundingDeclined && phase !== Phase.DESIGN)
		throw new HttpError("VALIDATION_FAILED", "Parts funding is only decided on the design week")

	// Only a design submission carries parts money, and only one that is actually over records the agreement: the same arithmetic that let it through is what writes the row, so a stale tick on a cart that no longer needs it leaves nothing behind. Declining wins over agreeing: a maker who wants nothing funded has nothing to agree to.
	const agreedPartial = funding.needsAgreement && partialFundingAccepted && !fundingDeclined

	const settings = await getProgramSettings()
	const now = new Date()
	const submittedInWeek = weekNumberForDate(settings.eventStartDate, now, settings.programTimezone)
	const scheduledWeek = scheduledWeekFor(project.theme, phase)

	return db.transaction(async tx => {
		// The locks every writer that must stop at the freeze takes, in the order they take them: journal entries
		// take `journal:` then the credit lock, BOM writes the credit lock, a Hackatime link the link lock. Holding
		// all three here serializes the flip against a write that re-checked its phase as a draft just before it:
		// without them such a write inserts after the phase has flipped to `in_review`, past the freeze every
		// other path enforces, and can move the hours and parts the hand-in is judged on.
		await lockKey(tx, `journal:${userId}`)
		await lockUserCredit(tx, userId)
		await lockKey(tx, `hackatime-link:${userId}`)

		// The gate is re-read on the transaction client: `getProgramSettings` caches the settings row for this request, so the pre-check above cannot see a submissions toggle, and a week can start or close between it and this write. Either would otherwise file a submission into a closed week.
		const [accessSettings, accessUser, accessProject, accessWeekExt] = await Promise.all([
			tx.orm.public.ProgramSettings.whereUnique({ id: "singleton" }).first(),
			tx.orm.public.User.whereUnique({ id: userId }).select("submissionExtensionUntil").first(),
			tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
				.select("buildStatus", "designStatus", "submissionExtensionUntil")
				.first(),
			latestWeekExtension(tx, userId, project.theme),
		])
		// The design deadline is re-checked here for the same reason as the gate above: a hand-in landing at the buzzer is still a hand-in after it.
		if (phase === Phase.DESIGN) await assertDesignOpen(themeProjectId)
		// A forced submit answers for the timing gates – that is the whole of `force`, and re-checking them here is what used to make force-submit fail in exactly the cases it exists for. The week extension read above covers both of the project's weeks, the same as the pre-check.
		if (!options.force) {
			const stillOpen = accessOpenOnClient(
				accessSettings
					? {
							submissionsCloseAt: accessSettings.submissionsCloseAt
								? parseDbTimestamp(accessSettings.submissionsCloseAt)
								: null,
							submissionsOpen: accessSettings.submissionsOpen,
						}
					: null,
				accessUser?.submissionExtensionUntil,
				accessProject?.submissionExtensionUntil,
				accessWeekExt,
				new Date(),
			)
			if (!stillOpen && !(await ignoresSchedule(userId)))
				throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)
			await assertWeekStarted(scheduledWeekFor(project.theme, phase), userId)
		}

		// The budget is re-read on the transaction client for the same reason as the gate: a hand-in that landed between the pre-check and this write must be part of the count. The conditional claim below is what actually serialises two submits; this is the refusal that says why. A forced hand-in is exempt, as at the pre-check.
		if (!options.force && accessProject && statusFor(accessProject, phase) === PhaseStatus.update_requested) {
			const currentRows = await tx.orm.public.PhaseSubmission.where({ phase, themeProjectId })
				.select("createdAt", "id", "phase")
				.all()
			const current = submissionBudget(
				currentRows.map(row => ({ createdAt: parseDbTimestamp(row.createdAt), id: row.id, phase: row.phase })),
				phase,
			)
			if (current.resubmissions >= RESUBMISSION_LIMIT) throw new HttpError("SUBMISSION_LIMIT", SUBMISSION_LIMIT_MESSAGE)
		}

		// Claim the phase first, conditionally on it still being one that can be submitted. Two concurrent submits both read the same outside state, so without this both would create an open submission and both flip the status; the row lock makes the loser's update match nothing.
		const claimed = await tx.orm.public.ThemeProject.where({ deletedAt: null, id: themeProjectId, userId })
			.where(row =>
				phase === Phase.DESIGN
					? row.designStatus.in([PhaseStatus.draft, PhaseStatus.update_requested])
					: row.buildStatus.in([PhaseStatus.draft, PhaseStatus.update_requested]),
			)
			.updateAndCount(phaseStatusUpdate(phase, PhaseStatus.in_review))
		if (claimed !== 1) throw new HttpError("ALREADY_SUBMITTED", "This phase is already in review")

		return tx.orm.public.PhaseSubmission.create({
			attachmentKeys,
			changesSinceLast,
			demoVideoKey: phase === Phase.BUILD ? demoVideoKey : null,
			extraNotes: makerNotes.extraNotes ?? null,
			failureHowToFix: phase === Phase.BUILD ? (makerNotes.failureHowToFix ?? null) : null,
			failureWhatBroke: phase === Phase.BUILD ? (makerNotes.failureWhatBroke ?? null) : null,
			fundingCapUsd: agreedPartial ? funding.capUsd : null,
			fundingDeclined: phase === Phase.DESIGN && fundingDeclined,
			noMicrocontroller: firmwareWaived,
			notes,
			// Analytics only. Nothing gates on lateness – a late joiner has to be able to finish.
			onTime: submittedInWeek > 0 && submittedInWeek <= scheduledWeek,
			partialFundingAccepted: agreedPartial,
			phase,
			requestedBomUsd: agreedPartial ? funding.totalUsd : null,
			scheduledWeek,
			submittedInWeek,
			themeProjectId,
		})
	})
}

export async function unsubmitPhase(userId: string, themeProjectId: string, phase: Phase): Promise<void> {
	const owned = await db.orm.public.ThemeProject.where({ deletedAt: null, id: themeProjectId, userId })
		.select("id")
		.first()
	if (!owned) throw new HttpError("NOT_FOUND", "Project not found")
	await withdrawFromReview(themeProjectId, phase)
}

/**
 * Take a phase back out of review, for the maker's unsubmit and for an admin's withdrawal alike.
 *
 * The open hand-in is deleted and the phase returns to draft, or to needs changes when its last decision was a return. The same checks run whoever asks: a live reviewer claim refuses, and a design cannot leave while its build is in review. Returns the owner, so the caller can follow the withdrawal up for them.
 */
export async function withdrawFromReview(themeProjectId: string, phase: Phase): Promise<{ userId: string }> {
	const project = await db.orm.public.ThemeProject.where({ deletedAt: null, id: themeProjectId })
		.select("buildStatus", "designStatus", "userId")
		.first()
	if (!project) throw new HttpError("NOT_FOUND", "Project not found")

	if (statusFor(project, phase) !== PhaseStatus.in_review)
		throw new HttpError("NOT_SUBMITTED", "This phase is not awaiting review")

	await db.transaction(async tx => {
		// Serialize against the review path. finalizeReview takes this same per-user credit lock before it re-reads the submission, so holding it here means a decision cannot land between our read and our delete.
		await lockUserCredit(tx, project.userId)

		// Everything below is re-read under the lock; the checks above are the fast fail for the ordinary case.
		const current = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("buildStatus", "designStatus")
			.firstOrThrow()
		if (statusFor(current, phase) !== PhaseStatus.in_review)
			throw new HttpError("NOT_SUBMITTED", "This phase is not awaiting review")

		// The design-first rule in canSubmitPhase reads the design's status, so a build that has been handed in (or returned) must not lose the design it was handed in after. Withdraw the build first.
		if (phase === Phase.DESIGN && current.buildStatus !== PhaseStatus.draft)
			throw new HttpError("PHASE_LOCKED", "Withdraw the build before withdrawing the design")

		const open = await tx.orm.public.PhaseSubmission.where({ phase, resolvedAt: null, themeProjectId })
			.orderBy(submission => submission.createdAt.desc())
			.include("claim")
			.first()
		if (!open) throw new HttpError("NOT_SUBMITTED", "No open submission found")

		// Withdrawing work a reviewer is actively reading wastes their time and races the decision they are about to write.
		if (open.claim && parseDbTimestamp(open.claim.expiresAt) > new Date())
			throw new HttpError("CLAIMED_BY_OTHER", "A reviewer is looking at this right now")

		// The decision this phase carries, read before the open submission is withdrawn: a phase that was returned for changes goes back to `update_requested` rather than `draft`, so the reviewer's note stays an action item instead of reading as "not started".
		const lastDecision = await tx.orm.public.PhaseSubmission.where({ phase, themeProjectId })
			.where(submission => and(submission.resolvedAt.isNotNull(), submission.resolvedResult.isNotNull()))
			.orderBy([submission => submission.resolvedAt.desc(), submission => submission.createdAt.desc()])
			.select("resolvedResult")
			.first()
		const restored =
			lastDecision?.resolvedResult === ReviewResult.RETURNED ? PhaseStatus.update_requested : PhaseStatus.draft

		// Conditional on still being unresolved: a decision that committed before the lock was ours has made this row its record, and withdrawing it would cascade the review away and put a decided phase back to draft.
		const withdrawn = await tx.orm.public.PhaseSubmission.where({ id: open.id })
			.where(submission => submission.resolvedAt.isNull())
			.deleteAndCount()
		if (withdrawn !== 1) throw new HttpError("ALREADY_RESOLVED", "This submission has already been decided")

		const flipped = await tx.orm.public.ThemeProject.where({ id: themeProjectId })
			.where(row =>
				phase === Phase.DESIGN ? row.designStatus.eq(PhaseStatus.in_review) : row.buildStatus.eq(PhaseStatus.in_review),
			)
			.updateAndCount(phaseStatusUpdate(phase, restored))
		if (flipped !== 1) throw new HttpError("CONFLICT", "This project moved while it was being withdrawn")
	})
	return { userId: project.userId }
}

/** Stamp a session with the day and program week it belongs to. */
export async function stampSessionTiming(date: Date): Promise<{ effectiveDate: string; weekNumber: number }> {
	const settings = await getProgramSettings()
	return {
		effectiveDate: effectiveDateFor(date, settings.programTimezone),
		weekNumber: weekNumberForDate(settings.eventStartDate, date, settings.programTimezone),
	}
}
