import { and, or } from "@prisma/orm-postgres/orm-client"
import { mirrorReviewDecision } from "../src/lib/airtable/review-decision"
import { reviewStatusFor } from "../src/lib/airtable/sync-labels"
import { AuditAction, logAudit } from "../src/lib/audit"
import { HcbGrantCardStatus, Phase, PhaseStatus, ReviewPass, ReviewResult, Role } from "../src/lib/enums"
import { phaseStatusUpdate, statusFor } from "../src/lib/phase"
import db, { type DbOrTx } from "../src/lib/prisma8"
import { unapproveInTransaction } from "../src/lib/review-reversal"
import { formatDbTimestamp } from "../src/lib/time"

/**
 * Throw out a reviewer's approvals and put each project back in the regular queue as if it had never been reviewed.
 *
 * For every approval by `--reviewer` that still stands on the project's latest hand-in and has not been sent on at T2:
 *
 * - An applied approval is un-approved (`unapproveInTransaction`): its coins are taken back, and a grant that has already gone out (a live or returned card, a sent top-up, a CSV row) is kept along with the tier and figure it was given at. The phase then goes back to `in_review` on the original hand-in, so the queue shows the wait from when it was first submitted.
 * - An approval still held for T2 just loses its decision: the hand-in is unresolved again and the phase was never moved.
 *
 * Either way the reviewer's reviews on that phase are invalidated and marked voided, which hides them from reviewers (admins still see them), and the Airtable row goes back to Pending Review, which Loops sends nothing for. Makers are not messaged here.
 *
 * Skipped and reported: approvals already sent at T2 (checked again inside each transaction), a design with a build in review or approved on top of it, deleted projects, and every return or superseded review, which is left exactly as it is.
 *
 * With `--commit` the reviewer's REVIEWER role and review claims are removed first, so they cannot pick the projects up again. Without it every transaction runs and is rolled back, so the dry run proves each step would succeed.
 *
 * `bun --conditions=react-server scripts/void-reviewer.ts --reviewer <email|id> --admin <email> [--commit]`. Run it in production, where DATABASE_URL and the Airtable secrets point at the live data.
 */

const commit = process.argv.includes("--commit")
const argOf = (name: string): string | undefined => {
	const at = process.argv.indexOf(name)
	return at === -1 ? undefined : process.argv[at + 1]
}
const REASON = "Your earlier review was set aside, so this is back in the queue for a fresh review"

class RollbackError extends Error {
	override name = "RollbackError"
}

interface Candidate {
	makerId: string
	phase: Phase
	reviewId: string
	submissionId: string
	themeProjectId: string
	title: string
}

type Outcome =
	| { kind: "requeue"; grant: "keep" | null; unrecovered: number; coins: number }
	| { kind: "held" }
	| { kind: "skip"; why: string }

async function findUser(key: string) {
	const user = await db.orm.public.User.where(row => or(row.email.eq(key), row.id.eq(key)))
		.select("email", "id", "name")
		.first()
	if (!user) throw new Error(`no user ${key}`)
	return user
}

/** The reviewer's approvals that may still stand, newest state read again inside each transaction. */
async function candidates(reviewerId: string): Promise<Candidate[]> {
	const reviews = await db.orm.public.SubmissionReview.where({
		invalidated: false,
		pass: ReviewPass.FINAL,
		result: ReviewResult.APPROVED,
		reviewerId,
	})
		.select("id", "submissionId")
		.include("submission", submission =>
			submission
				.select("phase", "themeProjectId")
				.include("themeProject", project => project.select("title", "userId")),
		)
		.all()
	return reviews.flatMap(review => {
		const project = review.submission?.themeProject
		if (!review.submission || !project) return []
		return [
			{
				makerId: project.userId,
				phase: review.submission.phase,
				reviewId: review.id,
				submissionId: review.submissionId,
				themeProjectId: review.submission.themeProjectId,
				title: project.title ?? "(untitled)",
			},
		]
	})
}

/** True when the design's grant has gone out in a form `unapproveInTransaction` will only reverse with a grant option. */
async function grantWentOut(tx: DbOrTx, themeProjectId: string): Promise<boolean> {
	const card = await tx.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId })
		.where(row => row.supersededAt.isNull())
		.where(row => row.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS, HcbGrantCardStatus.RETURNED]))
		.select("id")
		.first()
	if (card) return true
	const topUp = await tx.orm.public.HcbGrantTopUp.where({ phase: Phase.DESIGN, themeProjectId })
		.where(row => or(row.sentAt.isNotNull(), row.transactionId.isNotNull()))
		.select("id")
		.first()
	if (topUp) return true
	const exported = await tx.orm.public.HcbCardGrantExportRow.where({ themeProjectId })
		.where(row => row.supersededAt.isNull())
		.select("id")
		.first()
	return Boolean(exported)
}

async function voidOne(item: Candidate, reviewerId: string, adminId: string): Promise<Outcome> {
	try {
		return await db.transaction(async tx => {
			const review = await tx.orm.public.SubmissionReview.whereUnique({ id: item.reviewId })
				.select("invalidated", "unifiedApprovedAt")
				.first()
			if (!review || review.invalidated) return { kind: "skip", why: "no longer standing" } as const
			if (review.unifiedApprovedAt) return { kind: "skip", why: "sent at T2" } as const

			const project = await tx.orm.public.ThemeProject.whereUnique({ id: item.themeProjectId })
				.select("buildCoins", "buildStatus", "deletedAt", "designBankedCoins", "designSpendableCoins", "designStatus")
				.first()
			if (!project || project.deletedAt) return { kind: "skip", why: "project deleted" } as const

			const latest = await tx.orm.public.PhaseSubmission.where({
				phase: item.phase,
				themeProjectId: item.themeProjectId,
			})
				.orderBy(row => row.createdAt.desc())
				.select("id")
				.first()
			if (latest?.id !== item.submissionId) return { kind: "skip", why: "handed in again since" } as const
			const newer = await tx.orm.public.SubmissionReview.where({ invalidated: false, submissionId: item.submissionId })
				.orderBy(row => row.createdAt.desc())
				.select("id")
				.first()
			if (newer?.id !== item.reviewId) return { kind: "skip", why: "someone decided after" } as const

			const status = statusFor(project, item.phase)
			const now = formatDbTimestamp(new Date())
			const voidMine = () =>
				tx.orm.public.SubmissionReview.where({ reviewerId })
					.where(row => row.voidedAt.isNull())
					.where(row =>
						row.submission.some(submission =>
							and(submission.phase.eq(item.phase), submission.themeProjectId.eq(item.themeProjectId)),
						),
					)
					.updateAll({
						invalidated: true,
						invalidatedAt: now,
						voidedAt: now,
						voidedById: adminId,
						voidReason: REASON,
					})

			let outcome: Outcome
			if (status === PhaseStatus.in_review) {
				// Held for T2: nothing was applied or paid, so only the decision goes.
				await voidMine()
				outcome = { kind: "held" }
			} else if (status === PhaseStatus.approved) {
				if (
					item.phase === Phase.DESIGN
					&& (project.buildStatus === PhaseStatus.approved || project.buildStatus === PhaseStatus.in_review)
				)
					return { kind: "skip", why: `build is ${project.buildStatus}` } as const
				const grant = item.phase === Phase.DESIGN && (await grantWentOut(tx, item.themeProjectId)) ? "keep" : null
				const coins =
					item.phase === Phase.DESIGN
						? (project.designSpendableCoins ?? 0) + (project.designBankedCoins ?? 0)
						: (project.buildCoins ?? 0)
				const unrecovered = await unapproveInTransaction(
					tx,
					item.themeProjectId,
					item.phase,
					adminId,
					REASON,
					grant ? { grant } : {},
				)
				const moved = await tx.orm.public.ThemeProject.where({ id: item.themeProjectId })
					.where(row =>
						item.phase === Phase.DESIGN
							? row.designStatus.eq(PhaseStatus.update_requested)
							: row.buildStatus.eq(PhaseStatus.update_requested),
					)
					.updateAndCount({
						...phaseStatusUpdate(item.phase, PhaseStatus.in_review),
						...(item.phase === Phase.DESIGN ? { designReviewComments: null } : { buildReviewComments: null }),
					})
				if (moved !== 1) throw new Error("the project moved while it was being requeued")
				await voidMine()
				outcome = { coins, grant, kind: "requeue", unrecovered }
			} else return { kind: "skip", why: `phase is ${status}` } as const

			await tx.orm.public.PhaseSubmission.where({ id: item.submissionId }).updateFirst({
				resolvedAt: null,
				resolvedResult: null,
			})
			if (!commit) throw new RollbackError(JSON.stringify(outcome))
			return outcome
		})
	} catch (err) {
		// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- our own JSON, serialised just above
		if (err instanceof RollbackError) return JSON.parse(err.message) as Outcome
		throw err
	}
}

async function main() {
	const reviewerKey = argOf("--reviewer")
	const adminKey = argOf("--admin")
	if (!reviewerKey || !adminKey) {
		console.error("usage: scripts/void-reviewer.ts --reviewer <email|id> --admin <email> [--commit]")
		process.exit(1)
	}
	const reviewer = await findUser(reviewerKey)
	const admin = await findUser(adminKey)
	console.log(
		`${commit ? "COMMIT" : "DRY RUN"}: voiding ${reviewer.name ?? reviewer.email}'s approvals as ${admin.email}`,
	)

	if (commit) {
		const roles = await db.orm.public.UserRole.where({ role: Role.REVIEWER, userId: reviewer.id }).deleteAndCount()
		const claims = await db.orm.public.ReviewClaim.where({ reviewerId: reviewer.id }).deleteAndCount()
		await logAudit({
			action: AuditAction.ADMIN_REVOKE_ROLE,
			actorEmail: admin.email,
			actorId: admin.id,
			metadata: { claimsReleased: claims, reason: "Reviews voided", role: Role.REVIEWER },
			targetId: reviewer.id,
			targetType: "User",
		})
		console.log(`removed REVIEWER role (${roles}) and ${claims} claims`)
	}

	const items = await candidates(reviewer.id)
	const tally = new Map<string, number>()
	let coinsTaken = 0
	let unrecovered = 0
	console.log(["action", "phase", "project", "grant", "coins", "unrecovered", "themeProjectId"].join("\t"))
	for (const item of items) {
		let outcome: Outcome
		try {
			outcome = await voidOne(item, reviewer.id, admin.id)
		} catch (err) {
			outcome = { kind: "skip", why: `ERROR ${err instanceof Error ? err.message : String(err)}` }
		}
		const label = outcome.kind === "skip" ? `skip: ${outcome.why}` : outcome.kind
		tally.set(label, (tally.get(label) ?? 0) + 1)
		if (outcome.kind === "requeue") {
			coinsTaken += outcome.coins - outcome.unrecovered
			unrecovered += outcome.unrecovered
		}
		console.log(
			[
				label,
				item.phase,
				item.title,
				outcome.kind === "requeue" ? (outcome.grant ?? "-") : "",
				outcome.kind === "requeue" ? outcome.coins : "",
				outcome.kind === "requeue" ? outcome.unrecovered : "",
				item.themeProjectId,
			].join("\t"),
		)
		if (outcome.kind === "skip" || !commit) continue

		// After the commit, like every other decision path: a failed mirror is audited by `mirrorReviewDecision`, not retried.
		await mirrorReviewDecision(
			item.themeProjectId,
			item.phase,
			reviewStatusFor(PhaseStatus.in_review),
			null,
			null,
			null,
			null,
		)
		await logAudit({
			action: outcome.kind === "requeue" ? AuditAction.ADMIN_UNAPPROVE_PHASE : AuditAction.ADMIN_REOPEN_PHASE,
			actorEmail: admin.email,
			actorId: admin.id,
			metadata: {
				...(outcome.kind === "requeue"
					? { before: { status: PhaseStatus.approved }, grant: outcome.grant, unrecoveredCoins: outcome.unrecovered }
					: {}),
				phase: item.phase,
				reason: REASON,
				voidedReviewerId: reviewer.id,
				voidedReviewId: item.reviewId,
			},
			targetId: item.themeProjectId,
			targetType: "ThemeProject",
		})
	}

	console.log("\nsummary")
	for (const [label, count] of [...tally].toSorted((a, b) => b[1] - a[1])) console.log(`  ${count}\t${label}`)
	console.log(`  coins taken back: ${coinsTaken}, could not be taken (already spent): ${unrecovered}`)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exit(1)
} finally {
	await db.close()
}
