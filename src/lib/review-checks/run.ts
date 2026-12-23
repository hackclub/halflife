import "server-only"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Phase } from "@/lib/enums"
import db from "@/lib/prisma8"
import {
	type Approval,
	deflationDigest,
	designApproval,
	featuresDigest,
	recordingsOf,
	watchDigest,
} from "@/lib/review-checks/approval"
import { CHECK_MODEL, ClaudeUnavailableError, claudeConfigured } from "@/lib/review-checks/claude"
import { draftDeflation } from "@/lib/review-checks/deflation"
import { draftFeatures } from "@/lib/review-checks/features"
import { watchRecording } from "@/lib/review-checks/lapse-watch"
import {
	type DeflationResult,
	type FeaturesResult,
	FeaturesResultSchema,
	type ReviewCheckKind,
	type WatchResult,
	WatchResultSchema,
} from "@/lib/review-checks/results"
import { waitingApprovals } from "@/lib/review-platform/unified-queue"
import { preview } from "@/lib/text"

/** Projects worked on at once. Each has one Claude call or one video being read at a time, and most of that is the video, so there are more of them than calls Claude takes at once. */
const WORKERS = 8
/** Failures in a row that mean something other than the projects is wrong. */
const FAILURES_IN_A_ROW = 3

/** One run's progress: what it has done, and whether it should start anything more. */
class Run {
	readonly done: { [_ in ReviewCheckKind]: number } = { deflation: 0, features: 0, lapse_watch: 0 }
	failed = 0
	stoppedBy: string | null = null
	private inARow = 0

	constructor(private readonly deadline: number) {}

	get stopped(): boolean {
		if (this.stoppedBy === null && Date.now() >= this.deadline) this.stoppedBy = "out of time"
		return this.stoppedBy !== null
	}

	/** Do one check in a folder of its own and keep its answer, or why there is none. Claude being unavailable keeps nothing, so the next run tries again. */
	async check(
		kind: ReviewCheckKind,
		projectId: string,
		inputDigest: string,
		work: (dir: string) => Promise<DeflationResult | FeaturesResult | WatchResult>,
	): Promise<void> {
		if (this.stopped) return
		const dir = await mkdtemp(join(tmpdir(), "review-check-"))
		const row = { inputDigest, kind, model: CHECK_MODEL, themeProjectId: projectId }
		try {
			const result = await work(dir)
			await db.orm.public.ReviewCheck.create({ ...row, result: { ...result } })
			this.done[kind]++
			this.inARow = 0
			console.log(`${kind} ${projectId}: done`)
		} catch (err) {
			const message = err instanceof Error ? preview(err.message, 300) : "Something went wrong"
			if (err instanceof ClaudeUnavailableError) {
				this.stoppedBy ??= message
				return
			}
			this.failed++
			console.error(`${kind} ${projectId}: ${message}`)
			await db.orm.public.ReviewCheck.create({ ...row, error: message })
			if (++this.inARow >= FAILURES_IN_A_ROW) this.stoppedBy ??= `${this.inARow} checks in a row failed`
		} finally {
			await rm(dir, { force: true, recursive: true })
		}
	}
}

async function each<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
	const left = [...items]
	await Promise.all(
		Array.from({ length: WORKERS }, async () => {
			for (let item = left.shift(); item !== undefined; item = left.shift()) await work(item)
		}),
	)
}

const checksOf = (projectId: string) =>
	db.orm.public.ReviewCheck.where({ themeProjectId: projectId }).select("inputDigest", "kind", "result").all()

async function draftFeaturesFor(run: Run, approval: Approval): Promise<void> {
	const inputDigest = featuresDigest(approval)
	const checks = await checksOf(approval.projectId)
	if (checks.some(check => check.kind === "features" && check.inputDigest === inputDigest)) return
	await run.check("features", approval.projectId, inputDigest, dir => draftFeatures(approval, dir))
}

/** Watch every recording in the journal that hasn't been, then draft the deflation from what they show. */
async function draftDeflationFor(run: Run, approval: Approval): Promise<void> {
	const inputDigest = deflationDigest(approval)
	const before = await checksOf(approval.projectId)
	if (before.some(check => check.kind === "deflation" && check.inputDigest === inputDigest)) return
	if (approval.entries.length === 0) return
	const known = new Set(before.filter(check => check.kind === "lapse_watch").map(check => check.inputDigest))
	const recordings = recordingsOf(approval)
	for (const { entry, recording } of recordings) {
		const digest = watchDigest(recording.id)
		if (!known.has(digest))
			await run.check("lapse_watch", approval.projectId, digest, dir => watchRecording(approval, entry, recording, dir))
	}
	// Cut short, some recordings are still unwatched, and a draft without them would have to be made again.
	if (run.stopped) return

	const checks = await checksOf(approval.projectId)
	const resultOf = (kind: ReviewCheckKind, digest: string): unknown =>
		checks.find(check => check.kind === kind && check.inputDigest === digest)?.result
	const watched = new Map<string, WatchResult>()
	for (const { recording } of recordings) {
		const watch = WatchResultSchema.safeParse(resultOf("lapse_watch", watchDigest(recording.id))).data
		if (watch) watched.set(recording.id, watch)
	}
	const features = FeaturesResultSchema.safeParse(resultOf("features", featuresDigest(approval))).data ?? null
	await run.check("deflation", approval.projectId, inputDigest, dir =>
		draftDeflation(approval, { features, watched }, dir),
	)
}

/**
 * Draft what every design waiting at T2 is missing: its technical features first, since they are quick and an admin can use them on their own, then its deflation, oldest approval first.
 *
 * Nothing is started after `limitMs`, and what was started is finished. A run picks up where the last one stopped, which is also what drafts the queue as it stood when these checks were added.
 */
export async function runReviewChecks(limitMs: number): Promise<{ failed: number }> {
	if (!claudeConfigured()) {
		console.log("Claude isn't configured, so there is nothing to do")
		return { failed: 0 }
	}
	const waiting = (await waitingApprovals()).filter(item => item.phase === Phase.DESIGN)
	const approvals = (await Promise.all(waiting.map(item => designApproval(item.id)))).filter(
		approval => approval !== null,
	)
	const run = new Run(Date.now() + limitMs)
	await each(approvals, approval => draftFeaturesFor(run, approval))
	await each(approvals, approval => draftDeflationFor(run, approval))
	const { deflation, features, lapse_watch: watched } = run.done
	console.log(
		`${approvals.length} design(s) waiting at T2: drafted ${features} technical features and ${deflation} deflation(s), watched ${watched} recording(s), ${run.failed} failed${run.stoppedBy ? `. Stopped: ${run.stoppedBy}` : ""}`,
	)
	return { failed: run.failed }
}
