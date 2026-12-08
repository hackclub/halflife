import { after } from "next/server"
import { getAirtableConfig } from "@/lib/airtable/client"
import { fail, ok, parseBody } from "@/lib/api"
import { ENTRY_TIER } from "@/lib/config/tiers"
import { displayName } from "@/lib/display-name"
import { Phase, ReviewResult } from "@/lib/enums"
import { type AuthedContext, withWritePermission } from "@/lib/guards"
import { hasPermission, Permission } from "@/lib/permissions"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { deferBuildApproval, isDesignNotApproved } from "@/lib/review-deferred"
import { type FinalizeInput, type FinalizeOutcome, finalizeReview } from "@/lib/review-finalize"
import { signedJustification } from "@/lib/review-platform/justification"
import { publishHeldApproval, publishReviewDecision } from "@/lib/review-publish"
import { takeBackDecision } from "@/lib/review-reversal"
import { sanitize, sanitizeOptional } from "@/lib/sanitize"
import { decisionSchema } from "@/lib/schemas/review"

interface Params {
	params: Promise<{ id: string }>
}

export const maxDuration = 60

export const POST = withWritePermission(
	Permission.REVIEW_SUBMISSIONS,
	async (req: Request, { params, gate }: Params & AuthedContext) => {
		const { id } = await params

		const parsed = await parseBody(req, decisionSchema)
		if (parsed.error) return parsed.error
		const body = parsed.data

		// The tier table is the reviewer's whole vocabulary for funding. Writing a freehand dollar amount straight onto a grant row is an admin action – otherwise REVIEWER quietly carries the authority MANAGE_CREDIT withholds.
		if (
			"grantUsdOverride" in body
			&& body.grantUsdOverride !== undefined
			&& !hasPermission(gate.roles, Permission.MANAGE_CREDIT)
		)
			return fail("FORBIDDEN", "Overriding the grant amount requires the MANAGE_CREDIT permission")

		// The same hole one step removed: the tier decides the grant via the tier table, so raising it above what the maker requested mints parts money without MANAGE_CREDIT either. A reviewer may still lower it (or keep it); only the raise needs the permission. Checked on design approvals, which is the only place the tier moves money.
		if (
			"tier" in body
			&& body.tier !== null
			&& body.tier !== undefined
			&& !hasPermission(gate.roles, Permission.MANAGE_CREDIT)
		) {
			const sub = await db.orm.public.PhaseSubmission.whereUnique({ id })
				.select("phase")
				.include("themeProject", project => project.select("requestedTier", "tier"))
				.first()
			// A missing request is not a missing ceiling: with nothing asked for, Tier 1 is the most a reviewer may grant on their own, the same rule finalizeReview applies under the lock.
			const cap =
				sub?.phase === Phase.DESIGN
					? (sub.themeProject?.requestedTier ?? sub.themeProject?.tier ?? ENTRY_TIER.id)
					: null
			if (cap !== null && body.tier > cap)
				return fail(
					"FORBIDDEN",
					"Raising the tier above what the maker requested requires the MANAGE_CREDIT permission",
				)
		}

		const message = sanitize(body.feedback ?? "")
		let feedback = message
		// Changing a decision is one step for the reviewer: the old one is taken back only here, on the way to the new one, so a ship never sits back in the queue with its coins gone and no word why. The maker is told what the new decision replaces, and the reviewer's message is the reason.
		if ("takeBack" in body && body.takeBack) {
			if (!message.trim()) return fail("VALIDATION_FAILED", "Tell the maker why you're changing your decision")
			const taken = await takeBackDecision(id, gate.user, hasPermission(gate.roles, Permission.OVERRIDE_DECISIONS))
			feedback = `${replacedNote(taken.phase, taken.takenBack, body.result)}\n\n${message}`
		}
		// The reviewer's internal note, which is the console's equivalent of Ari's "Justification notes".
		const reason = "reason" in body ? sanitizeOptional(body.reason) : null
		// Ari's `justification.deflation_reason`: why the hours came down, kept out of the internal note so the deflation column says only that. The review screen no longer sends one – its justification quotes each entry's own note – but a page opened before that change still may.
		const deflationReason = "deflationReason" in body ? sanitizeOptional(body.deflationReason) : null
		// A whole-project deflation: on an approval its time is the hours override, and on a return it is only kept, for the resubmission to start from.
		const projectHours = "projectHours" in body ? (body.projectHours ?? null) : null
		// The account the screen composed, signed here so an approval cannot go out without the sign-off. Plain text that is only ever shown as text (the base, and a textarea), so it is trimmed rather than run through `sanitize`, which would write `&amp;` into the record.
		const justification =
			"justification" in body && body.justification
				? signedJustification(body.justification, displayName(gate.user, "Reviewer"))
				: null

		const decision: FinalizeInput = {
			deflationReason,
			enforceClaimCeiling: !hasPermission(gate.roles, Permission.MANAGE_CREDIT),
			feedback,
			grantUsdOverride: "grantUsdOverride" in body ? (body.grantUsdOverride ?? null) : null,
			// An approval waits for T2 when there is a base the row can be sent on from. A deployment with no Airtable has no T2 to wait for, so it applies as before.
			holdForT2:
				body.result === ReviewResult.APPROVED
				&& (await getProgramSettings()).airtableSyncEnabled
				&& getAirtableConfig() !== null,
			hoursOverride: body.result === ReviewResult.APPROVED ? (projectHours ?? body.hoursOverride ?? null) : null,
			projectHours,
			reason,
			result: body.result,
			reviewerEmail: gate.user.email,
			reviewerId: gate.user.id,
			reviewerName: gate.user.name,
			submissionId: id,
			technicalFeatures: "technicalFeatures" in body ? sanitizeOptional(body.technicalFeatures) : null,
			tier: "tier" in body ? (body.tier ?? null) : null,
		}
		const published = { deflationReason, feedback, justification, reason, reviewerEmail: gate.user.email }

		let outcome: FinalizeOutcome
		try {
			outcome = await finalizeReview(decision)
		} catch (err) {
			// A build approval made before its design is approved is kept, and applied when the design is.
			if (!isDesignNotApproved(err)) throw err
			await deferBuildApproval(decision, published)
			return ok({ deferred: true })
		}

		// After the response: moving the row and telling the maker must not hold up the reviewer, and a Slack or Airtable outage must not fail a decision that has already committed. A held approval tells nobody yet: its row reads `T1 Approved`, and T2 sends the row and its notice when an admin applies it.
		after(async () => {
			if (outcome.held) await publishHeldApproval(outcome)
			else await publishReviewDecision(outcome, published)
		})

		return ok({ outcome })
	},
)

const EARLIER: { readonly [_ in ReviewResult]: string } = Object.freeze({
	[ReviewResult.APPROVED]: "approval",
	[ReviewResult.REJECTED]: "rejection",
	[ReviewResult.RETURNED]: "request for changes",
})

/** What the maker reads above the reviewer's message when a decision replaces an earlier one: which decision it replaces, and what happened to the coins that one paid. */
function replacedNote(phase: Phase, earlier: ReviewResult, now: ReviewResult): string {
	const what = phase === Phase.DESIGN ? "design" : "build"
	const credit = phase === Phase.DESIGN ? "coins and parts grant" : "coins"
	const head = `Your reviewer has changed their decision. This replaces the earlier ${EARLIER[earlier]} of your ${what}.`
	const money =
		earlier === ReviewResult.APPROVED
			? now === ReviewResult.APPROVED
				? ` The ${credit} from that approval have been worked out again from this one.`
				: ` The ${credit} from that approval have been taken back.`
			: ""
	return `${head}${money} Their reason is below.`
}
