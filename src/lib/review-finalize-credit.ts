import "server-only"
import { and, or } from "@prisma/orm-postgres/orm-client"
import { THEME_COMPLETION_BONUS, themeLabel } from "@/lib/config/program"
import { getTierOrThrow } from "@/lib/config/tiers"
import { reconcileGrant } from "@/lib/currency"
import { CoinBucket, HcbGrantCardStatus, LedgerKind, Phase, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { formatUsd } from "@/lib/money"
import type { DbOrTx } from "@/lib/prisma8"

import type { DecidedValues, DecisionProject, FinalizeInput } from "@/lib/review-finalize-types"

/**
 * A design un-approved with its grant kept still has that grant out, and no send path will pay it again. Re-approving it at other terms would leave the maker holding the old grant against a new tier: more than the tier pays, or less with nothing to top it up. So the re-approval is held to the tier and figure the grant was given at, which the un-approval left on the project, and changing them means cancelling the grant first. The cancelled card's spend is then netted off the new one.
 *
 * A design whose review was voided (scripts/void-reviewer) is the exception: its new reviewer judges it afresh, so any tier is allowed, and the maker keeps the grant whatever it is. What is returned is the hours that kept grant already bought, so the caller can make sure those hours never also pay coins. Zero everywhere else.
 */
export async function assertKeptGrantTerms(
	tx: DbOrTx,
	themeProjectId: string,
	terms: { grantUsd: number | null; tier: number | null },
): Promise<number> {
	const liveCard = await tx.orm.public.HcbGrantCard.where({ phase: Phase.DESIGN, themeProjectId })
		.where(card => card.status.in([HcbGrantCardStatus.ISSUED, HcbGrantCardStatus.AMBIGUOUS]))
		.select("id")
		.first()
	const paidTopUp = liveCard
		? null
		: await tx.orm.public.HcbGrantTopUp.where({ phase: Phase.DESIGN, themeProjectId })
				.where(topUp => or(topUp.sentAt.isNotNull(), topUp.transactionId.isNotNull()))
				.select("id")
				.first()
	const voided = await tx.orm.public.SubmissionReview.where(review => review.voidedAt.isNotNull())
		.where(review =>
			review.submission.some(submission =>
				and(submission.phase.eq(Phase.DESIGN), submission.themeProjectId.eq(themeProjectId)),
			),
		)
		.select("id")
		.first()
	if (voided) {
		// A card the maker handed back was still paid to them once, so it is a kept grant too.
		const returnedCard =
			liveCard || paidTopUp
				? null
				: await tx.orm.public.HcbGrantCard.where({
						phase: Phase.DESIGN,
						status: HcbGrantCardStatus.RETURNED,
						themeProjectId,
					})
						.select("id")
						.first()
		if (!liveCard && !paidTopUp && !returnedCard) return 0
		const kept = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).select("grantUsd", "tier").first()
		if (!kept?.tier || (kept.grantUsd ?? 0) <= 0) return 0
		return getTierOrThrow(kept.tier).fundingHours
	}
	if (!liveCard && !paidTopUp) return 0
	const kept = await tx.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).select("grantUsd", "tier").first()
	// No terms on file means nothing was kept: an older un-approval cleared them, and there is nothing to hold the decision to.
	if (!kept || kept.tier === null) return 0
	if (kept.tier === terms.tier && (kept.grantUsd ?? 0) === (terms.grantUsd ?? 0)) return 0
	throw new HttpError(
		"CONFLICT",
		`This design kept its Tier ${kept.tier} grant (${formatUsd(kept.grantUsd ?? 0)}) when it was un-approved, so it can only be approved again at that tier and grant. To change either, an admin has to cancel the grant on the Grant cards page first`,
	)
}

/**
 * The design's two credit kinds, each reconciled to the target the decision sets.
 */
export async function reconcileDesignCredit(
	tx: DbOrTx,
	input: FinalizeInput,
	project: DecisionProject,
	approving: boolean,
	decided: DecidedValues,
): Promise<void> {
	const { approvedHours, coins, fundedHours, tier, tierDef } = decided
	// The legacy locked half and the spendable half are separate kinds, so an un-approval can zero each one independently and neither has to work out which share of a combined number was its own. New approvals always target zero for the locked half – every coin is spendable now – which also migrates an old approval to the single pot the next time it is re-decided, with no change to its total.
	await reconcileGrant(tx, {
		bucket: CoinBucket.BANKED,
		createdById: input.reviewerId,
		kind: LedgerKind.DESIGN_BANKED_HOURS,
		note:
			approving && tierDef
				? fundedHours === 0
					? `${approvedHours}h approved with no parts grant: every hour pays, ${coins?.spendable ?? 0} coins spendable`
					: `${approvedHours}h approved: ${fundedHours}h funded at $${tierDef.grantUsd}, ${coins?.spendable ?? 0} coins spendable`
				: "Design approval withdrawn",
		target: approving ? (coins?.banked ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
	await reconcileGrant(tx, {
		createdById: input.reviewerId,
		kind: LedgerKind.DESIGN_EXCESS_HOURS,
		note:
			approving && tierDef
				? fundedHours === 0
					? "Every approved hour, spendable on anything (no parts grant)"
					: `Hours beyond Tier ${tier}'s ${fundedHours}h funded, spendable on anything`
				: "Design approval withdrawn",
		target: approving ? (coins?.spendable ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
}

/**
 * The build's three credit kinds, each reconciled to the target the decision sets.
 */
export async function reconcileBuildCredit(
	tx: DbOrTx,
	input: FinalizeInput,
	project: DecisionProject,
	approving: boolean,
	decided: DecidedValues,
): Promise<void> {
	const { approvedHours, coins } = decided
	// Two kinds for the same reason as a design approval: reconcileGrant sums by kind, so folding the legacy locked half into the spendable kind would reconcile each against the other's running total. New approvals target zero for the locked half.
	await reconcileGrant(tx, {
		bucket: CoinBucket.BANKED,
		createdById: input.reviewerId,
		kind: LedgerKind.BUILD_BANKED_HOURS,
		note: approving ? `${approvedHours}h of build work, all spendable` : "Build approval withdrawn",
		target: approving ? (coins?.banked ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
	await reconcileGrant(tx, {
		createdById: input.reviewerId,
		kind: LedgerKind.BUILD_HOURS,
		note: approving ? `${approvedHours}h of build work, spendable on anything` : "Build approval withdrawn",
		target: approving ? (coins?.spendable ?? 0) : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
	await reconcileGrant(tx, {
		createdById: input.reviewerId,
		kind: LedgerKind.THEME_COMPLETION_BONUS,
		// The maker reads this note in their coin history, so it names the week the way they see it.
		note: `${themeLabel(project.theme)} shipped`,
		// Season themes only: warm-up projects are pre-season practice, not a shipped theme, and paying the completion bonus on them mints 25 coins per warm-up hand-in.
		target: approving && project.theme !== Theme.WARMUP ? THEME_COMPLETION_BONUS : 0,
		themeProjectId: project.id,
		userId: project.userId,
	})
}
