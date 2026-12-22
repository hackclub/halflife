import { HcbGrantCardStatus } from "../src/lib/enums"
import { messageOf } from "../src/lib/errors"
import { grantCardPurpose } from "../src/lib/grant-card-policy"
import {
	legacyGrantCardPurposes,
	type PurposeRefreshPlan,
	planPurposeRefresh,
} from "../src/lib/grant-card-purpose-refresh"
import { isHcbConfigured, listOrganizationCardGrants, updateCardGrantPurpose } from "../src/lib/hcb"
import { configuredOrigin } from "../src/lib/origin"
import db from "../src/lib/prisma8"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Brings the purpose on live project card grants up to the current wording, where nobody has edited it.
 *
 * A card whose purpose HCB still shows as one Half Life wrote for it (the row's recorded purpose, or, on a row from before that was recorded, one of the project's known old wordings) is rewritten to `grantCardPurpose(title)`, and its row is updated so a lost-response reconcile still matches it. A purpose HCB shows as anything else is an edit, so it is left alone and listed. Instructions are not touched: HCB does not show them back, so an edit to them could not be told from a default.
 *
 *   bun --conditions=react-server scripts/refresh-grant-card-purposes.ts
 *       Dry run. Prints what would change and writes nothing and changes nothing on HCB.
 *
 *   bun --conditions=react-server scripts/refresh-grant-card-purposes.ts --apply
 *       Rewrites the purposes the rule allows, then records each one on its row. `--limit N` does at most N, so the first real write can be checked on HCB.
 *
 * Columns, tab-separated: card id, grant id, decision, reason, purpose on HCB, purpose to write. The summary goes to stderr. Cancelled grants are skipped: HCB does not change their wording, and their balance has already gone back.
 */

const apply = process.argv.includes("--apply")

/** `--limit N` writes at most N purposes. */
function limitFromArgs(): number {
	const index = process.argv.indexOf("--limit")
	if (index === -1) return Number.POSITIVE_INFINITY
	const value = Number(process.argv[index + 1])
	if (!Number.isInteger(value) || value < 1) throw new Error("--limit takes a whole number of at least 1")
	return value
}

const limit = limitFromArgs()

/** Tabs and newlines would break the one-line-per-card shape. */
const oneLine = (value: string | null): string => (value ?? "-").replaceAll(/[\t\r\n]+/g, " ").trim()

interface PlannedCard {
	cardId: string
	grantId: string
	listed: string | null
	plan: PurposeRefreshPlan
	projectId: string
	stored: string | null
	target: string | null
}

async function main(): Promise<void> {
	const cards = await db.orm.public.HcbGrantCard.where({ status: HcbGrantCardStatus.ISSUED })
		.where(card => card.hcbCardGrantId.isNotNull())
		.where(card => card.supersededAt.isNull())
		.select("hcbCardGrantId", "id", "purpose", "themeProjectId")
		.all()
	if (cards.length === 0) {
		console.error("no live project card grants to check")
		return
	}
	// HCB is only needed once there is a card to check, so an empty database reports without it.
	if (!isHcbConfigured()) throw new Error("HCB is not configured, so the cards cannot be checked")

	const projectIds = [...new Set(cards.map(card => card.themeProjectId))]
	const projectRows = await db.orm.public.ThemeProject.where(project => project.id.in(projectIds))
		.select("id", "title")
		.all()
	const projects = new Map(projectRows.map(project => [project.id, project] as const))

	// One read of the organisation's grants, which is where each one's purpose and status come from. An unreadable list checks nothing.
	const list = await listOrganizationCardGrants()
	if (list.kind === "unreadable") throw new Error("HCB's card grant list could not be read, so nothing was checked")
	const grants = new Map(list.rows.map(grant => [grant.id, grant] as const))

	const origin = configuredOrigin()
	const plans: PlannedCard[] = []
	for (const card of cards) {
		const grantId = card.hcbCardGrantId
		if (grantId === null) continue
		const project = projects.get(card.themeProjectId)
		const grant = grants.get(grantId)
		const listed = grant?.purpose ?? null
		if (!project || !grant) {
			plans.push({
				cardId: card.id,
				grantId,
				listed,
				plan: { kind: "skip", reason: "HCB has no grant with this id, or the project is gone" },
				projectId: card.themeProjectId,
				stored: card.purpose,
				target: null,
			})
			continue
		}
		const target = grantCardPurpose(project.title)
		const plan: PurposeRefreshPlan =
			grant.status === "canceled"
				? { kind: "skip", reason: "Grant is canceled" }
				: planPurposeRefresh({
						legacy: legacyGrantCardPurposes(project.id, origin),
						listed,
						stored: card.purpose,
						target,
					})
		plans.push({ cardId: card.id, grantId, listed, plan, projectId: project.id, stored: card.purpose, target })
	}
	plans.sort((a, b) => a.cardId.localeCompare(b.cardId))

	console.log(["card", "grant", "decision", "reason", "purpose on HCB", "purpose to write"].join("\t"))
	for (const row of plans) {
		const decision = row.plan.kind === "skip" ? "skip" : row.plan.kind === "rewrite" ? "rewrite" : "current"
		const reason =
			row.plan.kind === "skip"
				? row.plan.reason
				: row.plan.kind === "current" && row.plan.recordStored
					? "HCB already shows it; row catches up"
					: "-"
		const write =
			row.plan.kind === "rewrite" || (row.plan.kind === "current" && row.plan.recordStored) ? row.target : "-"
		console.log([row.cardId, row.grantId, decision, oneLine(reason), oneLine(row.listed), oneLine(write)].join("\t"))
	}

	const count = (kind: PurposeRefreshPlan["kind"]): number => plans.filter(row => row.plan.kind === kind).length
	console.error(
		`${plans.length} live project card grant(s): ${count("rewrite")} to rewrite, ${count("current")} already current, ${count("skip")} left alone`,
	)
	if (!apply) {
		console.error("dry run: nothing was changed. Pass --apply to rewrite the purposes that can be")
		return
	}

	let failed = 0
	let rewritten = 0
	let recorded = 0
	for (const row of plans) {
		if (row.plan.kind === "skip" || !row.target) continue
		if (row.plan.kind === "current") {
			if (!row.plan.recordStored) continue
			await db.orm.public.HcbGrantCard.where({ id: row.cardId }).updateFirst({ purpose: row.target })
			recorded += 1
			continue
		}
		if (rewritten >= limit) break
		// Each card's purpose is written on its own, so a refusal on one does not stop the rest.
		try {
			const answered = await updateCardGrantPurpose(row.grantId, row.target)
			if (answered.purpose !== row.target) {
				failed += 1
				console.error(
					`HCB did not confirm ${row.grantId} shows the new purpose (it reads ${answered.purpose}). Nothing was recorded`,
				)
				continue
			}
		} catch (err) {
			failed += 1
			console.error(`HCB refused to change the purpose of ${row.grantId}: ${messageOf(err)}`)
			continue
		}
		rewritten += 1
		try {
			await db.orm.public.HcbGrantCard.where({ id: row.cardId }).updateFirst({ purpose: row.target })
		} catch (err) {
			// HCB has already changed, so say so. A re-run finds HCB current and records the row.
			failed += 1
			console.error(
				`HCB shows the new purpose on ${row.grantId} but the row was not recorded. Re-run to record it. ${messageOf(err)}`,
			)
			continue
		}
		console.log(`rewrote ${row.cardId} (${row.grantId})`)
	}
	console.error(`rewrote ${rewritten} purpose(s), recorded ${recorded} row(s) already current on HCB`)
	if (failed > 0) process.exitCode = 1
}

await runBackfill(main)
