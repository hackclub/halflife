import "server-only"
import { z } from "zod"
import { describeError, HttpError } from "@/lib/errors"
import { fetchWithRetry } from "@/lib/fetch-retry"
import { LAPSE_API_BASE } from "@/lib/lapse-config"
import { oauthAccessToken } from "@/lib/oauth-token"
import db from "@/lib/prisma8"
import { parseDbTimestamp } from "@/lib/time"
import { jsonOrNull } from "@/lib/unknown"

/**
 * Lapse – where every timelapse is recorded.
 *
 * The platform stopped taking timelapse uploads: people record on Lapse, publish the timelapse there (public or unlisted), and pick it when they write the journal entry it backs. What we keep is a reference, checked against Lapse at attach time.
 *
 * Auth is the user's own OAuth token, stored on their `lapse` Account row by better-auth when they link it. Lapse issues 30-day tokens and no refresh tokens yet, so an expired token is the same answer as never having linked: sign in with Lapse again.
 */

/** Where people watch a timelapse – Lapse's own page, not the raw stream. */
const LAPSE_WEB_BASE = (process.env.LAPSE_WEB_BASE ?? "https://lapse.hackclub.com").replace(/\/$/, "")

export function lapseTimelapseUrl(id: string): string {
	return `${LAPSE_WEB_BASE}/timelapse/${encodeURIComponent(id)}`
}

const TIMEOUT_MS = 10_000

export interface LapseTimelapse {
	createdAt: number
	/** Wall-clock seconds recorded – Lapse derives it from the snapshots. */
	durationSeconds: number
	hackatimeProject: string | null
	id: string
	ownerId: string
	/** Null while Lapse is still processing the video. */
	playbackUrl: string | null
	thumbnailUrl: string | null
	title: string
	visibility: "PUBLIC" | "UNLISTED" | "FAILED_PROCESSING"
}

/** One timelapse as Lapse returns it, before it is mapped to the narrower `LapseTimelapse`. */
const RawTimelapseSchema = z.object({
	createdAt: z.number(),
	duration: z.number(),
	id: z.string(),
	name: z.string(),
	owner: z.object({ id: z.string() }),
	playbackUrl: z.string().nullable(),
	private: z.object({ hackatimeProject: z.string().nullish() }).nullish(),
	thumbnailUrl: z.string().nullable(),
	visibility: z.enum(["PUBLIC", "UNLISTED", "FAILED_PROCESSING"]),
})
type RawTimelapse = z.infer<typeof RawTimelapseSchema>

/** Lapse wraps every answer in `{ ok, data }` or `{ ok: false, error, message }`. */
const envelopeOf = <T>(data: z.ZodType<T>) =>
	z.union([
		z.object({ data, ok: z.literal(true) }),
		z.object({ error: z.string(), message: z.string(), ok: z.literal(false) }),
	])

function toTimelapse(t: RawTimelapse): LapseTimelapse {
	return {
		createdAt: t.createdAt,
		durationSeconds: Math.max(0, Math.round(t.duration)),
		hackatimeProject: t.private?.hackatimeProject ?? null,
		id: t.id,
		ownerId: t.owner.id,
		playbackUrl: t.playbackUrl,
		thumbnailUrl: t.thumbnailUrl,
		title: t.name,
		visibility: t.visibility,
	}
}

const notLinked = () => new HttpError("LAPSE_NOT_LINKED", "Sign in with Lapse to pick your timelapses")

/** The user's Lapse identity and a token that is still good, or a refusal. */
export async function lapseCredentials(userId: string): Promise<{ lapseUserId: string; accessToken: string }> {
	const account = await db.orm.public.Account.where({ providerId: "lapse", userId })
		.orderBy(row => row.updatedAt.desc())
		.select("accessToken", "accessTokenExpiresAt", "accountId", "id")
		.first()
	if (!account?.accessToken) throw notLinked()
	if (account.accessTokenExpiresAt && parseDbTimestamp(account.accessTokenExpiresAt).getTime() <= Date.now())
		throw notLinked()

	// The row holds ciphertext when tokens are encrypted at rest; better-auth's accessor decrypts it. Lapse issues no refresh token, so the expiry check above is still what decides whether the link is usable.
	let { accessToken } = account
	try {
		accessToken = (await oauthAccessToken(account.id, userId)) ?? accessToken
	} catch (err) {
		// A stored token that cannot be read is handled the same way as a dead one: the caller's request to Lapse answers 401 and the UI offers the sign-in again.
		console.warn(`[lapse] could not read the access token for account ${account.id}:`, err)
	}
	return { accessToken, lapseUserId: account.accountId }
}

/**
 * One call into Lapse's REST API, unwrapped from its `{ ok, data }` envelope. A 401 means the token died early (revoked, or Lapse rotated its keys) and is reported as not-linked so the UI offers the same way back in. A null token makes an anonymous call, for Lapse's public routes.
 */
async function call<T>(
	schema: z.ZodType<T>,
	accessToken: string | null,
	path: string,
	query?: { [_: string]: string },
): Promise<T> {
	const url = new URL(`${LAPSE_API_BASE}${path}`)
	for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, v)

	let res: Response
	try {
		// The shared retrying fetch: a dropped packet or a 5xx from Lapse gets another attempt (and a
		// bounded body) instead of failing the maker's request on the first blip.
		res = await fetchWithRetry(url, {
			cache: "no-store",
			headers: {
				Accept: "application/json",
				...(accessToken === null ? {} : { Authorization: `Bearer ${accessToken}` }),
			},
			signal: AbortSignal.timeout(TIMEOUT_MS),
		})
	} catch (err) {
		console.error(`[lapse] ${path} unreachable: ${describeError(err)}`)
		throw new HttpError("LAPSE_UNAVAILABLE", "Lapse is not answering right now. Try again in a minute")
	}

	if (res.status === 401 || res.status === 403) throw notLinked()
	const parsed = envelopeOf(schema).safeParse(await jsonOrNull(res))
	if (!parsed.success) {
		// A 200 whose body we cannot read is drift in Lapse's own response, not the user's problem to diagnose: log it here and say so plainly instead of reporting the status, which was 200.
		console.error(`[lapse] unreadable ${path} response (HTTP ${res.status}):`, parsed.error)
		throw new HttpError(
			"LAPSE_UNAVAILABLE",
			`Lapse sent a response we could not read (HTTP ${res.status}). Try again in a minute`,
		)
	}
	const body = parsed.data
	if (!body.ok) {
		if (body.error === "EXPIRED") throw notLinked()
		if (body.error === "NO_PERMISSION") throw new HttpError("VALIDATION_FAILED", "That timelapse is not one of yours")
		if (body.error === "NOT_FOUND") throw new HttpError("NOT_FOUND", "That timelapse is not on Lapse")
		throw new HttpError("LAPSE_UNAVAILABLE", body.message || "Lapse refused the request")
	}
	return body.data
}

/** What asking Lapse about a list of clips actually came to. */
export interface TimelapseLookup {
	/** False when the maker has no Lapse link, or its token is gone, so Lapse was never asked. */
	asked: boolean
	/** Ids Lapse could not answer for: refused, still processing, or unreachable at the time. */
	failed: string[]
	/** The records Lapse returned, by id. */
	records: Map<string, LapseTimelapse>
}

/**
 * The Lapse records for these ids, best effort.
 *
 * A row's `hackatimeProject` is a snapshot of what Hackatime was tracking when the clip was filed, and one written before Lapse reported a project keeps none. Ari pairs a clip to a ship by the project Lapse names, so that gap is the difference between a sitting being counted once and twice. An id Lapse refuses, is still processing or has never heard of is skipped rather than failing the caller: this explains time, it does not admit evidence, and a maker whose Lapse token has lapsed must still be able to submit.
 *
 * `asked` and `failed` exist for the repair script: "Lapse says this clip has no project" and "Lapse never answered" look identical in `records`, and only one of them means running the script again later is pointless.
 */
export async function inspectTimelapses(userId: string, ids: readonly string[]): Promise<TimelapseLookup> {
	const unique = [...new Set(ids)].filter(Boolean)
	const records = new Map<string, LapseTimelapse>()
	const failed: string[] = []
	if (unique.length === 0) return { asked: true, failed, records }
	let accessToken: string
	try {
		;({ accessToken } = await lapseCredentials(userId))
	} catch {
		return { asked: false, failed: unique, records }
	}
	for (let at = 0; at < unique.length; at += VERIFY_CHUNK_SIZE) {
		const chunk = unique.slice(at, at + VERIFY_CHUNK_SIZE)
		await Promise.allSettled(
			chunk.map(async id => {
				try {
					const data = await call(z.object({ timelapse: RawTimelapseSchema }), accessToken, "/timelapse/query", { id })
					records.set(id, toTimelapse(data.timelapse))
				} catch {
					failed.push(id)
				}
			}),
		)
	}
	return { asked: true, failed, records }
}

/** The records alone, for callers that only need the projects. */
export async function lookupTimelapses(userId: string, ids: readonly string[]): Promise<Map<string, LapseTimelapse>> {
	return (await inspectTimelapses(userId, ids)).records
}

/**
 * The subset of `ids` that verify as the caller's own finished clips, by id – `verifyOwnTimelapses` without the refusal.
 *
 * For re-resolving clips a session already claimed, where a clip Lapse no longer vouches for is pinned rather than failing the edit. One batched inspection instead of a round trip per clip; ids Lapse refused, is still processing, or that are another maker's are simply absent.
 */
export async function verifyOwnTimelapsesById(
	userId: string,
	ids: readonly string[],
): Promise<Map<string, LapseTimelapse>> {
	const { asked, records } = await inspectTimelapses(userId, ids)
	if (!asked || records.size === 0) return new Map()
	const { lapseUserId } = await lapseCredentials(userId)
	const verified = new Map<string, LapseTimelapse>()
	for (const [id, t] of records)
		if (t.ownerId === lapseUserId && t.visibility !== "FAILED_PROCESSING" && t.playbackUrl) verified.set(id, t)
	return verified
}

/** A page of the user's published timelapses, newest first. */
export async function listMyTimelapses(
	userId: string,
	cursor?: string,
): Promise<{ timelapses: LapseTimelapse[]; nextCursor: string | null }> {
	const { accessToken } = await lapseCredentials(userId)
	const data = await call(
		z.object({ nextCursor: z.string().nullable(), timelapses: z.array(RawTimelapseSchema) }),
		accessToken,
		"/timelapse/myPublishedTimelapses",
		{ limit: "50", ...(cursor ? { cursor } : {}) },
	)
	return { nextCursor: data.nextCursor, timelapses: data.timelapses.map(toTimelapse) }
}

/**
 * A maker's public, finished timelapses, read with no token: what anyone sees on their Lapse profile.
 *
 * For when the maker's own token is gone. Lapse leaves out unlisted timelapses and the private fields, so none of these names a Hackatime project.
 */
export async function listPublicTimelapses(lapseUserId: string): Promise<LapseTimelapse[]> {
	const data = await call(z.object({ timelapses: z.array(RawTimelapseSchema) }), null, "/timelapse/findByUser", {
		user: lapseUserId,
	})
	return data.timelapses.map(toTimelapse)
}

/**
 * How many timelapses are asked about at once.
 *
 * Each id is one request to Lapse, so a list is checked a few at a time rather than all at once: a single body naming thousands of ids would otherwise turn into thousands of concurrent requests to a third party. The session schema caps how many ids a body may name, and this caps how many of them are in flight at once.
 */
const VERIFY_CHUNK_SIZE = 5

/**
 * The timelapses a session is about to claim, each confirmed with Lapse as the claimant's own, published, and finished processing.
 *
 * The id alone proves nothing – Lapse ids show up in every share link – so this is the same rule the R2 uploads had ("evidence has to be your own"), asked of the system that actually knows. Refused as a whole rather than filtered: a participant who thinks they attached a timelapse and finds it missing at review has been failed silently.
 *
 * Checked in chunks rather than in one fan-out: the ids are verified a few at a time, so the number of requests in flight is bounded by the chunk rather than by the length of the list.
 */
export async function verifyOwnTimelapses(userId: string, ids: readonly string[]): Promise<LapseTimelapse[]> {
	if (ids.length === 0) return []
	const { lapseUserId, accessToken } = await lapseCredentials(userId)

	const found: LapseTimelapse[] = []
	for (let at = 0; at < ids.length; at += VERIFY_CHUNK_SIZE) {
		const chunk = ids.slice(at, at + VERIFY_CHUNK_SIZE)
		const verified = await Promise.all(
			chunk.map(async id =>
				toTimelapse(
					(await call(z.object({ timelapse: RawTimelapseSchema }), accessToken, "/timelapse/query", { id })).timelapse,
				),
			),
		)
		for (const t of verified) {
			if (t.ownerId !== lapseUserId)
				throw new HttpError("VALIDATION_FAILED", `"${t.title}" is not one of your timelapses`)
			if (t.visibility === "FAILED_PROCESSING")
				throw new HttpError("VALIDATION_FAILED", `"${t.title}" failed processing on Lapse`)
			if (!t.playbackUrl) throw new HttpError("VALIDATION_FAILED", `"${t.title}" is still processing on Lapse`)
		}
		found.push(...verified)
	}
	return found
}
