import { and } from "@prisma/orm-postgres/orm-client"
import { z } from "zod"
import { HttpError } from "@/lib/errors"
import { type LapseTimelapse, listMyTimelapses, verifyOwnTimelapsesById } from "@/lib/lapse"
import db from "@/lib/prisma8"
import { sessionProcedure } from "@/lib/rpc/server"
import { MAX_CLIP_REF_LENGTH, MAX_SESSION_TIMELAPSES } from "@/lib/schemas/session"

/**
 * The journal picker's Lapse reads: the caller's published timelapses, and turning stored clip refs back into picker items.
 *
 * Both stay read procedures a suspended maker may call, as the routes were session reads. The resolve read is bounded per call (each id costs a Lapse round trip) and falls back to pinning whatever it cannot re-verify, so an edit never drops evidence because Lapse moved.
 */

const listInput = z
	.object({
		// An opaque upstream cursor, bounded so a junk value cannot be forwarded unbounded to Lapse.
		cursor: z.string().min(1).max(2048).optional(),
		forSession: z.string().min(1).max(64).optional(),
	})
	.strict()

const resolveInput = z
	.object({
		forSession: z.string().min(1).max(64).optional(),
		// Bounded before the split below allocates one array entry per piece: at most the clips an entry can
		// hold, each at most the ref length, plus their separators.
		ids: z.string().max(MAX_SESSION_TIMELAPSES * (MAX_CLIP_REF_LENGTH + 2)),
	})
	.strict()

export const lapseRouter = {
	/**
	 * The caller's published Lapse timelapses, each flagged whether a session already claims it.
	 *
	 * `forSession` names the entry being edited, whose own clips read as free; anything else's stays claimed. The session has to be theirs, or the exclusion is ignored.
	 */
	list: sessionProcedure.input(listInput).handler(async ({ context, input }) => {
		const page = await listMyTimelapses(context.gate.user.id, input.cursor)

		let excludeSession: string | null = null
		if (input.forSession) {
			const own = await db.orm.public.WorkSession.where({ deletedAt: null, id: input.forSession })
				.where(session =>
					session.themeProject.some(project =>
						and(project.deletedAt.isNull(), project.userId.eq(context.gate.user.id)),
					),
				)
				.select("id")
				.first()
			if (own) excludeSession = own.id
		}

		const used = await db.orm.public.SessionTimelapse.where(timelapse =>
			timelapse.externalId.in(page.timelapses.map(t => t.id)),
		)
			.where(timelapse =>
				timelapse.workSession.some(session =>
					and(
						session.deletedAt.isNull(),
						session.themeProject.some(project => project.deletedAt.isNull()),
						...(excludeSession ? ([session.id.neq(excludeSession)] as const) : []),
					),
				),
			)
			.select("externalId")
			.all()
		const attached = new Set(used.map(u => u.externalId))

		return {
			nextCursor: page.nextCursor,
			timelapses: page.timelapses.map(t => ({
				attached: attached.has(t.id),
				createdAt: t.createdAt,
				durationSeconds: t.durationSeconds,
				hackatimeProject: t.hackatimeProject,
				id: t.id,
				processing: t.playbackUrl === null,
				thumbnailUrl: t.thumbnailUrl,
				title: t.title,
				visibility: t.visibility,
			})),
		}
	}),

	/**
	 * Turn stored clip refs back into picker items, for editing an entry.
	 *
	 * Ids this session claimed on Lapse that still verify come back `resolved`; ones Lapse no longer vouches for come back `pinned` (the edit keeps them without re-checking); anything else comes back `legacy` and is never touched.
	 */
	resolve: sessionProcedure.input(resolveInput).handler(async ({ context, input }) => {
		const ids = input.ids
			.split(",")
			.map(s => s.trim())
			.filter(Boolean)
			.slice(0, MAX_SESSION_TIMELAPSES)
		if (ids.length === 0) throw new HttpError("VALIDATION_FAILED", "Name the timelapses to resolve")
		if (ids.some(id => id.length > MAX_CLIP_REF_LENGTH))
			throw new HttpError("VALIDATION_FAILED", "Those timelapses could not be read")

		let ownExternalIds = new Set<string>()
		if (input.forSession) {
			const session = await db.orm.public.WorkSession.where({ deletedAt: null, id: input.forSession })
				.where(s =>
					s.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(context.gate.user.id))),
				)
				.select("id")
				.first()
			if (!session) throw new HttpError("NOT_FOUND", "Session not found")
			const rows = await db.orm.public.SessionTimelapse.where({ workSessionId: input.forSession })
				.where(timelapse => timelapse.externalId.in(ids))
				.select("externalId")
				.all()
			ownExternalIds = new Set(rows.flatMap(r => (r.externalId ? [r.externalId] : [])))
		}

		const resolved: {
			id: string
			title: string
			durationSeconds: number
			visibility: "PUBLIC" | "UNLISTED" | "FAILED_PROCESSING"
			createdAt: number
			thumbnailUrl: string | null
			hackatimeProject: string | null
			processing: boolean
			attached: boolean
		}[] = []
		const pinned: string[] = []
		const legacy: string[] = []

		// One batched verification for every claimed clip, rather than a Lapse round trip in sequence per clip. A wholesale failure (no link, Lapse down) pins everything claimed, exactly as a per-clip refusal did.
		const ownIds = ids.filter(id => ownExternalIds.has(id))
		let verified: Awaited<ReturnType<typeof verifyOwnTimelapsesById>>
		try {
			verified =
				ownIds.length > 0
					? await verifyOwnTimelapsesById(context.gate.user.id, ownIds)
					: new Map<string, LapseTimelapse>()
		} catch (err) {
			console.error("[lapse] resolve verification failed; claimed clips pinned:", err)
			verified = new Map<string, LapseTimelapse>()
		}

		for (const id of ids) {
			if (!ownExternalIds.has(id)) {
				legacy.push(id)
				continue
			}
			const t = verified.get(id)
			if (!t) {
				pinned.push(id)
				continue
			}
			resolved.push({
				attached: false,
				createdAt: t.createdAt,
				durationSeconds: t.durationSeconds,
				hackatimeProject: t.hackatimeProject,
				id: t.id,
				processing: t.playbackUrl === null,
				thumbnailUrl: t.thumbnailUrl,
				title: t.title,
				visibility: t.visibility,
			})
		}

		return { legacy, pinned, resolved }
	}),
}
