import { HcbGrantCardStatus, Phase } from "@/lib/enums"
import { GRANT_CARD_PURPOSE, grantCardPurpose } from "@/lib/grant-card-policy"
import type { HcbCardGrantSummary } from "@/lib/hcb"
import { bareGrantId } from "@/lib/hcb-grant-url"
import { formatDbTimestamp } from "@/lib/time"

/**
 * Matches the live CSV export rows against the card grants HCB actually holds.
 *
 * A row is recorded as paid as soon as its CSV is generated, but HCB only creates the cards when someone uploads the file. So a row can be live for a grant that was never made, and it then blocks its project from ever being paid. This decides, row by row, whether HCB confirms the payment, whether no grant can be it, or whether the evidence is too thin to say.
 *
 * A canceled grant is only no evidence when nothing came back from it. A maker's return and an expiry both leave HCB's status at canceled while the balance went back to the organisation, and that card was paid and spent from before it did; the caller names those grants, along with any cancelled after being spent to nothing, so they confirm a row like any live one instead of having it superseded and paid a second time.
 *
 * Pure, so the rules can be tested without HCB or the database. It fails closed: a row is only `missing` when no grant at all could have paid it, and anything that could be read two ways is `ambiguous` and left alone.
 */

export interface ExportRowForReconcile {
	amountCents: number
	email: string
	id: string
	/** The project's title, which the grant's purpose names. */
	title: string
}

export interface ExportRowVerdict {
	/** The HCB grant the row was paid by, when one could be pinned to it. Null otherwise. */
	grantId: string | null
	kind: "landed" | "missing" | "ambiguous"
	reason: string
	rowId: string
}

export interface ExportReconciliation {
	/** Grants that match a maker and amount with more rows than there are grants: they may be payments the site does not know about. */
	surplus: HcbCardGrantSummary[]
	verdicts: ExportRowVerdict[]
}

/** Whether a grant's purpose is the one every Half Life card carries, with or without the project name after it. */
export function isHalfLifePurpose(purpose: string): boolean {
	return purpose === GRANT_CARD_PURPOSE || purpose.startsWith(`${GRANT_CARD_PURPOSE} – `)
}

const isCanceled = (grant: HcbCardGrantSummary): boolean => grant.status?.toLowerCase() === "canceled"

const normalEmail = (email: string | null): string | null => email?.trim().toLowerCase() ?? null

/**
 * Which grant paid each of one maker's rows for the same amount, or null for a row no single grant can be pinned to.
 *
 * A grant's purpose names its project, so that decides. A last row and a last grant left over pair up, since a project can be renamed after its card is issued, unless the grant names another of the rows.
 */
function pairByPurpose(
	rows: readonly ExportRowForReconcile[],
	grants: readonly HcbCardGrantSummary[],
): Map<string, HcbCardGrantSummary | null> {
	const pairs = new Map<string, HcbCardGrantSummary | null>()
	const purposes = rows.map(row => grantCardPurpose(row.title))
	// A live grant before a returned one: a project paid again after a return is on the newer card.
	const left = grants.toSorted((a, b) => Number(isCanceled(a)) - Number(isCanceled(b)))
	for (const [index, row] of rows.entries()) {
		const purpose = purposes[index]
		const twins = purposes.filter(other => other === purpose).length > 1
		const at = twins ? -1 : left.findIndex(grant => grant.purpose === purpose)
		pairs.set(row.id, at === -1 ? null : (left.splice(at, 1)[0] ?? null))
	}
	const unpaired = rows.filter(row => pairs.get(row.id) === null)
	const [lastRow] = unpaired
	const [lastGrant] = left
	if (unpaired.length !== 1 || left.length !== 1 || !lastRow || !lastGrant) return pairs
	if (!purposes.includes(lastGrant.purpose ?? "")) pairs.set(lastRow.id, lastGrant)
	return pairs
}

/**
 * `rows` are the live export rows; `grants` are every card grant the organisation holds, as HCB lists them; `claimed` are the bare HCB ids Half Life already tracks through its own API cards, which a CSV row cannot be; `returnedGrantIds` are the bare ids of canceled grants HCB returned the balance of, which paid and are evidence all the same. A grant's amount here is its original amount, so the caller takes buffer top-ups off first.
 *
 * A canceled grant pays nothing by itself, so it is not evidence. Only a grant with a Half Life purpose and the row's maker and amount counts, and a grant HCB will not show the owner or purpose of blocks a verdict of `missing` for its amount.
 */
export function reconcileExportRows(
	rows: readonly ExportRowForReconcile[],
	grants: readonly HcbCardGrantSummary[],
	claimed: ReadonlySet<string>,
	returnedGrantIds: ReadonlySet<string> = new Set(),
): ExportReconciliation {
	const evidence = (grant: HcbCardGrantSummary): boolean =>
		!isCanceled(grant) || returnedGrantIds.has(bareGrantId(grant.id))
	const live = grants.filter(grant => evidence(grant) && !claimed.has(bareGrantId(grant.id)))
	const groups = new Map<string, { amountCents: number; email: string; rows: ExportRowForReconcile[] }>()
	for (const row of rows) {
		const email = normalEmail(row.email) ?? ""
		const key = `${email}|${row.amountCents}`
		const group = groups.get(key) ?? { amountCents: row.amountCents, email, rows: [] }
		group.rows.push(row)
		groups.set(key, group)
	}

	const verdicts: ExportRowVerdict[] = []
	const surplus: HcbCardGrantSummary[] = []
	// A grant can be evidence for one row only. The caller offers a buffered grant twice (at its full and its net
	// amount), so without this the same grant could confirm two rows with the same maker and different amounts.
	const used = new Set<string>()
	const available = (grant: HcbCardGrantSummary): boolean =>
		evidence(grant) && !claimed.has(bareGrantId(grant.id)) && !used.has(bareGrantId(grant.id))
	for (const group of groups.values()) {
		const sameAmount = live.filter(grant => available(grant) && grant.amountCents === group.amountCents)
		const hidden = sameAmount.some(grant => grant.email === null || grant.purpose === null)
		// The caller can offer one grant at more than one amount (its current figure, its buffered net, the amount it
		// was first given). A group only matches one amount, but the same form can arrive twice, and counting it twice
		// would report a payment as surplus.
		const mineById = new Map<string, HcbCardGrantSummary>()
		for (const grant of sameAmount) {
			const id = bareGrantId(grant.id)
			if (mineById.has(id)) continue
			if (normalEmail(grant.email) !== group.email) continue
			if (!isHalfLifePurpose(grant.purpose ?? "")) continue
			mineById.set(id, grant)
		}
		const mine = [...mineById.values()]
		// Every grant not canceled for this maker and amount, including ones the site already tracks, whatever their purpose. A canceled grant is left out unless it was returned: admins cancel and reissue cards, so a reissue is the payment, while a return is a payment that came back. A row is only missing when no live grant of this maker and amount exists.
		const sameMaker = grants.filter(
			grant => grant.amountCents === group.amountCents && normalEmail(grant.email) === group.email && evidence(grant),
		)
		const judge = (kind: "ambiguous" | "missing", reason: string): void => {
			for (const row of group.rows) verdicts.push({ grantId: null, kind, reason, rowId: row.id })
		}

		if (hidden) {
			judge("ambiguous", "HCB hides the owner or purpose of a grant for this amount, so it cannot be ruled out")
			continue
		}
		if (mine.length === 0 && sameMaker.length === 0) {
			const cancelled = grants.some(
				grant => grant.amountCents === group.amountCents && normalEmail(grant.email) === group.email,
			)
			judge(
				"missing",
				cancelled
					? "HCB holds only a cancelled card grant for this maker and amount, and shows nothing coming back from it"
					: "HCB holds no card grant at all for this maker and amount",
			)
			continue
		}
		if (mine.length === 0) {
			const described = sameMaker.map(grant => `${grant.status ?? "no status"} / ${grant.purpose ?? "no purpose"}`)
			judge(
				"ambiguous",
				`HCB holds ${sameMaker.length} grant(s) for this maker and amount, none a live Half Life grant (${described.join("; ")})`,
			)
			continue
		}
		if (mine.length < group.rows.length) {
			judge(
				"ambiguous",
				`HCB holds ${mine.length} grant(s) for ${group.rows.length} row(s) with this maker and amount, so it cannot tell which project each paid`,
			)
			continue
		}
		const pairs = pairByPurpose(group.rows, mine)
		const paired = new Set<string>()
		for (const row of group.rows) {
			const grant = pairs.get(row.id) ?? null
			if (grant === null) {
				verdicts.push({
					grantId: null,
					kind: "ambiguous",
					reason: `HCB holds ${mine.length} grant(s) for this maker and amount, and their purposes do not say which paid this project`,
					rowId: row.id,
				})
				continue
			}
			paired.add(bareGrantId(grant.id))
			used.add(bareGrantId(grant.id))
			verdicts.push({
				grantId: grant.id,
				kind: "landed",
				reason: "HCB holds a card grant for this maker and amount",
				rowId: row.id,
			})
		}
		if (paired.size === group.rows.length) surplus.push(...mine.filter(grant => !paired.has(bareGrantId(grant.id))))
	}
	return { surplus, verdicts }
}

/**
 * Apply human decisions on top of the matcher. The matcher cannot tell who cancelled a grant, so a person checks each HCB grant and passes the verdicts through here.
 *
 * `confirmedPaid` rows become `landed`, whatever the matcher said, because the maker returned or converted the grant. `supersede` only lets a `missing` row through to be superseded, so a row that is missing but not on the list is left live and reported.
 */
export function applyReviewedDecisions(
	verdicts: readonly ExportRowVerdict[],
	decisions: { confirmedPaid: ReadonlySet<string>; supersede: ReadonlySet<string> },
): ExportRowVerdict[] {
	return verdicts.map(verdict => {
		if (decisions.confirmedPaid.has(verdict.rowId))
			return {
				grantId: verdict.grantId,
				kind: "landed",
				reason: "Confirmed paid: the maker returned or converted the grant on HCB",
				rowId: verdict.rowId,
			}
		if (verdict.kind === "missing" && !decisions.supersede.has(verdict.rowId))
			return { ...verdict, reason: `${verdict.reason}. Not on the reviewed supersede list, so left live` }
		return verdict
	})
}

/** A card row the site keeps for a payment a CSV import made, in the shape `hcb_grant_card` takes. */
export interface ExportRowCardRecord {
	amountCents: number
	email: string
	error: string | null
	grantUsdCents: number | null
	hcbCardGrantId: string
	hcbStatus: string | null
	issuedAt: string
	phase: Phase
	purpose: string | null
	returnedAt: string | null
	spentCents: number | null
	status: HcbGrantCardStatus
	themeProjectId: string
	userId: string
}

/** The timestamp a Prisma 8 column takes, falling back to now when HCB's text is not a date. */
const dbTimestamp = (value: string | null): string => {
	const at = value === null ? new Date() : new Date(value)
	return formatDbTimestamp(Number.isNaN(at.getTime()) ? new Date() : at)
}

/**
 * The card row for a CSV export HCB confirmed.
 *
 * A file's upload is what creates the cards, so the site records nothing at generation time; the reconcile is the
 * first moment a grant can be named. The row is ISSUED while HCB still holds the grant and RETURNED once the balance
 * has gone back, which is what makes a returned card count as funded and what lets the coin pass read its spend.
 *
 * Pure, so the fields can be tested without HCB or the database. `spentCents` comes from the caller, which has the
 * grant's full amount before top-ups.
 */
export function cardRecordForExportRow(input: {
	grant: { createdAt: string | null; id: string; purpose: string | null; status: string | null }
	project: { grantUsd: number | null; userId: string }
	returned: { hcbStatus: string | null; returnedAt: string; spentCents: number | null } | null
	row: { amountCents: number; email: string; themeProjectId: string }
}): ExportRowCardRecord {
	return {
		amountCents: input.row.amountCents,
		email: input.row.email,
		error:
			input.returned === null
				? null
				: "The grant's balance went back to HCB; the maker was paid once, so the project is not offered again",
		grantUsdCents: input.project.grantUsd === null ? null : Math.round(input.project.grantUsd * 100),
		hcbCardGrantId: input.grant.id,
		hcbStatus: input.returned === null ? input.grant.status : input.returned.hcbStatus,
		issuedAt: dbTimestamp(input.grant.createdAt),
		phase: Phase.DESIGN,
		purpose: input.grant.purpose,
		returnedAt: input.returned === null ? null : dbTimestamp(input.returned.returnedAt),
		spentCents: input.returned?.spentCents ?? null,
		status: input.returned === null ? HcbGrantCardStatus.ISSUED : HcbGrantCardStatus.RETURNED,
		themeProjectId: input.row.themeProjectId,
		userId: input.project.userId,
	}
}
