import "server-only"
import { createHmac } from "node:crypto"
import { z } from "zod"
import { PhaseStatus } from "@/lib/enums"
import { messageOf } from "@/lib/errors"
import { lapseTimelapseUrl } from "@/lib/lapse"
import { round2 } from "@/lib/money"
import db from "@/lib/prisma8"
import { secretsMatch } from "@/lib/secrets"
import { type RobertProject, robertProjectSchema, webhookSchema } from "@/lib/telescreen-schema"
import { type CheckRow, checkFor, json, nowText, TelescreenError, USER_AGENT } from "@/lib/telescreen-shared"
import { parseDbTimestamp } from "@/lib/time"
import { publicUrlFor } from "@/lib/uploads/r2"

const ROBERT_URL = "https://telescreen.hackclub.com/api/v1/ysws/"
const ROBERT_TIMEOUT_MS = 15_000
const PAGE_SIZE = 100
const SIGNATURE_TOLERANCE_S = 5 * 60
const FRAUD_MAX_SCORE = 4
const CLEAN_MIN_SCORE = 8
const MAX_JOURNAL_ENTRIES = 500
const HTTP_URL = /^https?:\/\/\S+$/i
const MARKDOWN_IMAGE = /!\[[^\]]*\]\(\s*<?([^)\s>]+)/g
const UNRESOLVED = new Set([null, "awaiting_review", "awaiting_outcome"])

/** Robert's JSON, unparsed: every caller zod-parses the response into the shape it reads before storing any of it. */
async function robertRequest(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
	const key = process.env.ROBERT_API_KEY
	if (!key) throw new TelescreenError("ROBERT_API_KEY must be set")
	let response: Response
	try {
		response = await fetch(new URL(path, ROBERT_URL), {
			...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
			headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "User-Agent": USER_AGENT },
			method,
			signal: AbortSignal.timeout(ROBERT_TIMEOUT_MS),
		})
	} catch (err) {
		throw new TelescreenError(`Robert ${method} ${path} failed: ${messageOf(err)}`)
	}
	const text = await response.text()
	if (!response.ok) {
		let message = text.slice(0, 300)
		try {
			;({ message } = z.object({ message: z.string() }).parse(JSON.parse(text)))
		} catch {
			// Not Robert's JSON error shape: the body itself says what happened.
		}
		throw new TelescreenError(`Robert ${method} ${path} failed: ${response.status} ${message}`, response.status)
	}
	return JSON.parse(text)
}

/** What Robert is sent: the project as a hardware journal. Refused (422) when it has no repo link, no Slack id or no journal, which Robert needs. */
async function robertPayload(themeProjectId: string): Promise<object> {
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.select("deletedAt", "githubRepo", "id", "title")
		.include("user", user => user.select("slackId"))
		.first()
	if (!project || project.deletedAt) throw new TelescreenError("No such project", 404)
	const codeUrl = project.githubRepo?.trim() ?? ""
	if (!HTTP_URL.test(codeUrl)) throw new TelescreenError("This project has no repository link", 422)
	const slackId = project.user?.slackId?.trim().toUpperCase()
	if (!slackId) throw new TelescreenError("The maker has no Slack ID", 422)

	const sessions = await db.orm.public.WorkSession.where({ deletedAt: null, themeProjectId })
		.include("media", media => media.orderBy(m => m.sortOrder.asc()))
		.include("timelapses")
		.orderBy(session => session.createdAt.asc())
		.limit(MAX_JOURNAL_ENTRIES)
		.all()
	if (sessions.length === 0) throw new TelescreenError("This project has no journal entries", 422)

	// Robert keeps one entry per title and time, and every untitled Half Life entry is "Work session" at midnight on its date, so repeats on a day are numbered. The first keeps its plain title, which is what a resend matches against, so resending adds only the entries Robert was missing.
	const seen = new Map<string, number>()
	const journal = sessions.map(session => {
		const timelapses = session.timelapses.flatMap(t => {
			if (t.externalId) return [lapseTimelapseUrl(t.externalId)]
			return t.playbackUrl ? [t.playbackUrl] : []
		})
		const loggedAt = session.effectiveDate
			? new Date(`${session.effectiveDate}T00:00:00Z`).toISOString()
			: parseDbTimestamp(session.createdAt).toISOString()
		const title = session.title.trim() || `Entry ${session.id}`
		const repeat = (seen.get(`${title}|${loggedAt}`) ?? 0) + 1
		seen.set(`${title}|${loggedAt}`, repeat)
		return {
			content: [session.content ?? "", ...timelapses.map(url => `Timelapse: ${url}`)].filter(Boolean).join("\n\n"),
			hours: round2(session.hoursClaimed),
			// Half Life journals keep their pictures inline in the markdown, so those are sent as Robert's images too.
			images: [
				...new Set([
					...session.media.flatMap(m => publicUrlFor(m.objectKey) ?? []),
					...[...(session.content ?? "").matchAll(MARKDOWN_IMAGE)].map(m => m[1] ?? ""),
				]),
			].filter(url => HTTP_URL.test(url)),
			loggedAt,
			title: repeat === 1 ? title : `${title} (${repeat})`,
		}
	})

	return {
		codeUrl,
		externalId: `halflife-project-${project.id}`,
		journal,
		kind: "hardware",
		name: project.title.trim() || "Untitled project",
		submitter: { slackId },
	}
}

/**
 * Send the project to Robert, or send it again with its current journal. Robert keys it on the external id, so a resend updates the same Robert project. A failure is kept on the row for the review screen, and rethrown.
 */
export async function submitToRobert(themeProjectId: string, sentByName: string | null = null): Promise<void> {
	const check = await checkFor(themeProjectId)
	try {
		const data = z
			.looseObject({ conflicts: z.array(z.string()).nullish(), id: z.string(), state: z.string().nullish() })
			.parse(await robertRequest("POST", "projects", await robertPayload(themeProjectId)))
		const row = await db.orm.public.TelescreenCheck.where({ id: check.id })
			.select("sentByName", "submittedAt")
			.firstOrThrow()
		await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
			conflicts: json(data.conflicts ?? []),
			robertError: null,
			robertId: data.id,
			robertState: data.state ?? null,
			sentByName: row.sentByName ?? sentByName,
			submittedAt: row.submittedAt ?? nowText(),
		})
	} catch (err) {
		const message = messageOf(err)
		await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({ robertError: message.slice(0, 1000) })
		throw err
	}
}

/** Read the project back from Robert now, rather than waiting for the sync. */
export async function refreshFromRobert(themeProjectId: string): Promise<void> {
	const check = await checkFor(themeProjectId)
	if (!check.robertId) return
	const data = z
		.object({ project: robertProjectSchema })
		.parse(await robertRequest("GET", `projects/${encodeURIComponent(check.robertId)}`))
	await applyRobertProject(check, data.project)
}

/** `updatedAt` keeps the row's own time: `findUnchecked` reads it as when a send last failed, and the sync runs more often than a failed send is retried. */
async function applyRobertProject(check: CheckRow, data: RobertProject, updatedAt?: string): Promise<void> {
	await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
		creditedSeconds: data.creditedSeconds ?? null,
		outcomeAt: data.outcome?.at ?? null,
		outcomeReason: data.outcome?.reason ?? null,
		outcomeStatus: data.outcome?.status ?? null,
		reviewedAt: data.review?.at ?? null,
		reviewerName: data.review?.reviewer?.name ?? null,
		reviewFields: json(data.review?.fields ?? {}),
		reviewNote: data.review?.note ?? null,
		robertSpork: data.spork ? json(data.spork) : null,
		robertState: data.state ?? null,
		syncedAt: nowText(),
		trustScore: data.trustScore ?? null,
		...(updatedAt ? { updatedAt } : {}),
	})
	await settleOutcome({ ...check, robertState: data.state ?? null, trustScore: data.trustScore ?? null })
}

/**
 * Once Robert's fraud review passes, the outcome is ours to record. A project approved here with a clean score is approved there; one rejected here with nothing approved is rejected with the review's feedback. Anything else waits for an admin.
 */
async function settleOutcome(check: CheckRow): Promise<void> {
	if (check.robertState !== "awaiting_outcome" || !check.robertId) return
	const project = await db.orm.public.ThemeProject.whereUnique({ id: check.themeProjectId })
		.select("buildReviewComments", "buildStatus", "designReviewComments", "designStatus")
		.first()
	if (!project) return
	const approved = project.designStatus === PhaseStatus.approved || project.buildStatus === PhaseStatus.approved
	if (approved) {
		if ((check.trustScore ?? 0) >= CLEAN_MIN_SCORE) await recordRobertOutcome(check.themeProjectId, "approved")
		return
	}
	if (project.buildStatus === PhaseStatus.rejected || project.designStatus === PhaseStatus.rejected) {
		const reason =
			(project.buildStatus === PhaseStatus.rejected ? project.buildReviewComments : project.designReviewComments) ?? ""
		await recordRobertOutcome(check.themeProjectId, "rejected", reason.trim() || "Rejected in Half Life review")
	}
}

/** Record our decision in Robert. A rejection needs a reason. */
export async function recordRobertOutcome(
	themeProjectId: string,
	status: "approved" | "rejected",
	reason: string | null = null,
): Promise<void> {
	if (status === "rejected" && !reason?.trim()) throw new TelescreenError("A reason is required to reject", 422)
	const check = await checkFor(themeProjectId)
	if (!check.robertId) throw new TelescreenError("This project hasn't been sent to Robert", 422)
	const data = z
		.looseObject({
			outcome: z
				.looseObject({ at: z.string().nullish(), reason: z.string().nullish(), status: z.string().nullish() })
				.nullish(),
			state: z.string().nullish(),
		})
		.parse(
			await robertRequest("POST", `projects/${encodeURIComponent(check.robertId)}/outcome`, {
				reason: reason?.trim() || undefined,
				status,
			}),
		)
	await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
		outcomeAt: data.outcome?.at ?? null,
		outcomeReason: data.outcome?.reason ?? null,
		outcomeStatus: data.outcome?.status ?? null,
		robertState: data.state ?? null,
		syncedAt: nowText(),
	})
}

/** Whether a webhook delivery is Robert's: `sha256=` HMAC of `timestamp.body` with ROBERT_WEBHOOK_SECRET, within five minutes. */
export function validRobertSignature(timestamp: string | null, signature: string | null, body: string): boolean {
	const secret = process.env.ROBERT_WEBHOOK_SECRET
	if (!secret || !timestamp || !/^\d+$/.test(timestamp) || !signature) return false
	if (Math.abs(Date.now() / 1000 - Number(timestamp)) > SIGNATURE_TOLERANCE_S) return false
	const expected = `sha256=${createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex")}`
	return secretsMatch(expected, signature)
}

/** Robert's `outcome.set` webhook. Anything else, or a project we never sent, is ignored. */
export async function applyRobertWebhook(body: string): Promise<void> {
	const payload = webhookSchema.parse(JSON.parse(body))
	if (payload.event !== "outcome.set" || !payload.outcome || !payload.projectId) return
	const check = await db.orm.public.TelescreenCheck.where({ robertId: payload.projectId })
		.select("id", "outcomeAt", "reviewFields", "reviewNote", "trustScore")
		.first()
	if (!check) return
	const { outcome } = payload
	// A delivery older than the one already recorded is a replay inside the signature window. The newer result is the one that stands, so the replay is dropped rather than writing an old decision back over it.
	const reviewedAt = outcome.reviewedAt ?? null
	if (reviewedAt && check.outcomeAt && Date.parse(check.outcomeAt) >= Date.parse(reviewedAt)) return
	const score = outcome.trustScore ?? null
	const fraud = score !== null && score <= FRAUD_MAX_SCORE
	await db.orm.public.TelescreenCheck.where({ id: check.id }).updateFirst({
		outcomeAt: reviewedAt,
		outcomeReason: outcome.reason ?? null,
		outcomeStatus: outcome.status ?? null,
		reviewFields: outcome.reviewFields ? json(outcome.reviewFields) : (check.reviewFields ?? undefined),
		reviewNote: fraud ? (outcome.reason ?? null) : check.reviewNote,
		robertState: fraud ? "rejected_fraud" : "decided",
		syncedAt: nowText(),
		trustScore: score ?? check.trustScore,
	})
}

/** Pull every unresolved project's trust score and outcome from Robert. */
export async function syncRobert(): Promise<{ failed: number; updated: number }> {
	const rows = await db.orm.public.TelescreenCheck.where(check => check.robertId.isNotNull())
		.select("id", "robertId", "robertState", "themeProjectId", "trustScore", "updatedAt")
		.all()
	const unresolved = new Map(rows.filter(row => UNRESOLVED.has(row.robertState)).map(row => [row.robertId, row]))
	let updated = 0
	let failed = 0
	if (unresolved.size === 0) return { failed, updated }

	for (let offset = 0; ; ) {
		const page = z
			.object({ projects: z.array(z.unknown()), total: z.number() })
			.parse(await robertRequest("GET", `projects?limit=${PAGE_SIZE}&offset=${offset}`))
		for (const raw of page.projects) {
			const parsed = robertProjectSchema.safeParse(raw)
			const check = parsed.success ? unresolved.get(parsed.data.id) : undefined
			if (!parsed.success || !check) continue
			try {
				await applyRobertProject(check, parsed.data, check.updatedAt)
				updated++
			} catch (err) {
				failed++
				console.error(`[robert] sync failed for ${parsed.data.id}:`, err)
			}
		}
		offset += page.projects.length
		if (page.projects.length === 0 || offset >= page.total) break
	}
	return { failed, updated }
}
