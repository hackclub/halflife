import "server-only"
import { z } from "zod"
import { describeError } from "@/lib/errors"
import { fetchWithRetry } from "@/lib/fetch-retry"
import { oauthAccessToken } from "@/lib/oauth-token"
import { encryptPII, isPiiConfigured } from "@/lib/pii"
import db from "@/lib/prisma8"
import { redactForLog } from "@/lib/redact"
import { escapeLikePattern } from "@/lib/text"
import { isRecord } from "@/lib/unknown"

/**
 * Everything this app learns from Hack Club Auth, and the one way it is read.
 *
 * HCA answers in two places, and which fields each carries depends on the scopes the app is granted. The OIDC userinfo endpoint has the standard claims only when their standard scopes are granted; Half Life's app is given `basic_info` instead of `email`, and under it the email, verification status and addresses live on HCA's own `/api/v1/me` identity – which is where Stasis reads them too. So both are asked, and each field is taken from whichever has it.
 *
 * Why the fields are written here rather than by better-auth's `mapProfileToUser`: they are declared `input: false`, so a participant cannot set `verificationStatus` to "verified" on themselves through update-user – and better-auth 1.7 applies that same rule to a provider's profile, silently dropping every one of them at sign-up. The protection has to stay, so the server writes them from HCA's own answer.
 *
 * It runs at every sign-in, and again at submit, so a status that changed since (most often "pending" becoming "verified") and the address a grant ships to are always current.
 */

export const PULL_PII = process.env.PULL_HCA_PII === "true" && isPiiConfigured()

const DISCOVERY_URL = process.env.HCA_DISCOVERY_URL ?? "https://auth.hackclub.com/.well-known/openid-configuration"
const ME_URL = process.env.HCA_ME_URL ?? "https://auth.hackclub.com/api/v1/me"

const TIMEOUT_MS = 10_000

export interface HcaAddress {
	city: string | null
	country: string | null
	line1: string | null
	line2: string | null
	state: string | null
	zip: string | null
}

/** One HCA identity, whichever endpoint each field came from. */
export interface HcaIdentity {
	address: HcaAddress | null
	/**
	 * Whether HCA actually answered about the address. True for an address, and true for an empty `addresses` list –
	 * which is HCA saying this identity has none. False when neither endpoint said anything, which is an outage or a
	 * missing scope and must not be read as the maker deleting their address.
	 */
	addressKnown: boolean
	birthdate: string | null
	email: string | null
	emailVerified: boolean
	image: string | null
	/** "first last" – the string the sinks that need a whole person keep. */
	name: string | null
	/**
	 * HCA's `nickname` claim under `profile`: what they go by. This is the name the site shows; see lib/display-name for the rule and its fallback.
	 */
	nickname: string | null
	/**
	 * The phone number on the account, as HCA stores it (E.164). It rides on `basic_info` on `/api/v1/me`, which the app already requests, or on the OIDC `phone` claim when that scope is granted.
	 */
	phone: string | null
	slackId: string | null
	/** The OIDC subject – what the account row is keyed on. */
	sub: string | null
	verificationStatus: string | null
}

/**
 * HCA's OIDC endpoints, resolved once and kept.
 *
 * Read from the discovery document when it answers, because that is the only authority on where HCA's endpoints live. But HCA sits behind Cloudflare and rate-limits its own discovery and docs endpoints (`429`, `retry-after: 300`), and better-auth fetches discovery EXACTLY ONCE at startup: a 429 in that instant used to register no `hca` provider at all, and every later sign-in failed with "Provider not found". It also broke this module's own `userinfoUrl`, which threw on the same fetch.
 *
 * So the document is wanted but never depended on. When it answers, it is used; when it does not, the endpoints fall back to HCA's published, stable routes – the same paths its `auth` app mounts (`/oauth/authorize`, `/oauth/token` from Doorkeeper, `/oauth/userinfo` and `/oauth/discovery/keys` from doorkeeper-openid_connect). These are what the discovery document returns, so the fallback is not a guess about a different service; it is the same answer with the network taken out of the path. `userinfo_endpoint` and `issuer` default to the base, and `HCA_*` env overrides win if a deployment needs a different host.
 */
export interface HcaEndpoints {
	authorizationUrl: string
	/** Whether discovery answered; false means the static fallback was used. */
	discovered: boolean
	issuer: string
	jwksUrl: string
	tokenUrl: string
	userinfoUrl: string
}

let endpointsPromise: Promise<HcaEndpoints> | null = null

export function hcaEndpoints(): Promise<HcaEndpoints> {
	endpointsPromise ??= resolveHcaEndpoints()
	return endpointsPromise
}

async function resolveHcaEndpoints(): Promise<HcaEndpoints> {
	const staticEndpoints: HcaEndpoints = {
		authorizationUrl: process.env.HCA_AUTHORIZATION_URL ?? "https://auth.hackclub.com/oauth/authorize",
		discovered: false,
		issuer: process.env.HCA_ISSUER ?? "https://auth.hackclub.com",
		jwksUrl: process.env.HCA_JWKS_URL ?? "https://auth.hackclub.com/oauth/discovery/keys",
		tokenUrl: process.env.HCA_TOKEN_URL ?? "https://auth.hackclub.com/oauth/token",
		userinfoUrl: process.env.HCA_USERINFO_URL ?? "https://auth.hackclub.com/oauth/userinfo",
	}
	try {
		const res = await fetchWithRetry(DISCOVERY_URL, { retries: 2, signal: AbortSignal.timeout(TIMEOUT_MS) })
		if (!res.ok) {
			console.warn(`[hca] discovery returned ${res.status}; using the built-in endpoints`)
			return staticEndpoints
		}
		const parsed = DiscoveryBody.safeParse(await res.json())
		const config = parsed.success ? parsed.data : {}
		return {
			// Each field falls back on its own, so a partial document still helps.
			authorizationUrl: config.authorization_endpoint ?? staticEndpoints.authorizationUrl,
			discovered: true,
			issuer: config.issuer ?? staticEndpoints.issuer,
			jwksUrl: config.jwks_uri ?? staticEndpoints.jwksUrl,
			tokenUrl: config.token_endpoint ?? staticEndpoints.tokenUrl,
			userinfoUrl: config.userinfo_endpoint ?? staticEndpoints.userinfoUrl,
		}
	} catch (err) {
		console.warn(`[hca] discovery fetch failed; using the built-in endpoints: ${describeError(err)}`)
		return staticEndpoints
	}
}

async function userinfoUrl(): Promise<string> {
	return (await hcaEndpoints()).userinfoUrl
}

async function getJson(url: string, accessToken: string): Promise<{ [_: string]: unknown } | null> {
	try {
		// Retried, like the forges' identity calls (lib/fetch-retry). A dropped packet here used to abort the OAuth callback with a raw TimeoutError.
		const res = await fetchWithRetry(url, {
			cache: "no-store",
			headers: { Authorization: `Bearer ${accessToken}` },
			signal: AbortSignal.timeout(TIMEOUT_MS),
		})
		if (!res.ok) {
			console.warn(`[hca] ${url} returned ${res.status}`)
			return null
		}
		const body: unknown = await res.json()
		return isRecord(body) ? body : null
	} catch (err) {
		console.warn(`[hca] ${url} failed: ${describeError(err)}`)
		return null
	}
}

const str = (v: unknown): string | null => (typeof v === "string" && v.trim() ? v.trim() : null)

/** The OIDC discovery document's endpoints. Unknown keys are ignored, and each field is optional so a partial document still helps. */
const DiscoveryBody = z.object({
	authorization_endpoint: z.string().optional(),
	issuer: z.string().optional(),
	jwks_uri: z.string().optional(),
	token_endpoint: z.string().optional(),
	userinfo_endpoint: z.string().optional(),
})

/** The address to ship to: the one marked primary, else the first. `known` says whether HCA answered at all. */
function addressFrom(
	me: { [_: string]: unknown } | null,
	userinfo: { [_: string]: unknown } | null,
): { address: HcaAddress | null; known: boolean } {
	const list = Array.isArray(me?.addresses) ? me.addresses.filter(isRecord) : null
	const a = list?.find(x => x.primary === true) ?? list?.[0]
	if (a)
		return {
			address: {
				city: str(a.city),
				country: str(a.country),
				line1: str(a.line_1),
				line2: str(a.line_2),
				state: str(a.state),
				zip: str(a.postal_code),
			},
			known: true,
		}

	// An `addresses` list that is present but empty is HCA saying this identity has none, not that it did not answer.
	if (list !== null) return { address: null, known: true }

	// The standard OIDC claim, when the `address` scope puts it there instead.
	const o = userinfo?.address
	if (isRecord(o)) {
		const [line1, ...more] = (str(o.street_address) ?? "").split(/\r?\n/)
		return {
			address: {
				city: str(o.locality),
				country: str(o.country),
				line1: str(line1),
				line2: str(more.join(", ")),
				state: str(o.region),
				zip: str(o.postal_code),
			},
			known: true,
		}
	}
	return { address: null, known: false }
}

/** Read one person's identity from HCA with their access token. */
export async function fetchHcaIdentity(accessToken: string): Promise<HcaIdentity> {
	const userinfoEndpoint = await userinfoUrl()
	const [userinfo, meBody] = await Promise.all([getJson(userinfoEndpoint, accessToken), getJson(ME_URL, accessToken)])
	const identity = meBody?.identity
	const me = isRecord(identity) ? identity : meBody

	const email = str(userinfo?.email) ?? str(me?.primary_email)
	const name =
		str(userinfo?.name) ?? ([str(userinfo?.given_name), str(userinfo?.family_name)].filter(Boolean).join(" ") || null)
	const address = addressFrom(me, userinfo)

	return {
		address: address.address,
		addressKnown: address.known,
		birthdate: str(userinfo?.birthdate) ?? str(me?.birthday),
		email,
		// HCA signs people in by emailing them a code, so the address it holds is one they have proven they read. The explicit claim wins when present.
		emailVerified: typeof userinfo?.email_verified === "boolean" ? userinfo.email_verified : email !== null,
		image: str(userinfo?.picture),
		name,
		// The `profile` scope's nickname claim. HCA answers it from its own name field, and `/api/v1/me` carries no equivalent, so unlike the others there is no second endpoint to fall back to – a missing one leaves null and the display falls back to `name`.
		nickname: str(userinfo?.nickname),
		phone: str(userinfo?.phone_number) ?? str(me?.phone_number),
		slackId: str(userinfo?.slack_id) ?? str(me?.slack_id),
		sub: str(userinfo?.sub) ?? str(me?.id),
		verificationStatus: str(userinfo?.verification_status) ?? str(me?.verification_status),
	}
}

/**
 * The PII fields, encrypted, when this deployment is set up to keep them.
 *
 * All six address columns are written together. Only emitting the fields HCA happened to return left the previous
 * line 2 or state in place when an address changed, and Airtable then shipped a label combining two addresses. A
 * missing part is written as null, and an HCA answer that says there is no address clears all six; an answer that
 * says nothing about one leaves the stored copy alone, because an outage is not a maker deleting their address.
 */
export function encryptedFieldsFrom(identity: HcaIdentity): { [_: string]: string | null } {
	if (!PULL_PII) return {}
	const out: { [_: string]: string | null } = {}
	const a = identity.address
	if (a) {
		out.encryptedAddressStreet = a.line1 ? encryptPII(a.line1) : null
		out.encryptedAddressLine2 = a.line2 ? encryptPII(a.line2) : null
		out.encryptedAddressCity = a.city ? encryptPII(a.city) : null
		out.encryptedAddressState = a.state ? encryptPII(a.state) : null
		out.encryptedAddressZip = a.zip ? encryptPII(a.zip) : null
		out.encryptedAddressCountry = a.country ? encryptPII(a.country) : null
	} else if (identity.addressKnown) {
		out.encryptedAddressStreet = null
		out.encryptedAddressLine2 = null
		out.encryptedAddressCity = null
		out.encryptedAddressState = null
		out.encryptedAddressZip = null
		out.encryptedAddressCountry = null
	}
	if (identity.birthdate) out.encryptedBirthday = encryptPII(identity.birthdate)
	// HCA answered without a number, so one removed from the account is cleared too. An outage leaves the stored copy alone, as it does for the address.
	if (identity.phone) out.encryptedPhone = encryptPII(identity.phone)
	else if (identity.sub) out.encryptedPhone = null
	return out
}

/**
 * Adopt HCA's proof of an address onto a pre-existing local user, so that better-auth's implicit account linking can attach the HCA identity.
 *
 * better-auth refuses to link an incoming OAuth identity to a local user that is not already `emailVerified` (`account.accountLinking.requireLocalEmailVerified` defaults true). That gate guards against somebody pre-registering an unverified account at a victim's address – but in this app nobody can pre-register a Half Life user: the only unverified, account-less rows are made by staff imports (the Airtable warm-up import and the Stasis import). A participant created that way therefore dead-ends at `account_not_linked` on their first Hack Club sign-in, with no way in.
 *
 * When HCA itself reports the address verified, that is the same ownership proof better-auth would accept, so it is copied onto the matching row and the normal signing-in path completes. An unverified claim changes nothing: it must not become a way into a pre-created account.
 *
 * Two conditions keep this from becoming a way to re-verify an address a human typed into the admin panel onto somebody else's account:
 *
 * (a) The address is matched case-insensitively (like better-auth's own `findUserByEmail`), so the repaired row is the one it will look up next.
 * (b) A row that already has a linked `Account` is left alone: a typed address only ever sits on a staff-import row that has not signed in yet. Adoption only ever repairs those account-less rows.
 *
 * Returns whether a row was changed, so the caller can say so in the log.
 */
export async function adoptHcaVerifiedEmail(email: string, emailVerified: boolean): Promise<boolean> {
	if (!emailVerified) return false
	const user = await db.orm.public.User.where(candidate => candidate.email.ilike(escapeLikePattern(email)))
		.select("emailVerified", "id")
		.first()
	if (!user || user.emailVerified) return false
	// An already-linked account proves its own ownership; adopting onto it would let an admin-typed address be re-verified, so only account-less (staff-import) rows are repaired here.
	const { count: accountCount } = await db.orm.public.Account.where({ userId: user.id }).aggregate(a => ({
		count: a.count(),
	}))
	if (accountCount > 0) return false
	await db.orm.public.User.where({ id: user.id }).updateFirst({ emailVerified: true })
	return true
}

/**
 * The id of another row that already holds this address, compared the way better-auth compares it when it looks someone up.
 *
 * `User.email` is unique exactly as stored, not case-insensitively, so the same address in another spelling is a second legal row until something tries to write the lowercased form over it.
 */
async function emailHeldByAnother(email: string, userId: string): Promise<string | null> {
	const other = await db.orm.public.User.where(user => user.email.ilike(escapeLikePattern(email)))
		.where(user => user.id.neq(userId))
		.select("id")
		.first()
	return other?.id ?? null
}

/**
 * Read this user's profile from HCA and store what we keep of it.
 *
 * Resolves to the verification status HCA reported, or null if HCA could not be asked (no linked account, a token that will not refresh, HCA down). Never throws: a sign-in or a submit must not fail because this could not run.
 *
 * `profile: true` is the sign-in sync: it also writes the fields better-auth's `overrideUserInfo` used to copy from the provider (name, image and email), because that copy runs before there is a user id to compare against and an address HCA moved to one another local row already holds made the whole callback fail on `user_email_key`. Here the collision is something we can see and step around.
 */
export async function syncHcaProfile(userId: string, { profile = false } = {}): Promise<string | null> {
	try {
		const account = await db.orm.public.Account.where({ providerId: "hca", userId }).select("id").first()
		if (!account) return null
		// Refreshes the token first if it has expired. No request headers, so better-auth takes this as the trusted server-side call it is.
		const accessToken = await oauthAccessToken(account.id, userId)
		if (!accessToken) return null

		// The verification status belongs to the ONE hca account bound at sign-up (see lib/auth's link/unlink guards). A user with two hca rows is a laundering attempt in progress or a legacy double-link: the status from either token proves nothing about the user, so it is never upgraded here. Downgrades still apply – a non-verified answer clears nothing by itself, but it must not mint verified either.
		const { count: hcaCount } = await db.orm.public.Account.where({ providerId: "hca", userId }).aggregate(a => ({
			count: a.count(),
		}))
		const singleHcaAccount = hcaCount === 1
		if (!singleHcaAccount)
			console.warn(`[hca] ${userId} holds ${hcaCount} hca accounts; verification status not upgraded`)

		const identity = await fetchHcaIdentity(accessToken)

		const current = profile
			? await db.orm.public.User.whereUnique({ id: userId }).select("email", "emailVerified").first()
			: null
		const email = profile ? (identity.email?.toLowerCase() ?? null) : null
		const emailChanged = email !== null && email !== current?.email.toLowerCase()
		const emailHolder = email !== null && emailChanged ? await emailHeldByAnother(email, userId) : null
		if (email !== null && emailHolder)
			console.warn(`[hca] ${redactForLog(email)} for ${userId} not stored: account ${emailHolder} already holds it`)

		let emailData: { email?: string; emailVerified?: boolean } = {}
		if (email !== null && !emailHolder)
			emailData = emailChanged
				? { email, emailVerified: identity.emailVerified }
				: identity.emailVerified && !current?.emailVerified
					? { emailVerified: true }
					: {}

		await db.orm.public.User.where({ id: userId }).updateFirst({
			// Only what HCA actually said: a missing field leaves the stored value. Verified is only ever written when exactly one hca account is bound – see above.
			...(identity.verificationStatus === "verified" && !singleHcaAccount
				? {}
				: identity.verificationStatus
					? { verificationStatus: identity.verificationStatus }
					: {}),
			// The name the site shows, alongside `name` rather than instead of it: better-auth's own mapping cannot carry this (see the header), and the Airtable rows, Ari and the export still need the full name they split into first and last. See lib/display-name.
			...(identity.nickname ? { displayName: identity.nickname } : {}),
			...(profile && identity.name ? { name: identity.name } : {}),
			...(profile && identity.image ? { image: identity.image } : {}),
			...emailData,
			...encryptedFieldsFrom(identity),
		})
		// Apart, because slackId is unique: a clash with another row must not cost this user their verification status.
		if (identity.slackId)
			await db.orm.public.User.where({ id: userId })
				.updateFirst({ slackId: identity.slackId })
				.catch(err => console.warn(`[hca] slack id for ${userId} not stored: ${describeError(err)}`))

		return identity.verificationStatus
	} catch (err) {
		console.warn(`[hca] profile sync for ${userId} failed: ${describeError(err)}`)
		return null
	}
}

/**
 * This account's verification status as HCA reports it now, or null when HCA cannot be asked.
 *
 * Where `isIdentityVerified` stops at a stored yes, this always asks: the admin user page shows the word itself, so a status HCA has since withdrawn must stop reading as verified there. It writes what it hears, so the rest of the app sees the same answer.
 */
export function verificationStatusFromHca(userId: string): Promise<string | null> {
	if (process.env.SKIP_YSWS_VERIFICATION_CHECK === "true") return Promise.resolve("verified")
	return syncHcaProfile(userId)
}

/**
 * Whether this account has cleared Hack Club Auth's identity check, asking HCA again when the stored answer is not yes.
 *
 * The stored status is from the last sign-in, so someone who verified since is verified now rather than turned away for a stale `pending`. HCA is only asked when the answer would otherwise be a refusal, so a verified account costs no extra call. `syncHcaProfile` never throws and resolves to null when HCA cannot be asked, so an outage degrades to the last known status rather than failing the action that asked.
 */
export async function isIdentityVerified(userId: string): Promise<boolean> {
	if (process.env.SKIP_YSWS_VERIFICATION_CHECK === "true") return true
	const user = await db.orm.public.User.whereUnique({ id: userId }).select("verificationStatus").first()
	if (user?.verificationStatus === "verified") return true
	return (await syncHcaProfile(userId)) === "verified"
}
