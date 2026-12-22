import "../src/lib/auth"
import { Phase, PhaseStatus, ReviewResult, ShopDeliveryPreference, ShopItemCategory, Theme } from "../src/lib/enums"
import db from "../src/lib/prisma8"
import { runBackfill } from "./lib/airtable-backfill"
import { createChecker } from "./lib/verify"

/**
 * End-to-end check of the money path.
 *
 * The property that matters: approving a build, un-approving it, and approving it again must land on exactly the same balance as approving it once. That is what `reconcileGrant` buys, and it is the failure mode that costs real money if it regresses.
 *
 * Run with `bun scripts/verify-ledger.ts` against a scratch database.
 */
const checker = createChecker()
const { check } = checker

/**
 * Scratch fixture ids, deleted in the finally below even when a check throws. Named slots, not a pile: the delete order matters (SubmissionReview restricts deleting its reviewer, so the participant whose projects cascade to those reviews goes first).
 */
const scratch: { itemIds: string[]; participantId: string | null; reviewerId: string | null; saverId: string | null } =
	{
		itemIds: [],
		participantId: null,
		reviewerId: null,
		saverId: null,
	}
// ── Single-pot minting ─────────────────────────────────────────────────────
//
// Everything above spends the one spendable pot. What follows is the invariant the merge rests on: there is no locked half anymore, so every minted coin lands spendable and the pacing math is guidance only.
async function checkSinglePotMinting(): Promise<void> {
	const { buildCoinsFor, designCoinsFor } = await import("../src/lib/hours")
	const { PRINTERS, DESIGN_WEEKS, BUILD_WEEKS } = await import("../src/lib/config/printers")
	const { BUILD_HOURS } = await import("../src/lib/config/program")

	// Tier 1 funds 6h, so 11h earns on the 5 above it: 25 coins, all spendable.
	const design = designCoinsFor(1, 11)
	check("design mints nothing locked", design.banked, 0)
	check("design pays everything past funding as spendable", design.spendable, 25)

	// The tier only moves the funded block: Tier 3 funds 20h, so the equivalent week is 20 + 5.
	const tier3 = designCoinsFor(3, 25)
	check("tier does not change what earns", tier3.spendable, design.spendable)

	// Declining the grant removes the funded block rather than the hours in it: no parts money means no hours are spoken for, so all 11 pay at the same rate as the five above Tier 1's line.
	const declined = designCoinsFor(1, 11, { fundedHours: 0 })
	check("a declined grant mints nothing locked", declined.banked, 0)
	check("a declined grant pays the funded hours too", declined.spendable, 55)

	// The whole point of the catalogue: a season worked at a goal's own pace has to actually buy that goal. Five design weeks at its banking rate, plus five build weeks of BUILD_HOURS, must clear the price.
	//
	// This is the check that would have caught the economy this replaced, where the documented minimum path minted 175 coins and the cheapest machine that exists cost 219.
	for (const goal of PRINTERS) {
		const earned =
			DESIGN_WEEKS * designCoinsFor(1, 6 + goal.paceHours).total + BUILD_WEEKS * buildCoinsFor(BUILD_HOURS).total
		check(`a season at pace buys the ${goal.name}`, earned >= goal.coins, true)
	}
}

async function main() {
	try {
		const { finalizeReview } = await import("../src/lib/review-finalize")
		const { unapprovePhase } = await import("../src/lib/review-reversal")
		const { getBalances } = await import("../src/lib/currency")
		const { getPrinterQualification } = await import("../src/lib/printer")
		const { buildCoinsFor, designCoinsFor } = await import("../src/lib/hours")
		const { THEME_COMPLETION_BONUS } = await import("../src/lib/config/program")

		const stamp = Date.now()
		const participant = await db.orm.public.User.create({
			email: `ledger-check-${stamp}@example.test`,
			name: "Ledger Check",
			verificationStatus: "verified",
		})
		scratch.participantId = participant.id
		const reviewer = await db.orm.public.User.create({
			email: `reviewer-${stamp}@example.test`,
			name: "Reviewer",
		})
		scratch.reviewerId = reviewer.id

		const project = await db.orm.public.ThemeProject.create({
			buildStatus: PhaseStatus.in_review,
			description: "A board for checking the ledger.",
			designStatus: PhaseStatus.approved,
			grantUsd: 30,
			theme: Theme.PCB,
			tier: 1,
			title: "Ledger check board",
			userId: participant.id,
		})

		// 18 hours of journal work. A build has no funding floor, so all of it pays, spendable on anything.
		await db.orm.public.WorkSession.create({
			effectiveDate: "2026-10-01",
			hoursClaimed: 18,
			phase: Phase.BUILD,
			themeProjectId: project.id,
			title: "Assembly",
		})

		// This exercise approves an 18h BUILD. Every hour earns, 5 coins each, spendable on anything.
		const buildSplit = buildCoinsFor(18)
		const expectedTotal = buildSplit.spendable + THEME_COMPLETION_BONUS

		const approve = async (): Promise<Awaited<ReturnType<typeof finalizeReview>>> => {
			const submission = await db.orm.public.PhaseSubmission.create({
				phase: Phase.BUILD,
				themeProjectId: project.id,
			})
			await db.orm.public.ThemeProject.where({ id: project.id }).updateFirst({
				buildStatus: PhaseStatus.in_review,
			})
			return finalizeReview({
				feedback: "Looks good.",
				reason: "18h of assembly work, evidenced.",
				result: ReviewResult.APPROVED,
				reviewerEmail: reviewer.email,
				reviewerId: reviewer.id,
				reviewerName: reviewer.name,
				submissionId: submission.id,
			})
		}

		const spendable = async () => (await db.transaction(tx => getBalances(tx, participant.id))).spendable
		const banked = async () => (await db.transaction(tx => getBalances(tx, participant.id))).banked

		check("starting balance", await spendable(), 0)

		const first = await approve()
		check("approved hours frozen", first.approvedHours, 18)
		check("build coins minted", first.coins?.spendable, buildSplit.spendable)
		check("a build banks nothing – every coin is spendable", first.coins?.banked, 0)
		check("balance after first approval", await spendable(), expectedTotal)
		check("no locked fund holds anything", await banked(), 0)

		await unapprovePhase(project.id, Phase.BUILD, reviewer.id, reviewer.email, "checking reversal")
		check("balance after un-approval returns to zero", await spendable(), 0)

		await approve()
		check("balance after re-approval does not double", await spendable(), expectedTotal)

		const { count: entries } = await db.orm.public.LedgerEntry.where({ userId: participant.id }).aggregate(a => ({
			count: a.count(),
		}))
		// A build approval writes two lines – the spendable mint and the completion bonus. The legacy locked half reconciles to a zero target against a zero sum, which writes nothing. This exercise approves, un-approves and re-approves. Six rows for three states: history is appended, never edited, and the running total still converges to the same place it started.
		const LINES_PER_BUILD_APPROVAL = 2
		check("ledger rows appended, never edited", entries, LINES_PER_BUILD_APPROVAL * 3)

		// Approving the remaining four themes should mint the printer award.
		const others = [Theme.CAD, Theme.SYNTH, Theme.DISPLAYS, Theme.BREADBOARD_COMPUTER]
		for (const theme of others)
			await db.orm.public.ThemeProject.create({
				buildStatus: PhaseStatus.approved,
				designStatus: PhaseStatus.approved,
				grantUsd: 30,
				theme,
				tier: 1,
				title: `${theme} check`,
				userId: participant.id,
			})

		const qualification = await getPrinterQualification(participant.id)
		check("printer qualification", qualification.qualified, true)
		check("themes shipped", qualification.shippedCount, 5)

		// Nobody reviews their own work. Every account owns five themed projects, so without this a REVIEWER could approve their own design, set their own tier and mint their own credit.
		const selfSubmission = await db.orm.public.PhaseSubmission.create({
			phase: Phase.DESIGN,
			themeProjectId: project.id,
		})
		let selfReviewRejected = false
		try {
			await finalizeReview({
				feedback: "Approving my own work.",
				result: ReviewResult.APPROVED,
				reviewerEmail: participant.email,
				reviewerId: participant.id,
				reviewerName: participant.name,
				submissionId: selfSubmission.id,
				tier: 3,
			})
		} catch {
			selfReviewRejected = true
		}
		check("self-review is refused", selfReviewRejected, true)

		// The balance must be untouched by the attempt.
		check("self-review minted nothing", await spendable(), expectedTotal)

		// Concurrent purchases must not double-spend. The balance is a SUM over an append-only table, so without a per-user lock ten parallel requests all read the same balance and all succeed.
		const { purchase } = await import("../src/lib/shop")
		await db.orm.public.ProgramSettings.where({ id: "singleton" }).updateFirst({
			shopClosesAt: null,
			shopOpen: true,
		})
		const item = await db.orm.public.ShopItem.create({
			description: "Costs exactly the participant's whole balance.",
			id: `ledger-check-item-${stamp}`,
			maxPerUser: 0,
			name: "Ledger check widget",
			priceCredits: expectedTotal,
			requiresPrinterQualified: false,
		})

		scratch.itemIds.push(item.id)

		const attempts = await Promise.allSettled(
			Array.from({ length: 8 }, () => purchase(participant.id, item.id, 1, ShopDeliveryPreference.SHIP)),
		)
		const succeeded = attempts.filter(a => a.status === "fulfilled").length
		check("only one of eight concurrent purchases succeeds", succeeded, 1)

		check("balance never goes negative", await spendable(), 0)

		await checkSinglePotMinting()

		const saver = await db.orm.public.User.create({
			email: `saver-${stamp}@example.test`,
			name: "Printer Fund Saver",
			verificationStatus: "verified",
		})
		scratch.saverId = saver.id
		const saverSpendable = async () => (await db.transaction(tx => getBalances(tx, saver.id))).spendable
		const saverBanked = async () => (await db.transaction(tx => getBalances(tx, saver.id))).banked

		const designProject = await db.orm.public.ThemeProject.create({
			description: "A bracket for checking the printer fund.",
			designStatus: PhaseStatus.in_review,
			theme: Theme.CAD,
			title: "Ledger check bracket",
			userId: saver.id,
		})
		await db.orm.public.WorkSession.create({
			effectiveDate: "2026-09-10",
			hoursClaimed: 11,
			phase: Phase.DESIGN,
			themeProjectId: designProject.id,
			title: "Modelling",
		})
		const designSubmission = await db.orm.public.PhaseSubmission.create({
			phase: Phase.DESIGN,
			themeProjectId: designProject.id,
		})
		const designOutcome = await finalizeReview({
			feedback: "Approved at Tier 1.",
			reason: "11h of modelling.",
			result: ReviewResult.APPROVED,
			reviewerEmail: reviewer.email,
			reviewerId: reviewer.id,
			reviewerName: reviewer.name,
			submissionId: designSubmission.id,
			tier: 1,
		})
		// Derived rather than typed out: these numbers move whenever the default goal is re-priced, and a hardcoded copy would only ever be discovered wrong by failing here long after the change that broke it.
		const expectedDesign = designCoinsFor(1, 11)
		check("design approval locks nothing", designOutcome.coins?.banked, 0)
		check("every earned coin lands spendable", await saverSpendable(), expectedDesign.spendable)
		check("the legacy locked pot stays empty", await saverBanked(), 0)

		// An upgrade costs part of the design mint. It must succeed: every coin is spendable on anything now, goal or no goal.
		const upgrade = await db.orm.public.ShopItem.create({
			category: ShopItemCategory.PRINTER_UPGRADE,
			description: "Priced at part of the design mint.",
			id: `ledger-check-upgrade-${stamp}`,
			maxPerUser: 0,
			name: "Ledger check upgrade",
			priceCredits: 10,
			requiresPrinterQualified: false,
		})
		scratch.itemIds.push(upgrade.id)
		await purchase(saver.id, upgrade.id, 1, ShopDeliveryPreference.SHIP)
		check("spendable coins buy an upgrade", await saverSpendable(), expectedDesign.spendable - 10)
		check("the purchase moved nothing locked", await saverBanked(), 0)

		// A second upgrade-category item priced at everything left must succeed too, and empty the pot. Printers themselves are no longer shop-buyable – the shop hides the PRINTER category and purchase() refuses it, since machines leave through the goal flow – so the pot-emptying purchase is exercised with the same buyable category as the upgrade above.
		const printerItem = await db.orm.public.ShopItem.create({
			category: ShopItemCategory.PRINTER_UPGRADE,
			description: "Priced at the rest of the design mint.",
			id: `ledger-check-printer-${stamp}`,
			maxPerUser: 0,
			name: "Ledger check printer",
			priceCredits: expectedDesign.spendable - 10,
			requiresPrinterQualified: false,
		})
		scratch.itemIds.push(printerItem.id)
		await purchase(saver.id, printerItem.id, 1, ShopDeliveryPreference.SHIP)
		check("a printer purchase empties the balance", await saverSpendable(), 0)
		check("and leaves nothing locked either", await saverBanked(), 0)

		// ── A declined grant ──────────────────────────────────────────────────────
		//
		// The route, not only the arithmetic: declining the parts money must still pay for the hours that money would have bought. 11h at Tier 1 is 55 coins when declined – every hour – against 25 when funded, where only the five above the six funded hours earn.
		const declinedProject = await db.orm.public.ThemeProject.create({
			description: "A bracket handed in with no parts funding.",
			designStatus: PhaseStatus.in_review,
			theme: Theme.SYNTH,
			title: "Ledger check declined bracket",
			userId: saver.id,
		})
		await db.orm.public.WorkSession.create({
			effectiveDate: "2026-09-17",
			hoursClaimed: 11,
			phase: Phase.DESIGN,
			themeProjectId: declinedProject.id,
			title: "Modelling",
		})
		const declinedSubmission = await db.orm.public.PhaseSubmission.create({
			fundingDeclined: true,
			phase: Phase.DESIGN,
			themeProjectId: declinedProject.id,
		})
		const declinedOutcome = await finalizeReview({
			feedback: "Approved with funding declined.",
			reason: "11h of modelling, no parts money asked for.",
			result: ReviewResult.APPROVED,
			reviewerEmail: reviewer.email,
			reviewerId: reviewer.id,
			reviewerName: reviewer.name,
			submissionId: declinedSubmission.id,
			tier: 1,
		})
		check("a declined grant pays no dollars", declinedOutcome.grantUsd, 0)
		check("a declined grant pays every approved hour", declinedOutcome.coins?.spendable, 55)
		check("a declined grant lands spendable", await saverSpendable(), 55)
		const declinedReview = await db.orm.public.SubmissionReview.where({ submissionId: declinedSubmission.id })
			.select("frozenFundingHours")
			.first()
		check("a declined grant freezes an empty funded block", declinedReview?.frozenFundingHours, 0)

		console.log(
			checker.failureCount() === 0 ? "\nAll ledger checks passed." : `\n${checker.failureCount()} check(s) failed.`,
		)
		process.exitCode = checker.failureCount() === 0 ? 0 : 1
	} finally {
		// Clean up so the script is re-runnable, in the order the foreign keys require: SubmissionReview restricts deleting its reviewer, so the participant (whose projects cascade down to those reviews) goes first, then the saver, then the reviewer. The items can only go once the orders referencing them are gone with the users.
		if (scratch.participantId !== null)
			await db.orm.public.User.where({ id: scratch.participantId })
				.deleteFirst()
				.catch(() => undefined)
		if (scratch.saverId !== null)
			await db.orm.public.User.where({ id: scratch.saverId })
				.deleteFirst()
				.catch(() => undefined)
		if (scratch.reviewerId !== null)
			await db.orm.public.User.where({ id: scratch.reviewerId })
				.deleteFirst()
				.catch(() => undefined)
		for (const id of scratch.itemIds)
			await db.orm.public.ShopItem.where({ id })
				.deleteFirst()
				.catch(() => undefined)
		if (scratch.saverId !== null)
			await db.orm.public.ProgramSettings.where({ id: "singleton" })
				.updateFirst({ shopOpen: false })
				.catch(() => undefined)
	}
}

await runBackfill(main)
