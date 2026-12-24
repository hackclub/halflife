import "server-only"
import { z } from "zod"
import { createSlot } from "@/lib/concurrency"
import { messageOf } from "@/lib/errors"
import db from "@/lib/prisma8"
import { githubRepoFrom } from "@/lib/review-platform/repo"
import type { ReviewSporkMatch } from "@/lib/review-platform/types"
import { robertSporkSchema, type SporkVerdict, sporkResultSchema } from "@/lib/telescreen-schema"
import { checkFor, json, nowText, TelescreenError, USER_AGENT } from "@/lib/telescreen-shared"

const SPORK_URL = "https://telescreen.hackclub.com/api/workbench/spork/screen"
export const SPORK_TIMEOUT_MS = 5 * 60_000

/** Spork is slow and rate limited, so it screens one repo at a time across the whole server. */
const sporkSlot = createSlot(1)

/** The projects waiting for that slot or holding it, so asking again for one adds nothing to the queue. */
const screening = new Set<string>()

/**
 * Screen the project's repo with Spork (`mode: "auto"`, KiCad and STEP). A board takes seconds, a big STEP model a few minutes. The result, or why there is none, is kept on the row. Does nothing when the project is already queued or being screened.
 */
export async function screenWithSpork(themeProjectId: string): Promise<void> {
	if (screening.has(themeProjectId)) return
	screening.add(themeProjectId)
	try {
		await screenOnce(themeProjectId)
	} finally {
		screening.delete(themeProjectId)
	}
}

async function screenOnce(themeProjectId: string): Promise<void> {
	const key = process.env.SPORK_API_KEY
	if (!key) throw new TelescreenError("SPORK_API_KEY must be set")
	const check = await checkFor(themeProjectId)
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId }).select("githubRepo").first()
	const repo = githubRepoFrom(project?.githubRepo)
	if (!repo) {
		await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
			sporkCheckedAt: nowText(),
			sporkError: "Spork only checks public GitHub repos",
			sporkResult: null,
		})
		return
	}

	const release = await sporkSlot()
	try {
		let response: Response
		try {
			response = await fetch(SPORK_URL, {
				body: JSON.stringify({ mode: "auto", url: `https://github.com/${repo}` }),
				headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": USER_AGENT },
				method: "POST",
				signal: AbortSignal.timeout(SPORK_TIMEOUT_MS),
			})
		} catch (err) {
			throw new TelescreenError(`Spork failed: ${messageOf(err)}`)
		}
		const text = await response.text()
		if (response.status === 429) throw new TelescreenError("Spork is rate limited", 429)
		if (!response.ok)
			throw new TelescreenError(`Spork failed: ${response.status} ${text.slice(0, 300)}`, response.status)
		const raw: unknown = JSON.parse(text)
		const data = sporkResultSchema.parse(raw)
		const limited = z.object({ errors: z.array(z.looseObject({ statusCode: z.number().nullish() })) }).safeParse(raw)
		if (limited.success && limited.data.errors.some(e => e.statusCode === 429))
			throw new TelescreenError("Spork is rate limited", 429)
		await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
			sporkCheckedAt: nowText(),
			sporkError: null,
			sporkResult: json({ errors: data.errors ?? [], mode: data.mode ?? null, results: data.results ?? [] }),
		})
	} catch (err) {
		const message = messageOf(err)
		await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
			sporkCheckedAt: nowText(),
			sporkError: message.slice(0, 1000),
		})
		throw err
	} finally {
		release()
	}
}

/** The repos Spork matched as near-identical, from its direct screen and from Robert's old one, best match per repo first. */
export function flaggedMatches(sporkResult: unknown, robertSpork: unknown): ReviewSporkMatch[] {
	const found: ReviewSporkMatch[] = []
	const direct = sporkResultSchema.safeParse(sporkResult)
	if (direct.success)
		for (const result of direct.data.results ?? []) {
			if (result.verdict !== "exclusive_match") continue
			for (const m of result.matches ?? [])
				found.push({
					containment: m.containment ?? null,
					mode: result.mode ?? null,
					repo: m.repo ?? null,
					url: m.url ?? null,
				})
		}
	const robert = robertSporkSchema.safeParse(robertSpork)
	if (robert.success && robert.data.status === "match")
		for (const m of robert.data.matches ?? [])
			found.push({
				containment: m.containment ?? null,
				mode: robert.data.mode ?? null,
				repo: m.repo ?? null,
				url: m.url ?? null,
			})

	const best = new Map<string, ReviewSporkMatch>()
	for (const m of found) {
		const key = (m.url ?? m.repo ?? "").toLowerCase()
		const prev = best.get(key)
		if (!prev || (m.containment ?? 0) > (prev.containment ?? 0)) best.set(key, m)
	}
	return [...best.values()].toSorted((a, b) => (b.containment ?? 0) - (a.containment ?? 0))
}

export const flaggedRepos = (matches: ReviewSporkMatch[]): string[] =>
	matches.flatMap(m => (m.repo ? [m.repo.toLowerCase()] : []))

/** A reviewer's call on the project's Spork flag, or null to clear it. It covers the repos flagged when it was made. */
export async function setSporkVerdict(
	themeProjectId: string,
	verdict: SporkVerdict | null,
	byName: string | null,
): Promise<void> {
	const check = await checkFor(themeProjectId)
	const row = await db.orm.public.TelescreenCheck.where({ id: check.id })
		.select("robertSpork", "sporkResult")
		.firstOrThrow()
	await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
		sporkVerdict: verdict
			? json({
					at: new Date().toISOString(),
					by: byName,
					repos: flaggedRepos(flaggedMatches(row.sporkResult, row.robertSpork)),
					verdict,
				})
			: null,
	})
}
