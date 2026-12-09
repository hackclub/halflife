import "server-only"
import { z } from "zod"
import { HttpError } from "@/lib/errors"
import {
	GRANT_CARD_PURPOSE,
	merchantIdsEqual,
	normalizeMerchantIds,
	PRIZE_GRANT_CARD_PURPOSE,
} from "@/lib/grant-card-policy"
import { readStoredRefreshToken, storeRefreshToken } from "@/lib/hcb-credential"
import { isRecord } from "@/lib/unknown"

/**
 * HCB's v4 API – the authenticated, write-capable one.
 *
 * The v3 API behind /docs/api/v3 is read-only and unauthenticated; it cannot send money. Grants are paid by topping up a participant's existing HCB card grant, which is what `hackclub/dinobags` does with this same API:
 *
 *   POST /api/v4/card_grants/{hashid}/topup?expand=disbursements,user
 *   PUT  /api/v4/organizations/{slug}/transactions/{txn_id}
 *
 * Auth is an OAuth bearer. Either a static `HCB_ACCESS_TOKEN`, or the refresh-token flow (`HCB_CLIENT_ID` / `HCB_CLIENT_SECRET` / `HCB_REFRESH_TOKEN`), with the app authorised by a manager of the org. HCB spends a refresh token when it is used and returns a replacement, so the live one is kept in `hcb_credential` (see `lib/hcb-credential`); `HCB_REFRESH_TOKEN` only seeds it. The app needs `card_grants:write` to top up, and `card_grants:read` to check what a lost response left behind. Unconfigured, this module refuses rather than calling anything.
 */

const DEFAULT_BASE = "https://hcb.hackclub.com"

/** The parts of HCB's JSON this module reads. Parsed at the boundary rather than asserted, because a shape change here moves money. */
const TokenBody = z.object({
	access_token: z.string().optional(),
	expires_in: z.number().optional(),
	refresh_token: z.string().optional(),
})
const CardGrantBody = z.object({
	allowed_merchants: z.union([z.string(), z.array(z.string())]).nullish(),
	amount_cents: z.number().optional(),
	card_id: z.string().nullish(),
	created_at: z.string().nullish(),
	disbursements: z
		.array(
			z.object({
				id: z.string().nullish(),
				transaction_id: z.string().nullish(),
			}),
		)
		.optional(),
	email: z.string().nullish(),
	id: z.string().optional(),
	merchant_lock: z.union([z.string(), z.array(z.string())]).nullish(),
	one_time_use: z.boolean().nullish(),
	purpose: z.string().nullish(),
	status: z.string().optional(),
	user: z.object({ email: z.string().nullish(), id: z.string().nullish() }).nullish(),
})

function base(): string {
	return (process.env.HCB_BASE_URL ?? DEFAULT_BASE).replace(/\/$/, "")
}

function orgSlug(): string {
	const slug = process.env.HCB_ORG_SLUG
	if (!slug) throw new HttpError("NOT_CONFIGURED", "HCB_ORG_SLUG is not set")
	return slug
}

export function isHcbConfigured(): boolean {
	const staticToken = Boolean(process.env.HCB_ACCESS_TOKEN?.trim())
	// Client credentials are enough to be "configured": the refresh token that completes the flow is stored by the callback route, not required from the environment.
	const oauth = Boolean(process.env.HCB_CLIENT_ID?.trim() && process.env.HCB_CLIENT_SECRET?.trim())
	return Boolean(process.env.HCB_ORG_SLUG && (staticToken || oauth))
}

let cachedToken: { token: string; expiresAt: number } | null = null

/** Refresh a little before expiry, so an in-flight call cannot ride off a cliff. */
const TOKEN_EXPIRY_MARGIN_MS = 60_000

/**
 * One refresh at a time.
 *
 * HCB spends a refresh token when it is used, so two callers that both find no cached access token (a page issuing several HCB reads in parallel on a cold start) must not each exchange the same one: the loser gets `invalid_grant`. They wait on one exchange instead.
 */
let refreshInFlight: Promise<string> | null = null

async function accessToken(force = false): Promise<string> {
	const staticToken = process.env.HCB_ACCESS_TOKEN?.trim()
	if (staticToken) return staticToken
	if (!force && cachedToken && cachedToken.expiresAt > Date.now() + TOKEN_EXPIRY_MARGIN_MS) return cachedToken.token
	if (refreshInFlight) return refreshInFlight

	const next = requestNewAccessToken()
	refreshInFlight = next
	try {
		return await next
	} finally {
		// Compared before clearing so a refresh that started while this one was resolving is not forgotten.
		if (refreshInFlight === next) refreshInFlight = null
	}
}

async function requestNewAccessToken(): Promise<string> {
	const id = process.env.HCB_CLIENT_ID?.trim()
	const secret = process.env.HCB_CLIENT_SECRET?.trim()
	// The stored token is the live one; the env value is the bootstrap for a fresh deployment and the way back in after a reset.
	const refresh = (await readStoredRefreshToken()) ?? process.env.HCB_REFRESH_TOKEN?.trim()
	if (!id || !secret) throw new HttpError("NOT_CONFIGURED", "HCB is not configured on this deployment")
	if (!refresh)
		throw new HttpError(
			"NOT_CONFIGURED",
			"No HCB refresh token is stored. Authorise the application once at /api/integrations/hcb/callback.",
		)

	const body = new URLSearchParams({
		client_id: id,
		client_secret: secret,
		grant_type: "refresh_token",
		refresh_token: refresh,
	})
	const redirectUri = process.env.HCB_REDIRECT_URI?.trim()
	if (redirectUri) body.set("redirect_uri", redirectUri)

	const res = await fetch(`${base()}/api/v4/oauth/token`, {
		body,
		headers: { accept: "application/json", "content-type": "application/x-www-form-urlencoded" },
		method: "POST",
		signal: AbortSignal.timeout(15_000),
	})
	if (!res.ok) {
		// HCB's body names the failure (`invalid_grant` for a spent or unknown token, `invalid_client` for the secret), and this is the one error an operator has to act on, so it is kept rather than flattened into the status.
		const detail = await res.text().catch(() => "")
		console.warn(`[hcb] token refresh failed (${res.status}): ${detail.slice(0, 300)}`)
		throw new HttpError("INTERNAL", `HCB token refresh failed (${res.status})`, { detail: detail.slice(0, 300) })
	}

	const data = TokenBody.parse(await res.json())
	if (!data.access_token) throw new HttpError("INTERNAL", "HCB token refresh returned no access token")
	// Default an hour when HCB does not say; either way the token is now bounded rather than cached for the life of the process.
	const lifetimeMs = (typeof data.expires_in === "number" && data.expires_in > 0 ? data.expires_in : 3600) * 1000
	cachedToken = { expiresAt: Date.now() + lifetimeMs, token: data.access_token }

	if (data.refresh_token && data.refresh_token !== refresh)
		try {
			await storeRefreshToken(data.refresh_token)
		} catch (err) {
			// The access token is good, but the next restart has nothing to refresh with. Say so where an operator will see it.
			console.error(
				"[hcb] could not persist the rotated refresh token; the next restart needs a fresh HCB_REFRESH_TOKEN:",
				err,
			)
		}

	return cachedToken.token
}

/**
 * An HCB request with the current access token, retried once with a fresh one when a 401 says the cached token is stale. A static `HCB_ACCESS_TOKEN` is not refreshable, so a 401 there is returned to the caller untouched.
 */
async function hcbFetch(path: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
	const { timeoutMs = 15_000, headers, ...rest } = init
	for (let attempt = 0; ; attempt++) {
		const token = await accessToken(attempt > 0)
		const mergedHeaders = new Headers({ accept: "application/json", authorization: `Bearer ${token}` })
		for (const [key, value] of new Headers(headers)) mergedHeaders.set(key, value)
		const res = await fetch(`${base()}${path}`, {
			...rest,
			headers: mergedHeaders,
			signal: AbortSignal.timeout(timeoutMs),
		})
		if (res.status === 401 && attempt === 0 && !process.env.HCB_ACCESS_TOKEN?.trim()) {
			cachedToken = null
			continue
		}
		return res
	}
}

/** A bare hashid, or a grant link on HCB (or the configured base). */
export function parseGrantHashid(input: string): string | null {
	const value = input.trim()
	if (!value) return null
	if (/^[A-Za-z0-9]{4,32}$/.test(value)) return value

	let url: URL
	try {
		url = new URL(value)
	} catch {
		return null
	}
	const allowed = new URL(base()).hostname
	if (url.hostname !== allowed && !url.hostname.endsWith(".hackclub.com")) return null
	return /\/grants\/([A-Za-z0-9]{4,32})/.exec(url.pathname)?.[1] ?? null
}

/**
 * Whether a grant's card is checked against the maker before it is paid.
 *
 * On by default, and it should stay on: the top-up moves the money as it answers, so a card that belongs to somebody else cannot be recalled afterwards.
 *
 * HCB only renders another account's email to a token that may read it, so a deployment whose token cannot would refuse every grant. `HCB_VERIFY_GRANT_OWNER=false` is the escape hatch for such a deployment - and the trail records that nobody checked.
 */
export function verifiesGrantOwner(): boolean {
	return (process.env.HCB_VERIFY_GRANT_OWNER ?? "true").trim().toLowerCase() !== "false"
}

export interface TopUpResult {
	/**
	 * The email of the account that owns the card grant, as HCB reported it. Null when HCB did not render one.
	 */
	ownerEmail: string | null
	/** HCB's id for the account that owns the card grant. Null when HCB did not say. */
	ownerId: string | null
	transactionId: string | null
}

/**
 * The email of the account that owns a card grant, lower-cased, or null when HCB did not render one.
 *
 * HCB only renders another account's email to a token that may read it, so a null here means "HCB would not say", not "this grant has no owner". That distinction is the whole point of the function: the caller has to be able to tell an unreadable owner from a wrong one.
 */
function readOwnerEmail(user: { email?: string | null } | null | undefined): string | null {
	const email = user?.email
	if (typeof email !== "string") return null
	const trimmed = email.trim().toLowerCase()
	return trimmed.length > 0 ? trimmed : null
}

export async function topUpCardGrant(grantHashid: string, amountCents: number): Promise<TopUpResult> {
	const res = await hcbFetch(`/api/v4/card_grants/${encodeURIComponent(grantHashid)}/topup?expand=disbursements,user`, {
		body: JSON.stringify({ amount_cents: amountCents }),
		headers: { "content-type": "application/json" },
		method: "POST",
		timeoutMs: 20_000,
	})
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused the top-up (${res.status})`, { detail: body.slice(0, 300) })
	}
	const data = CardGrantBody.parse(await res.json())
	return {
		ownerEmail: readOwnerEmail(data.user),
		ownerId: data.user?.id ?? null,
		transactionId: data.disbursements?.[0]?.transaction_id ?? null,
	}
}

/**
 * Who owns a card grant.
 *
 * Read before a payment rather than after: the top-up moves the money as it answers, so a grant that belongs to somebody else has to be caught before it is paid, not noticed once it has been.
 */
export interface CardGrantOwner {
	/** The owner's email, or null when HCB would not render one. */
	email: string | null
}

export async function readCardGrantOwner(grantHashid: string): Promise<CardGrantOwner> {
	const res = await hcbFetch(`/api/v4/card_grants/${encodeURIComponent(grantHashid)}?expand=user`)
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused to read the grant (${res.status})`, { detail: body.slice(0, 300) })
	}
	const parsed = CardGrantBody.safeParse(await res.json().catch(() => null))
	return { email: readOwnerEmail(parsed.success ? parsed.data.user : null) }
}

/**
 * The email a card grant was addressed to, from the grant itself.
 *
 * `user.email` is only rendered to a token allowed to see that account, and the organisation's token is not, so a shop top-up cannot check the buyer through it. The grant's own `email` is the address it was issued to and is returned to the token. Null when HCB did not say.
 */
/**
 * Who a card grant was addressed to, and who owns it now, read in one call so both describe the same state of the grant.
 *
 * The addressee email is the one the grant was issued to, and the owner id is HCB's id for the account, which does not change when the email does. Both are null when HCB did not say.
 */
export interface CardGrantOwnership {
	addresseeEmail: string | null
	ownerId: string | null
}

export async function readCardGrantOwnership(grantHashid: string): Promise<CardGrantOwnership> {
	const res = await hcbFetch(`/api/v4/card_grants/${encodeURIComponent(grantHashid)}?expand=user`)
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused to read the grant (${res.status})`, { detail: body.slice(0, 300) })
	}
	const parsed = CardGrantBody.safeParse(await res.json().catch(() => null))
	if (!parsed.success) return { addresseeEmail: null, ownerId: null }
	return {
		addresseeEmail: readOwnerEmail({ email: parsed.data.email }),
		ownerId: parsed.data.user?.id ?? null,
	}
}

export interface CardGrantSpend {
	/** What the grant was issued for, in cents. */
	amountCents: number | null
	/** What is left on the grant, in cents; null when HCB did not say. */
	balanceCents: number | null
	/** The grant's card, when one has been issued. */
	cardId: string | null
	/** What the card has been spent on, in cents; null when there is no card or HCB did not say. */
	spentCents: number | null
}

/**
 * How much of a card grant has been spent: the grant's balance from the grant itself, and the card's total spend from its Stripe card.
 *
 * Read-only. Each part is null rather than an error when HCB leaves it out, so one missing field does not hide the rest.
 */
export async function readCardGrantSpend(grantHashid: string): Promise<CardGrantSpend> {
	const res = await hcbFetch(`/api/v4/card_grants/${encodeURIComponent(grantHashid)}?expand=balance_cents`)
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused to read the grant (${res.status})`, { detail: body.slice(0, 300) })
	}
	const data: unknown = await res.json().catch(() => null)
	const grant = isRecord(data) ? data : {}
	const amountCents = typeof grant.amount_cents === "number" ? grant.amount_cents : null
	const balanceCents = typeof grant.balance_cents === "number" ? grant.balance_cents : null
	const cardId = typeof grant.card_id === "string" ? grant.card_id : null
	if (!cardId) return { amountCents, balanceCents, cardId, spentCents: null }

	const cardRes = await hcbFetch(`/api/v4/cards/${encodeURIComponent(cardId)}?expand=total_spent_cents`)
	if (!cardRes.ok) return { amountCents, balanceCents, cardId, spentCents: null }
	const card: unknown = await cardRes.json().catch(() => null)
	const spentCents = isRecord(card) && typeof card.total_spent_cents === "number" ? card.total_spent_cents : null
	return { amountCents, balanceCents, cardId, spentCents }
}

/**
 * The spend figure one `readCardGrantSpend` answer supports: the card's own total spent when HCB has a card,
 * else what the grant's amount less its balance implies, else null. Shared by the pre-cancel read and the
 * post-cancel re-read, so both derive the number the same way.
 */
export function spentCentsFromSpend(spend: CardGrantSpend | null | undefined): number | null {
	return (
		spend?.spentCents
		?? (spend?.amountCents !== null && spend?.amountCents !== undefined && spend?.balanceCents !== null
			? Math.max(0, spend.amountCents - spend.balanceCents)
			: null)
	)
}

export interface GrantDisbursement {
	/** Every HCB disbursement carries an amount; a row without one is not trusted. */
	amountCents: number
	/** ISO timestamp HCB recorded the disbursement at. */
	createdAt: string | null
	memo: string | null
	/** The email of the user HCB recorded as requesting the disbursement, lowercased. Null when HCB did not say. */
	senderEmail: string | null
	/** HCB's id for the user who requested the disbursement. Null when HCB did not say. */
	senderId: string | null
	transactionId: string | null
}

/**
 * The result of reading a grant's disbursements.
 *
 * `unreadable` is not the same as an empty list: an unexpected payload shape (an envelope, a renamed field, a string amount) must never be mistaken for "the previous attempt paid nothing", because that is the state in which a retry sends the money again.
 */
export type GrantDisbursementList = { kind: "listed"; rows: GrantDisbursement[] } | { kind: "unreadable" }

/**
 * Every disbursement on a card grant, newest first: top-ups land as positive amounts, withdrawals as negative.
 *
 * No pagination: a grant only accumulates one row per top-up/withdrawal, and this exists to spot a top-up whose response was lost before deciding whether to send another. Fails closed on any shape it does not recognise – see `GrantDisbursementList`.
 */
export async function listCardGrantDisbursements(grantHashid: string): Promise<GrantDisbursementList> {
	const res = await hcbFetch(`/api/v4/card_grants/${encodeURIComponent(grantHashid)}?expand=disbursements`)
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused to read the grant (${res.status})`, { detail: body.slice(0, 300) })
	}

	const data: unknown = await res.json().catch(() => null)
	const raw = isRecord(data) ? data.disbursements : null
	if (!Array.isArray(raw)) return { kind: "unreadable" }

	const rows: GrantDisbursement[] = []
	for (const entry of raw) {
		if (!isRecord(entry)) return { kind: "unreadable" }
		const d = entry
		if (typeof d.amount_cents !== "number" || !Number.isFinite(d.amount_cents)) return { kind: "unreadable" }
		rows.push({
			amountCents: d.amount_cents,
			createdAt: typeof d.created_at === "string" ? d.created_at : null,
			memo: typeof d.memo === "string" ? d.memo : null,
			senderEmail: readOwnerEmail(isRecord(d.sender) ? d.sender : null),
			senderId: isRecord(d.sender) && typeof d.sender.id === "string" ? d.sender.id : null,
			transactionId: typeof d.transaction_id === "string" ? d.transaction_id : null,
		})
	}
	return { kind: "listed", rows }
}

/** Allowance for clock skew between our attempt time and HCB's record. */
export const TOPUP_SKEW_MS = 5 * 60_000

/**
 * Decide whether a top-up whose response was lost actually landed.
 *
 * A single disbursement matching the amount at or after the attempt is evidence it did. Several in the window, a candidate with no usable timestamp, or a payload that could not be read at all is not something to guess about: an unnecessary retry pays twice, and a skipped one underpays, so ambiguity goes back to a human.
 */
export function reconcileDisbursement(
	list: GrantDisbursementList,
	amountCents: number,
	attemptedAt: Date,
): { kind: "landed"; transactionId: string | null } | { kind: "absent" } | { kind: "ambiguous" } {
	// Unreadable is not absent. If we could not parse what HCB holds, the only safe answer is to send the admin to look, never to retry the top-up.
	if (list.kind === "unreadable") return { kind: "ambiguous" }

	const sameAmount = list.rows.filter(d => d.amountCents === amountCents)
	if (sameAmount.length === 0) return { kind: "absent" }

	const dated: { at: number; transactionId: string | null }[] = []
	for (const d of sameAmount) {
		const at = d.createdAt ? Date.parse(d.createdAt) : Number.NaN
		if (!Number.isFinite(at)) return { kind: "ambiguous" }
		dated.push({ at, transactionId: d.transactionId })
	}

	const after = attemptedAt.getTime() - TOPUP_SKEW_MS
	const inWindow = dated.filter(d => d.at >= after)
	if (inWindow.length === 1) return { kind: "landed", transactionId: inWindow[0]?.transactionId ?? null }
	if (inWindow.length > 1) return { kind: "ambiguous" }
	return { kind: "absent" }
}

/** A card grant as the organisation list and the create response describe it. */
export interface HcbCardGrantSummary {
	/** The effective merchant allowlist, which also includes the organisation's setting. Null when HCB did not say. */
	allowedMerchants: string[] | null
	amountCents: number
	cardId: string | null
	createdAt: string | null
	email: string | null
	id: string
	/** The card's own merchant allowlist, before the organisation's setting. Null when HCB did not say. */
	merchantLock: string[] | null
	/** Whether the card works for one purchase only. Null when HCB did not say. */
	oneTimeUse: boolean | null
	/** HCB's id for the maker the grant was issued to. Null when HCB did not say. */
	ownerId: string | null
	purpose: string | null
	status: string | null
}

const ListedCardGrantBody = CardGrantBody.extend({
	amount_cents: z.number(),
	id: z.string(),
})

/** HCB serialises a lock as either a comma-separated string or an array, depending on the endpoint. */
function readMerchantList(value: string | string[] | null | undefined): string[] | null {
	if (value === null || value === undefined) return null
	if (Array.isArray(value)) return value.map(id => id.trim()).filter(Boolean)
	return value
		.split(",")
		.map(id => id.trim())
		.filter(Boolean)
}

function toCardGrantSummary(data: z.infer<typeof ListedCardGrantBody>): HcbCardGrantSummary {
	return {
		allowedMerchants: readMerchantList(data.allowed_merchants),
		amountCents: data.amount_cents,
		cardId: data.card_id ?? null,
		createdAt: data.created_at ?? null,
		email: readOwnerEmail(data.user) ?? readOwnerEmail({ email: data.email }),
		id: data.id,
		merchantLock: readMerchantList(data.merchant_lock),
		oneTimeUse: data.one_time_use ?? null,
		ownerId: data.user?.id ?? null,
		purpose: data.purpose ?? null,
		status: data.status ?? null,
	}
}

export type HcbCardGrantList = { kind: "listed"; rows: HcbCardGrantSummary[] } | { kind: "unreadable" }

/**
 * Every card grant the organisation has issued, newest first.
 *
 * This is the only way to find out whether a create whose response was lost actually landed, so an unreadable payload fails closed: “I could not read the list” must never be treated as “there is no match”.
 */
export async function listOrganizationCardGrants(): Promise<HcbCardGrantList> {
	// Only the owner is expanded. Each grant's disbursements are read one grant at a time where they are needed, so expanding them here made every list roughly 2 MB and slow enough to hit the client timeout. The whole list takes about 14 seconds, so it gets a longer timeout than a single-grant read.
	const res = await hcbFetch(`/api/v4/organizations/${encodeURIComponent(orgSlug())}/card_grants?expand=user`, {
		timeoutMs: 45_000,
	})
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused to list card grants (${res.status})`, { detail: body.slice(0, 300) })
	}

	const data: unknown = await res.json().catch(() => null)
	if (!Array.isArray(data)) return { kind: "unreadable" }

	const rows: HcbCardGrantSummary[] = []
	for (const entry of data) {
		const parsed = ListedCardGrantBody.safeParse(entry)
		if (!parsed.success) return { kind: "unreadable" }
		rows.push(toCardGrantSummary(parsed.data))
	}
	return { kind: "listed", rows }
}

export interface CreateCardGrantInput {
	amountCents: number
	email: string
	instructions: string
	inviteMessage: string
	/** Stripe merchant network IDs. Empty or omitted means the card is unrestricted. */
	merchantIds?: readonly string[]
	/** True for a card that works for one purchase only. Omitted leaves HCB's default, a reusable card. */
	oneTimeUse?: boolean
	/** Constant; which project, if any, rides along in the instructions. */
	purpose: string
}

/**
 * Issue a card grant from the organisation's balance.
 *
 * A recipient with no HCB account gets an invitation; `cardId` stays null until they activate it, so a null card is a successfully issued grant rather than a failure.
 *
 * `merchant_lock` is a comma-separated string on HCB's side. Sending an array would be filtered by the endpoint's strong parameters, so the list is joined here.
 *
 * `one_time_use` is only sent when the card is one-time. Project cards omit it, so their request is unchanged.
 */
export function cardGrantCreateBody(input: CreateCardGrantInput): {
	amount_cents: number
	email: string
	instructions: string
	invite_message: string
	merchant_lock?: string
	one_time_use?: boolean
	purpose: string
} {
	const merchantIds = normalizeMerchantIds(input.merchantIds ?? [])
	return {
		amount_cents: input.amountCents,
		email: input.email,
		instructions: input.instructions,
		invite_message: input.inviteMessage,
		...(merchantIds.length > 0 ? { merchant_lock: merchantIds.join(",") } : {}),
		...(input.oneTimeUse ? { one_time_use: true } : {}),
		purpose: input.purpose,
	}
}

export async function createCardGrant(input: CreateCardGrantInput): Promise<HcbCardGrantSummary> {
	const res = await hcbFetch(`/api/v4/organizations/${encodeURIComponent(orgSlug())}/card_grants`, {
		body: JSON.stringify(cardGrantCreateBody(input)),
		headers: { "content-type": "application/json" },
		method: "POST",
		timeoutMs: 20_000,
	})
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused the card grant (${res.status})`, {
			detail: body.slice(0, 300),
			hcbStatus: res.status,
		})
	}

	const parsed = ListedCardGrantBody.safeParse(await res.json().catch(() => null))
	if (!parsed.success)
		throw new HttpError("INTERNAL", "HCB returned a card grant Half Life could not read", {
			detail: z.treeifyError(parsed.error),
		})
	return toCardGrantSummary(parsed.data)
}

/** The organisation's spendable balance, in cents. */
export async function readOrganizationBalanceCents(): Promise<number> {
	const res = await hcbFetch(`/api/v4/organizations/${encodeURIComponent(orgSlug())}`)
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused to read the organisation (${res.status})`, {
			detail: body.slice(0, 300),
		})
	}

	const data: unknown = await res.json().catch(() => null)
	if (!isRecord(data) || typeof data.balance_cents !== "number")
		throw new HttpError("INTERNAL", "HCB did not say the organisation's balance")
	return data.balance_cents
}

/**
 * Replace a card grant's merchant lock. The amount, owner and balance are untouched.
 *
 * Sent comma-joined, the form `createCardGrant` sends, because that is the one HCB's strong parameters have been seen to accept. The lock HCB answers with is returned for the caller to check rather than trusted.
 */
export function updateCardGrantMerchantLock(
	grantId: string,
	merchantIds: readonly string[],
): Promise<HcbCardGrantSummary> {
	return patchCardGrant(grantId, { merchant_lock: normalizeMerchantIds(merchantIds).join(",") }, "merchant lock")
}

/**
 * Turn a card grant's one-time use on or off. Nothing else on the grant changes.
 *
 * A card that is one-time works for a single purchase, so turning it on is what stops a reusable card being spent again. Only ever set it on a card nobody has spent from: HCB's handling of a card that has already been used is not something this relies on.
 */
export function updateCardGrantOneTimeUse(grantId: string, oneTimeUse: boolean): Promise<HcbCardGrantSummary> {
	return patchCardGrant(grantId, { one_time_use: oneTimeUse }, "one-time use")
}

/** Send a PATCH to one card grant and read back the grant HCB answers with. A refusal or an unreadable answer throws. */
async function patchCardGrant(
	grantId: string,
	body: { [key: string]: unknown },
	what: string,
): Promise<HcbCardGrantSummary> {
	const res = await hcbFetch(`/api/v4/card_grants/${encodeURIComponent(grantId)}?expand=user`, {
		body: JSON.stringify(body),
		headers: { "content-type": "application/json" },
		method: "PATCH",
		timeoutMs: 20_000,
	})
	if (!res.ok) {
		const detail = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused the ${what} (${res.status})`, {
			detail: detail.slice(0, 300),
			hcbStatus: res.status,
		})
	}
	const parsed = ListedCardGrantBody.safeParse(await res.json().catch(() => null))
	if (!parsed.success)
		throw new HttpError("INTERNAL", "HCB returned a card grant Half Life could not read", {
			detail: z.treeifyError(parsed.error),
		})
	return toCardGrantSummary(parsed.data)
}

/** Cancel a grant, returning its remaining balance to the organisation. */
export async function cancelCardGrant(grantId: string): Promise<void> {
	const res = await hcbFetch(`/api/v4/card_grants/${encodeURIComponent(grantId)}/cancel`, {
		method: "POST",
	})
	if (!res.ok) {
		const body = await res.text().catch(() => "")
		throw new HttpError("INTERNAL", `HCB refused to cancel the card grant (${res.status})`, {
			detail: body.slice(0, 300),
		})
	}
}

/** Allowance for clock skew between our attempt time and HCB's record. */
export const CARD_GRANT_SKEW_MS = 5 * 60_000

export interface CardGrantExpectation {
	amountCents: number
	attemptedAt: Date
	email: string
	/**
	 * The merchant allowlist the attempt asked for. Omitted for project cards, which have no lock; an empty array
	 * still checks that HCB issued an unrestricted card rather than skipping the comparison.
	 */
	merchantIds?: readonly string[]
	/** What the create sent: now the constant, while it was still a marker or a link. */
	purpose: string
}

/** The prefixes a bare purpose may carry. Shop cards moved from the parts prefix to the prize prefix, so both have to reconcile. */
const BARE_PURPOSES = new Set([GRANT_CARD_PURPOSE, PRIZE_GRANT_CARD_PURPOSE])

/**
 * Whether a listed grant's purpose is the one an attempt sent.
 *
 * Everything now writes a purpose naming the project, so equality is the rule: two cards for the same maker at the
 * same tier are the same amount, and a purpose that only shares the prefix cannot tell them apart. Grants issued
 * while the purpose still carried a marker or a link are caught by their prefix instead, but only when the attempt
 * itself has no title to compare – a title-bearing expectation has to match exactly or the reconcile pairs it with
 * another project's grant and leaves this one unpaid.
 */
export function purposeMatches(listed: string | null, expected: string): boolean {
	if (listed === expected) return true
	if (!BARE_PURPOSES.has(expected)) return false
	if (typeof listed !== "string") return false
	if (listed.startsWith(expected)) return true
	// A shop row from before the prize prefix was stored falls back to the bare prize line; its card still says
	// `Half Life parts – …`. Matching the wider prefix here is what lets that row reconcile instead of retrying.
	return expected === PRIZE_GRANT_CARD_PURPOSE && listed.startsWith(GRANT_CARD_PURPOSE)
}

/** HCB's card grant ids carry a `cdg_` prefix, and the site stores either form, so compare on the bare one. */
const bareGrantIdOf = (id: string): string => id.replace(/^cdg_/, "")

/**
 * Decide whether a card grant whose response was lost actually landed.
 *
 * A single matching grant at or after the attempt is evidence it did. Several in the window, a candidate with no usable timestamp, or a payload that could not be read at all is not something to guess about: an unnecessary retry creates a second card, and a skipped one leaves the maker unpaid.
 *
 * `excludeIds` holds every grant the site already recorded against another card or top-up. A grant in it was paid
 * for something else, so it can never confirm this attempt: matching one is how a lost response claimed the maker's
 * other card and left the row it belonged to stuck unpaid.
 */
export function reconcileCardGrantIssue(
	list: HcbCardGrantList,
	expected: CardGrantExpectation,
	excludeIds: ReadonlySet<string> = new Set(),
): { kind: "landed"; grantId: string } | { kind: "absent" } | { kind: "ambiguous" } {
	if (list.kind === "unreadable") return { kind: "ambiguous" }

	const excluded = excludeIds.size === 0 ? null : new Set([...excludeIds].map(bareGrantIdOf))
	const rows = excluded === null ? list.rows : list.rows.filter(row => !excluded.has(bareGrantIdOf(row.id)))

	const email = expected.email.trim().toLowerCase()
	// The amount, purpose and recipient identify the attempt; an attempt sent on an older purpose form still
	// reconciles, so a lost response on the deploy that switched cannot retry into a second card.
	// A row that carries both but no readable owner is not evidence the attempt was absent: HCB may not render
	// another account's email to this token. Retrying then pays twice.
	const sameProject = rows.filter(
		row => row.amountCents === expected.amountCents && purposeMatches(row.purpose, expected.purpose),
	)
	if (sameProject.length === 0) {
		// Without a purpose the row cannot be tied to this project. If HCB returned this amount and owner but
		// dropped the purpose, the link itself is unreadable, which is not the same answer as "nothing landed".
		const unmarked = rows.some(
			row => row.amountCents === expected.amountCents && row.email?.toLowerCase() === email && row.purpose === null,
		)
		return unmarked ? { kind: "ambiguous" } : { kind: "absent" }
	}
	const candidates = sameProject.filter(row => row.email?.toLowerCase() === email)
	// Same project and amount under an unreadable or different owner: a human has to look, never a retry.
	if (candidates.length === 0) return { kind: "ambiguous" }

	// A card with a different merchant lock is a different card. A lock HCB did not report could be either, so it
	// stays a question for a human rather than becoming an absent answer that invites a second card.
	const lockChecked =
		expected.merchantIds === undefined
			? candidates
			: candidates.filter(
					row => row.merchantLock === null || merchantIdsEqual(expected.merchantIds ?? [], row.merchantLock),
				)
	if (expected.merchantIds !== undefined && lockChecked.some(row => row.merchantLock === null))
		return { kind: "ambiguous" }
	if (lockChecked.length === 0) return { kind: "absent" }

	const dated: { at: number; id: string }[] = []
	for (const row of lockChecked) {
		const at = row.createdAt ? Date.parse(row.createdAt) : Number.NaN
		if (!Number.isFinite(at)) return { kind: "ambiguous" }
		dated.push({ at, id: row.id })
	}

	const after = expected.attemptedAt.getTime() - CARD_GRANT_SKEW_MS
	const inWindow = dated.filter(row => row.at >= after)
	if (inWindow.length === 1) return { grantId: inWindow[0]?.id ?? "", kind: "landed" }
	if (inWindow.length > 1) return { kind: "ambiguous" }
	return { kind: "absent" }
}

/** Name the resulting transaction, so the org's books say why the money moved. */
export async function memoTransaction(transactionId: string, memo: string): Promise<void> {
	const slug = process.env.HCB_ORG_SLUG
	if (!slug) throw new HttpError("NOT_CONFIGURED", "HCB_ORG_SLUG is not set")
	const res = await hcbFetch(
		`/api/v4/organizations/${encodeURIComponent(slug)}/transactions/${encodeURIComponent(transactionId)}`,
		{
			body: JSON.stringify({ memo }),
			headers: { "content-type": "application/json" },
			method: "PUT",
		},
	)
	if (!res.ok) throw new HttpError("INTERNAL", `HCB memo update failed (${res.status})`)
}
