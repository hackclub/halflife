import "server-only"
import { cimd } from "@better-auth/cimd"
import { fetchClientMetadataResource } from "@better-auth/cimd/node"
import { kyselyAdapter } from "@better-auth/kysely-adapter"
import { mcp } from "@better-auth/mcp"
import { betterAuth } from "better-auth"
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api"
import { genericOAuth, jwt } from "better-auth/plugins"
import { z } from "zod"
import { bufferRsvpForUser } from "@/lib/airtable/rsvp"
import { markLogin } from "@/lib/analytics"
import authDb from "@/lib/auth-db"
import { trustsCfConnectingIp } from "@/lib/client-ip"
import { Role } from "@/lib/enums"
import { fetchWithRetry } from "@/lib/fetch-retry"
import { FORGES } from "@/lib/forge"
import { adoptHcaVerifiedEmail, fetchHcaIdentity, PULL_PII, syncHcaProfile } from "@/lib/hca-profile"
import { LAPSE_API_BASE } from "@/lib/lapse-config"
import { registerOauthTokenSource } from "@/lib/oauth-token"
import { isLoopbackHostname, publicHosts as publicHostList } from "@/lib/origin"
import db from "@/lib/prisma8"
import { redactForLog } from "@/lib/redact"
import { formatDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

/**
 * One log argument as a single scrubbed line, for better-auth's logger.
 *
 * An Error prints as its name, message and cause: printed whole it dumps its stack and every property, and a refused database connection is a stack of identical `[cause]` lines. An object carrying a message (better-auth's API errors) prints as that message. Anything else is compact JSON, so an upstream response stays on one line too. Upstream provider errors can echo request fields, so every line is scrubbed of emails and tokens before it reaches the logs (L10).
 */
function logArgText(arg: unknown): string {
	if (arg instanceof Error) {
		const cause = arg.cause instanceof Error ? `: ${arg.cause.message}` : ""
		return redactForLog(`${arg.name}: ${arg.message}${cause}`)
	}
	if (typeof arg === "string") return redactForLog(arg)
	if (isRecord(arg) && typeof arg.message === "string") return redactForLog(arg.message)
	try {
		return redactForLog(JSON.stringify(arg) ?? String(arg))
	} catch {
		return "[unprintable]"
	}
}

// Exactly the scopes enabled on Half Life's HCA app. HCA refuses the whole sign-in ("The requested scope is invalid") if any one is not, so this list has to match the app's settings, not HCA's docs. `basic_info` carries name and verification_status; `email` is asked for on its own so the standard `email_verified` claim comes with it, which the superadmin bootstrap below trusts. Asking for `verification_status` by name is refused.
const hcaScopes = ["openid", "profile", "email", "basic_info", "slack_id"]
if (PULL_PII) hcaScopes.push("address", "birthdate")

/**
 * The scopes each forge's OAuth app needs, read from the one registry that describes them (lib/forge). Duplicated nowhere: a change there is what the picker and the link button promise, because they read the same field.
 */
const githubScopes = [...FORGES.github.scopes]
const gitlabScopes = [...FORGES.gitlab.scopes]

/**
 * A forge is link-only: GitHub and GitLab here are not identities we create accounts from, they are authorisation to push to one repository, granted by someone we already know. Making either a sign-in provider would mean it proved an email for an account HCA is supposed to be the sole source of.
 */

/**
 * The email a link-only provider reports: unique per identity, and on the reserved .invalid TLD, so it can never equal a real user's address. See `trustedProviders` for why that matters.
 */
function linkOnlyEmail(provider: "hackatime" | "lapse" | "github" | "gitlab", id: string): string {
	return `${provider}-${id.replaceAll(/[^A-Za-z0-9_-]/g, "")}@link.invalid`
}

/**
 * The identity payloads the link-only providers return. Parsed, because the id in each decides which account a link lands on.
 *
 * Hackatime sends `null`, not an omitted key, for an identity it has no value for: an account with no GitHub or Slack connected answers `{"github_username": null, "slack_id": null}`. `.optional()` accepts only `undefined`, so those fields are `.nullish()`, and the name falls back to the id.
 */
const HackatimeMeBody = z.object({
	emails: z.array(z.string()).nullish(),
	github_username: z.string().nullish(),
	id: z.union([z.number(), z.string()]),
	slack_id: z.string().nullish(),
})
const LapseMeBody = z.object({
	data: z
		.object({
			user: z
				.object({
					displayName: z.string(),
					handle: z.string(),
					id: z.string(),
					profilePictureUrl: z.string().nullish(),
				})
				.nullable(),
		})
		.optional(),
	ok: z.boolean(),
})
const GitHubUserBody = z.object({
	avatar_url: z.string().nullish(),
	id: z.number(),
	login: z.string(),
	name: z.string().nullish(),
})
const GitLabUserBody = z.object({
	avatar_url: z.string().nullish(),
	id: z.number(),
	name: z.string().nullish(),
	username: z.string(),
})

/**
 * The hosts that front a deployed instance. `halflife.hackclub.com` is the one users are sent to, and `half-life.k.hackclub.dev` is the Orchard ingress in the runbook – so whichever one a request arrives on, it signs in against that host.
 *
 * An exact list, never a wildcard over a shared domain. `*.k.hackclub.dev` is a wildcard many unrelated projects sit behind, so anyone who controls any subdomain there could name a host this deployment would then trust – and a trusted host is one a sign-in and a redirect may point at. `APP_PUBLIC_HOSTS` carries the list, so a deployment reached on another name is a configuration change rather than a code change, and lib/origin.ts reads the same list for the redirect resolver.
 */
const publicHosts = publicHostList()
const canonicalUrl = "https://halflife.hackclub.com"
const devUrl = "http://localhost:3000"

/** Is this URL a laptop's own (`next dev`, or `next start` after a local build)? */
function isLoopbackURL(url: string | undefined): boolean {
	if (!url) return false
	try {
		const { hostname } = new URL(url)
		return isLoopbackHostname(hostname)
	} catch {
		return false
	}
}

const configuredUrl = process.env.BETTER_AUTH_URL
/**
 * Where a request signs in from when it names no host we recognise. A deployed process uses the canonical origin, NOT `BETTER_AUTH_URL`, which can still name the hostname an earlier deploy used – the stale value that broke sign-in on halflife.hackclub.com is exactly that. A laptop keeps its own.
 */
const baseURLFallback =
	process.env.NODE_ENV === "production" && !isLoopbackURL(configuredUrl) ? canonicalUrl : (configuredUrl ?? devUrl)

/**
 * The MCP endpoint's address: the `resource` an MCP client names and the `aud` its access tokens carry. Matches the origin the rest of auth signs in from, so local development can use its loopback address.
 */
export const mcpResource = `${baseURLFallback}/api/mcp`

/** The issuer an access token for that endpoint carries as `iss`: the auth handler's base, as the sign-in server reports it. */
export const mcpIssuer = `${baseURLFallback}/api/auth`

export const auth = betterAuth({
	account: {
		accountLinking: {
			// A participant's Hackatime signup email rarely matches their HCA email. Without this, better-auth's link flow aborts with email_doesn't_match and the account is never created – and because the auth handler swallows the error into a dashboard redirect, it looks like the button simply did nothing. This only affects the explicit linkSocial path, where the actor already holds the target session.
			allowDifferentEmails: true,
			enabled: true,
			// Trust does two things in better-auth, and only one of them is wanted.
			//
			// 1. It lets the explicit link flow (linkSocial, from a signed-in session) attach the identity at all. Without it, a provider that reports emailVerified: false is refused with "untrusted provider", which is what broke Sign in with Lapse and Link Hackatime.
			// 2. It lets a sign-in through that provider attach itself to an EXISTING user whose email matches. For a provider that does not prove email ownership that is an account takeover: register Hackatime under someone else's address, sign in, become them.
			//
			// Hackatime and Lapse are trusted for (1) and defused for (2): their getUserInfo reports a per-identity address on the reserved .invalid TLD (linkOnlyEmail, above) that no real user can hold, so the email match in (2) can never find anyone. Nothing reads those addresses – a user's email comes from HCA, and Account rows store no email.
			trustedProviders: ["hca", "hackatime", "lapse", "github", "gitlab"],
		},
		// Forge tokens (GitHub `repo`, GitLab `api` – write access to people's repositories) are encrypted at rest with BETTER_AUTH_SECRET. Plaintext rows written before this stay readable (better-auth leaves non-encrypted values alone, and encrypts on the next refresh/write). Read a token through `auth.api.getAccessToken` (lib/oauth-token), never from `Account.accessToken` directly: that value is ciphertext once encrypted.
		encryptOAuthTokens: true,
	},

	// The ingress terminates TLS and forwards the public host in `x-forwarded-host`. Trusting it for base URL resolution is what makes the previous block see `halflife.hackclub.com` rather than the pod's own address; a forged value cannot point anywhere outside `allowedHosts`.
	//
	// `ipAddress.ipAddressHeaders` is a separate concern and is NOT covered by `trustedProxyHeaders`: that option only affects base-URL/host resolution. The rate limiter resolves the client address on its own, and by default reads only `x-forwarded-for` – which, behind the ingress, carries more than one hop, so better-auth refuses it and falls back to a single shared `no-trusted-ip|/sign-in/social` bucket (3 requests per 10s for the whole site, which is what made ordinary sign-ins return 429). Cloudflare overwrites `cf-connecting-ip` and the ingress sets `x-real-ip`, both single values, so listing them first gives each person their own bucket. The same chain `clientIp` in lib/site/signups.ts reads.
	advanced: {
		ipAddress: {
			ipAddressHeaders: trustsCfConnectingIp()
				? ["cf-connecting-ip", "x-real-ip", "x-forwarded-for"]
				: ["x-real-ip", "x-forwarded-for"],
		},
		trustedProxyHeaders: true,
	},

	// better-auth validates every credentialed request's Origin against the origin of its base URL, so pinning `baseURL` to a single hostname refuses sign-ins that arrive on any other one with INVALID_ORIGIN – logged as "Invalid origin: https://halflife.hackclub.com" – long before the OAuth flow starts, which the landing page's login mark reports as "try again". Resolve the host per request instead, for the hosts we know.
	//
	// `protocol: "https"`: TLS terminates at the ingress, so the request the pod sees still arrives as plain http, and the resolved URL must not.
	baseURL: {
		allowedHosts: publicHosts,
		fallback: baseURLFallback,
		protocol: "https",
	},

	database: kyselyAdapter(authDb, { type: "postgres" }),

	databaseHooks: {
		account: {
			create: {
				after: async account => {
					// Denormalise the Hackatime id onto User so hour lookups are one query.
					if (account.providerId === "hackatime")
						await db.orm.public.User.where({ id: account.userId })
							.updateFirst({ hackatimeUserId: account.accountId })
							.catch(err => console.error("[auth] hackatime id copy failed:", err))
				},
				// An HCA identity is the account itself: it is bound at sign-up and never changed after. A signed-in user who links a second, already-verified person's HCA account would inherit their verification status (syncHcaProfile copies it over), then keep it after unlinking – passing one identity check to any number of accounts. So an hca account may only ever be the user's FIRST account (the sign-up itself, including the staff-import adoption path where the row exists but has no accounts yet). Every other provider stays linkable.
				before: async account => {
					if (account.providerId !== "hca") return
					try {
						const { count } = await db.orm.public.Account.where({ userId: account.userId }).aggregate(a => ({
							count: a.count(),
						}))
						if (count > 0) {
							console.warn(`[auth] refused second hca link for ${redactForLog(account.userId)}`)
							return false
						}
					} catch (err) {
						// Fail closed: a link we could not vet is a link refused, while the sign-up path (zero accounts) is unaffected by a transient failure only if the count query itself fails – which also refuses, and the user retries.
						console.error("[auth] hca link vetting failed:", err)
						return false
					}
				},
			},
			delete: {
				// Unlinking Hackatime withdraws the authorisation that id was stored under. Leaving it behind kept fetching that account's hours after the person disconnected it, so clear it – but only while it still names this account, so a re-link under a different Hackatime account is not undone.
				after: async account => {
					const row = account as { accountId?: string; providerId?: string; userId?: string }
					if (row.providerId !== "hackatime" || !row.userId || !row.accountId) return
					await db.orm.public.User.where({ id: row.userId })
						.where(user => user.hackatimeUserId.eq(row.accountId ?? ""))
						.updateAndCount({ hackatimeUserId: null })
						.catch(err => console.error("[auth] hackatime id clear failed:", err))
				},
				// The counterpart: unlinking HCA must not be a way to launder the verification status onto another account. The HCA identity stays bound for the life of the user; nothing legitimate unlinks it (sign-in needs it, and syncHcaProfile no-ops without it).
				before: account => {
					if ((account as { providerId?: string }).providerId === "hca") {
						console.warn(
							`[auth] refused hca unlink for ${redactForLog((account as { userId?: string }).userId ?? "?")}`,
						)
						return Promise.resolve(false)
					}
					return Promise.resolve()
				},
			},
		},
		session: {
			create: {
				// Every sign-in re-reads the HCA profile, so a status that changed since the last one – most often "pending" becoming "verified" – is current, and so the name, image and address better-auth no longer overrides are kept up to date. Not awaited: signing in must not wait on, or fail with, HCA.
				after: session => {
					void syncHcaProfile(session.userId, { profile: true })
					void markLogin(session.userId)
					return Promise.resolve()
				},
				// A banned member cannot sign in: the session rows are already gone, and a new one must never appear. The throw carries its own code so the callback route can send them to /banned rather than to better-auth's bare error page; anything that stops the lookup completing is a sign-in refused as well (fail closed).
				before: async session => {
					try {
						const user = await db.orm.public.User.whereUnique({ id: session.userId }).select("bannedAt").first()
						if (user?.bannedAt) {
							console.warn(`[auth] refused sign-in for banned account ${redactForLog(session.userId)}`)
							throw new APIError("FORBIDDEN", {
								code: "ACCOUNT_BANNED",
								message: "This account has been banned",
							})
						}
					} catch (err) {
						if (isAPIError(err)) throw err
						// Fail closed, the same stance the hca-account link takes: a vetting we cannot complete is a sign-in refused.
						console.error("[auth] ban vetting failed:", err)
						return false
					}
				},
			},
		},
		user: {
			create: {
				after: async user => {
					// No project rows here: each is created when its week's "create a project" checkpoint is opened (lib/provisioning).

					await db.orm.public.User.where({ id: user.id })
						.updateFirst({ joinedProgramAt: formatDbTimestamp(new Date()) })
						.catch(err => console.error("[auth] joinedProgramAt write failed:", err))

					// Buffered, never a synchronous Airtable call: a signup must not fail because a third party is rate-limiting us.
					if (user.email)
						await bufferRsvpForUser(user.id, user.email, user.name ?? null).catch(err =>
							console.error("[auth] bufferRsvpForUser failed:", err),
						)

					// The only way to get a first admin into a fresh database without shell access to production.
					//
					// Gated on emailVerified, which only the identity provider can set: HCA passes through the OIDC email_verified claim, and every other provider we configure reports false. Without that check, anyone who claims a superadmin address on a provider that does not verify email would be granted ADMIN the moment they first signed in.
					const superadmins = (process.env.SUPERADMIN_EMAILS ?? "")
						.split(",")
						.map(s => s.trim().toLowerCase())
						.filter(Boolean)
					if (user.emailVerified && user.email && superadmins.includes(user.email.toLowerCase()))
						try {
							await db.orm.public.UserRole.createAll(
								[{ grantedBy: "SUPERADMIN_EMAILS", role: Role.ADMIN, userId: user.id }],
								{ onConflict: "skip" },
							)
						} catch (err) {
							console.error("[auth] superadmin grant failed:", err)
						}
				},
			},
		},
	},
	// Token-disclosing and profile-writing endpoints the client never needs.
	//
	// `/update-user` lets any signed-in user set their own name and avatar to an arbitrary external URL – an IP-logging pixel on a platform for minors, served from our own pages. Names and avatars come from HCA via syncHcaProfile instead, and nothing in the client calls this.
	// `/get-access-token` and `/refresh-token` hand the caller's own GitHub/GitLab tokens (write access to their repos) to the browser. All forge writes run server-side through `auth.api.getAccessToken`, so nothing browser-side needs them.
	disabledPaths: ["/get-access-token", "/refresh-token", "/update-user", "/token"],
	// Rejects a caller-supplied OIDC idToken on the social sign-in/link paths.
	//
	// better-auth's /sign-in/social accepts a Hack Club Auth login token pasted in by the caller (idToken) and verifies it, but then resolves the identity from a separately supplied access token – with nothing checking the two belong to the same person, and replay protection only when the caller opts in. An attacker could send their own valid login token plus a victim's access token and get a session as the victim. The app's HCA flow never sends an idToken (browser redirect/code exchange), so anything carrying one is rejected here.
	//
	// The scopes cap is defence in depth for GHSA-mrhx-c7xc-m3w5 (zod 4.6.5, via better-auth): a huge scopes array builds an enormous validation error message (~670 MB from a 2 MB request). Bodies over 1 MB are refused before they are parsed for the same reason.
	hooks: {
		// Not async, as nothing here awaits: a throw still reaches better-auth as a rejection, because the middleware wrapper awaits this inside its own try.
		before: createAuthMiddleware(ctx => {
			if (ctx.path !== "/sign-in/social" && ctx.path !== "/link-social") return Promise.resolve()
			const body: unknown = ctx.body
			// Only Hack Club Auth creates an identity. `disableSignUp` on the link-only providers stops a *new* user, but it does not stop a sign-in to an account that is already linked: better-auth resolves the provider identity to the stored account row and hands back that user's session whenever its owner completes the provider's flow. An admin is then only as safe as their weakest linked account – Hackatime, Lapse, GitHub or GitLab can each be used to sign in as whoever linked it. Linking stays allowed, because a link is started from a session that already exists.
			if (ctx.path === "/sign-in/social" && !(isRecord(body) && body.provider === "hca"))
				throw new APIError("FORBIDDEN", { message: "Only Hack Club Auth can sign in" })
			const idToken = isRecord(body) ? body.idToken : undefined
			const scopes = isRecord(body) ? body.scopes : undefined
			if (idToken) throw new APIError("FORBIDDEN", { message: "idToken is not accepted" })
			if (Array.isArray(scopes) && scopes.length > 50) throw new APIError("BAD_REQUEST", { message: "Too many scopes" })
			// Cheap size guard before validation: stringify cost is bounded because the runtime has already buffered the body, and refusing here avoids building the giant zod error that is the OOM vector.
			try {
				const size = JSON.stringify(ctx.body ?? {}).length
				if (size > 1_000_000) throw new APIError("PAYLOAD_TOO_LARGE", { message: "Request body too large" })
			} catch (err) {
				if (err instanceof APIError) throw err
			}
			return Promise.resolve()
		}),
	},

	// better-auth's OAuth state is single-use, so a callback delivered twice logs "Failed to parse state ... verification not found" on the second delivery even when the first one signed the user in. The callback route already turns that duplicate into a normal redirect (see app/api/auth/[...all]/route.ts), so logging it as an error only buried the failures that matter. Surface it as one info line and pass everything else through unchanged. `state_security_mismatch` is deliberately NOT caught: a state cookie that does not match is a real misconfiguration.
	logger: {
		log(level, message, ...args) {
			const first: unknown = args[0]
			const error = isRecord(first) ? first : null
			if (message === "Failed to parse state" && error?.code === "state_mismatch") {
				const { details } = error
				const state = isRecord(details) && typeof details.state === "string" ? details.state : "unknown"
				console.info(`[auth] ignored a duplicate or expired OAuth callback (state ${state})`)
				return
			}
			// The platform stamps the time and the level on every line, so this one only names the source.
			const line = `[Better Auth]: ${message}`
			const text = args.map(logArgText).join(" ")
			const full = text ? `${line} ${text}` : line
			if (level === "error") console.error(full)
			else if (level === "warn") console.warn(full)
			else console.log(full)
		},
	},

	plugins: [
		// The MCP endpoint's sign-in (see app/api/mcp). Its access tokens are JWTs signed with the JWT plugin's key, so `/token` and the session JWT header are off: an MCP client gets its tokens from `/oauth2/token`, and a browser session never carries a JWT.
		jwt({ disableSettingJwtHeader: true }),
		mcp({
			// Clients can register themselves (dynamic registration) and identify with a metadata document (CIMD). Registration does not grant anything: a token needs a staff member's consent on the consent page.
			allowDynamicClientRegistration: true,
			allowUnauthenticatedClientRegistration: true,
			clientRegistrationDefaultApplicationType: "infer",
			// A signed-out client lands here with the authorize request; the consent page is staff-only (see lib/mcp-oauth).
			consentPage: "/oauth/consent",
			loginPage: "/oauth/sign-in",
			resource: mcpResource,
		}),
		cimd({
			fetchClientMetadataResource,
			metadataProfile: "mcp-2026-07-28",
		}),
		genericOAuth({
			config: [
				{
					// The endpoints are pinned as well as discovered.
					//
					// better-auth fetches `discoveryUrl` EXACTLY ONCE, at startup, with no retry. HCA rate-limits its own discovery endpoint (`429`, `retry-after: 300`), and one 429 in that instant left the plugin with no authorization/token URL – so it logged "discovery left no usable authorization endpoint" and registered NO `hca` provider at all, and every sign-in then failed with "Provider not found".
					//
					// These are HCA's published routes (its `auth` app mounts `/oauth/authorize` and `/oauth/token` via Doorkeeper, and `/oauth/userinfo` + `/oauth/discovery/keys` via doorkeeper-openid_connect) and are what the discovery document returns, so pinning them is the same answer with the network taken out of the startup path. Discovery is still passed, so when it does answer the plugin picks up the issuer and JWKS for ID-token verification; the pinned URLs just guarantee the provider registers regardless. `HCA_*` env vars override each.
					authorizationUrl: process.env.HCA_AUTHORIZATION_URL ?? "https://auth.hackclub.com/oauth/authorize",
					clientId: process.env.HCA_CLIENT_ID ?? "",
					clientSecret: process.env.HCA_CLIENT_SECRET ?? "",
					discoveryUrl: process.env.HCA_DISCOVERY_URL ?? "https://auth.hackclub.com/.well-known/openid-configuration",
					// Read from both of HCA's endpoints, not just OIDC userinfo: under `basic_info` the email is only on /api/v1/me, and without it better-auth refuses the sign-in with "email_not_found".
					getUserInfo: async ({ accessToken }) => {
						if (!accessToken) return null
						const identity = await fetchHcaIdentity(accessToken)
						if (!identity.sub || !identity.email) {
							console.error("[auth] HCA returned no subject or email; check the app's scopes")
							return null
						}
						// Before better-auth decides whether this identity may attach to an existing user. A row made by a staff import has no HCA account and is not verified, which would dead-end the sign-in at `account_not_linked`; when HCA vouches for the address, that proof is adopted here so the normal linking path can run. See `adoptHcaVerifiedEmail`.
						if (await adoptHcaVerifiedEmail(identity.email, identity.emailVerified))
							console.info(
								`[auth] adopted HCA's verified address for ${redactForLog(identity.email)} to allow account linking`,
							)
						return {
							createdAt: new Date(),
							email: identity.email,
							emailVerified: identity.emailVerified,
							id: identity.sub,
							image: identity.image ?? undefined,
							// Never the email: a stored address in `name` leaked through the participant export and any
							// other surface that reads the column raw. displayName() also guards old rows written this way.
							name: identity.name ?? identity.nickname ?? "Maker",
							// HCA is configured from discovery, so better-auth treats it as OIDC and keys the account on `sub`, not `id`. Without it the sign-in fails with OAUTH_ACCOUNT_SUBJECT_INVALID. Same value as before, so existing accounts are still found.
							sub: identity.sub,
							updatedAt: new Date(),
						}
					},
					// Core fields only. The verification status, Slack id and PII are `input: false`, and better-auth drops those from a provider profile – so they are written by syncHcaProfile at sign-in instead. Mapping them here did nothing, which is how every user ended up unverified.
					mapProfileToUser: (profile: { [_: string]: unknown }) => {
						const { email } = profile
						if (typeof email !== "string")
							throw new APIError("BAD_REQUEST", { message: "The identity provider did not send an email address" })
						return {
							email,
							image: typeof profile.image === "string" ? profile.image : undefined,
							name: typeof profile.name === "string" ? profile.name : undefined,
						}
					},
					// Off, because this rewrites the stored address to whatever HCA reports in the same update as name and image. When HCA moves a person to an address another local row already holds, that update fails on the unique `user_email_key`: the whole callback 500s and the person cannot sign in at all. syncHcaProfile (lib/hca-profile) writes the same fields after the session exists, where it has a user id to check the address against and can keep the old one while still storing everything else HCA sent.
					overrideUserInfo: false,
					providerId: "hca",
					scopes: hcaScopes,
					tokenUrl: process.env.HCA_TOKEN_URL ?? "https://auth.hackclub.com/oauth/token",
					userInfoUrl: process.env.HCA_USERINFO_URL ?? "https://auth.hackclub.com/oauth/userinfo",
				},
				{
					authorizationUrl: `${process.env.HACKATIME_API_BASE ?? "https://hackatime.hackclub.com"}/oauth/authorize`,
					clientId: process.env.HACKATIME_CLIENT_ID ?? "",
					clientSecret: process.env.HACKATIME_CLIENT_SECRET ?? "",
					disableImplicitSignUp: true,
					// Link-only. better-auth 1.7 registers generic OAuth providers as first-class social providers, so without this anyone could POST /api/auth/sign-in/social {"provider":"hackatime"} and mint a Half-Life account under an email Hackatime never verified – bypassing HCA identity entirely, and reaching the superadmin bootstrap below.
					disableSignUp: true,
					getUserInfo: async ({ accessToken }) => {
						const base = process.env.HACKATIME_API_BASE ?? "https://hackatime.hackclub.com"
						// Retried, so a single timeout at Hackatime does not fail a link. See lib/fetch-retry.
						const res = await fetchWithRetry(`${base}/api/v1/authenticated/me`, {
							headers: { Authorization: `Bearer ${accessToken}` },
							signal: AbortSignal.timeout(10_000),
						})
						if (!res.ok) return null
						const data = HackatimeMeBody.parse(await res.json())
						return {
							createdAt: new Date(),
							email: linkOnlyEmail("hackatime", String(data.id)),
							emailVerified: false,
							id: String(data.id),
							name: data.github_username || data.slack_id || String(data.id),
							updatedAt: new Date(),
						}
					},
					pkce: true,
					providerId: "hackatime",
					scopes: ["profile"],
					tokenUrl: `${process.env.HACKATIME_API_BASE ?? "https://hackatime.hackclub.com"}/oauth/token`,
					userInfoUrl: `${process.env.HACKATIME_API_BASE ?? "https://hackatime.hackclub.com"}/api/v1/authenticated/me`,
				},
				{
					// Lapse's token endpoint reads the secret from the form body, as its reference client sends it.
					authentication: "post",
					authorizationUrl: `${LAPSE_API_BASE}/auth/authorize`,
					clientId: process.env.LAPSE_CLIENT_ID ?? "",
					clientSecret: process.env.LAPSE_CLIENT_SECRET ?? "",
					disableImplicitSignUp: true,
					disableSignUp: true,
					getUserInfo: async ({ accessToken }) => {
						const res = await fetchWithRetry(`${LAPSE_API_BASE}/user/myself`, {
							headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
							signal: AbortSignal.timeout(10_000),
						})
						if (!res.ok) return null
						const body = LapseMeBody.parse(await res.json())
						const user = body.ok ? body.data?.user : null
						if (!user) return null
						return {
							createdAt: new Date(),
							email: linkOnlyEmail("lapse", user.id),
							emailVerified: false,
							id: user.id,
							image: user.profilePictureUrl ?? undefined,
							name: user.displayName || user.handle,
							updatedAt: new Date(),
						}
					},
					pkce: true,
					// Where timelapses live. Link-only for the same reason as Hackatime: Lapse is not an identity we trust to create accounts, it is a library of recordings attached to one we already have.
					//
					// Lapse issues 30-day access tokens and no refresh tokens, so an expired token is handled as "not linked" (see lib/lapse.ts) and the timelapse tab offers Sign in with Lapse again.
					providerId: "lapse",
					scopes: ["user:read", "timelapse:read"],
					tokenUrl: `${LAPSE_API_BASE}/auth/token`,
				},
				{
					// GitHub's token endpoint reads the client from the form body.
					authentication: "post",
					authorizationUrl: "https://github.com/login/oauth/authorize",
					clientId: process.env.GITHUB_CLIENT_ID ?? "",
					clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
					disableImplicitSignUp: true,
					disableSignUp: true,
					getUserInfo: async ({ accessToken }) => {
						if (!accessToken) return null
						const res = await fetchWithRetry("https://api.github.com/user", {
							headers: {
								Accept: "application/vnd.github+json",
								Authorization: `Bearer ${accessToken}`,
								"X-GitHub-Api-Version": "2022-11-28",
							},
							signal: AbortSignal.timeout(10_000),
						})
						if (!res.ok) return null
						const data = GitHubUserBody.parse(await res.json())
						return {
							createdAt: new Date(),
							email: linkOnlyEmail("github", data.login),
							emailVerified: false,
							// The numeric id, not the login: a login can be renamed and the account row has to survive that.
							id: String(data.id),
							image: data.avatar_url ?? undefined,
							name: data.name || data.login,
							updatedAt: new Date(),
						}
					},
					// Where the repo sync writes. Link-only for the same reason as Hackatime and Lapse: GitHub here is not an identity we create accounts from, it is an authorisation to push to one repository, granted by someone we already know. Making it a sign-in provider would mean GitHub proved an email for an account HCA is supposed to be the sole source of.
					//
					// `repo` is a broad scope – it is write access to every repository the person can push to. That is what GitHub offers; there is no narrower one that covers committing to an arbitrary user-chosen repo. It is asked for at link time, the account picker explains what it is for, and the sync only ever touches the one repo a maker names.
					providerId: "github",
					scopes: githubScopes,
					tokenUrl: "https://github.com/login/oauth/access_token",
					userInfoUrl: "https://api.github.com/user",
				},
				{
					// GitLab's token endpoint reads the client from the form body, like GitHub's.
					authentication: "post",
					authorizationUrl: "https://gitlab.com/oauth/authorize",
					clientId: process.env.GITLAB_CLIENT_ID ?? "",
					clientSecret: process.env.GITLAB_CLIENT_SECRET ?? "",
					disableImplicitSignUp: true,
					disableSignUp: true,
					getUserInfo: async ({ accessToken }) => {
						if (!accessToken) return null
						const res = await fetchWithRetry("https://gitlab.com/api/v4/user", {
							headers: { Accept: "application/json", Authorization: `Bearer ${accessToken}` },
							signal: AbortSignal.timeout(10_000),
						})
						if (!res.ok) return null
						const data = GitLabUserBody.parse(await res.json())
						return {
							createdAt: new Date(),
							email: linkOnlyEmail("gitlab", data.username),
							emailVerified: false,
							// The numeric id, not the username: a username can be changed and the account row has to survive that.
							id: String(data.id),
							image: data.avatar_url ?? undefined,
							name: data.name || data.username,
							updatedAt: new Date(),
						}
					},
					// Where the repo sync writes when a maker keeps their work on GitLab. Link-only for the same reason as GitHub: an authorisation to push to one repository, not an identity we create accounts from.
					//
					// `api` is broad – read/write over every project the person can see. GitLab offers nothing narrower that still covers creating a commit through the API (`write_repository` is Git-over-HTTP only), so this is asked for at link time and explained in the picker, exactly as GitHub's `repo` scope is.
					//
					// GitLab access tokens expire after two hours. That is why lib/forge-write reads tokens through `auth.api.getAccessToken` rather than off the account row: that call refreshes from the stored refresh token, and without it every sync an hour into a session would fail. See `forgeCredentials`.
					providerId: "gitlab",
					scopes: gitlabScopes,
					tokenUrl: "https://gitlab.com/oauth/token",
					userInfoUrl: "https://gitlab.com/api/v4/user",
				},
			],
		}),
	],

	// better-auth enables its rate limiter in production by default and gives every `/sign-in/*` path a stricter rule than the global one: 3 requests per 10 seconds. `/sign-in/social` matches it, so a person who retries – or taps the button twice, or lands back from HCA and starts again – gets a 429 for the next few seconds. 3 is right for the credential endpoints it was aimed at; it is too low for starting a browser social flow, which is one button per sign-in. Raise only that path and leave the rest of the defaults alone.
	rateLimit: {
		customRules: {
			"/sign-in/social": { max: 30, window: 10 },
		},
	},
	secret: process.env.BETTER_AUTH_SECRET,

	session: {
		// The session cookie cache used to keep sessions in an encrypted cookie for five minutes – so a session revoked on the server (signed out on another device, or deleted by hand) kept working here until its cookie expired. Disabled per the security audit (L3): every request now reads the session from the database, so revocation takes effect at once. Roles and the fraud flag were already read from the database on every request, never from a cache.
		cookieCache: {
			enabled: false,
		},
	},

	user: {
		additionalFields: {
			// HCA's nickname, what the site shows – written server-side by syncHcaProfile, like the verification status below, because a provider's profile cannot set an `input: false` field.
			displayName: { input: false, required: false, type: "string" },
			encryptedAddressCity: { input: false, required: false, returned: false, type: "string" },
			encryptedAddressCountry: { input: false, required: false, returned: false, type: "string" },
			encryptedAddressLine2: { input: false, required: false, returned: false, type: "string" },
			encryptedAddressState: { input: false, required: false, returned: false, type: "string" },
			// Never returned: they would otherwise ride along in every session response and, with the cookie cache, in the session cookie itself. Everything that reads them (Airtable sync, the admin console) goes through Prisma, not the session.
			encryptedAddressStreet: { input: false, required: false, returned: false, type: "string" },
			encryptedAddressZip: { input: false, required: false, returned: false, type: "string" },
			encryptedBirthday: { input: false, required: false, returned: false, type: "string" },
			encryptedPhone: { input: false, required: false, returned: false, type: "string" },
			fraudFlagged: { defaultValue: false, input: false, required: false, type: "boolean" },
			hackatimeUserId: { input: false, required: false, type: "string" },
			pronouns: { input: false, required: false, type: "string" },
			slackDisplayName: { input: false, required: false, type: "string" },
			slackId: { input: false, required: false, type: "string" },
			timezone: { input: false, required: false, type: "string" },
			verificationStatus: { input: false, required: false, type: "string" },
		},
	},
})

// Lets lib/oauth-token and everything that calls it read a linked account's token through better-auth, which decrypts and refreshes it.
registerOauthTokenSource(
	async (accountId, userId) => (await auth.api.getAccessToken({ body: { accountId, userId } }))?.accessToken ?? null,
)
