import { and, or } from "@prisma/orm-postgres/orm-client"
import { after } from "next/server"
import { recomputeActiveDays, recomputeWeek } from "@/lib/analytics"
import { AuditAction } from "@/lib/audit"
import { scheduledWeekFor } from "@/lib/config/program"
import { lockUserCredit } from "@/lib/currency"
import { HoursSource, MediaType, Phase, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { refreshOverlap } from "@/lib/hours"
import { replaceJournalImageUrl } from "@/lib/journal-image-repair"
import { verifyOwnTimelapses } from "@/lib/lapse"
import { lockKey } from "@/lib/locks"
import { EDITABLE_PHASE_STATUSES, statusFor } from "@/lib/phase"
import db from "@/lib/prisma8"
import {
	assertWeekStarted,
	deadlinePassedFor,
	designStillOpen,
	getProgramSettings,
	getSubmissionAccess,
	ignoresSchedule,
	isWeekOpen,
	SUBMISSIONS_CLOSED_MESSAGE,
	WEEK_CLOSED_MESSAGE,
	weekCloseFor,
	workedDayFor,
} from "@/lib/program"
import { scheduleRepoSync } from "@/lib/repo-sync"
import {
	assertNotRateLimited,
	assertPhaseEditable,
	logGateAudit,
	mustFound,
	ownProjectQuery,
} from "@/lib/rpc/router-helpers"
import { writeProcedure } from "@/lib/rpc/server"
import { sanitize } from "@/lib/sanitize"
import { cuid } from "@/lib/schemas/common"
import {
	MAX_SESSION_CONTENT,
	replaceMissingImageSchema,
	sessionCreateSchema,
	sessionUpdateSchema,
} from "@/lib/schemas/session"
import { reconcileSessionTimelapses } from "@/lib/session-timelapses"
import { recomputeStreak } from "@/lib/streak"
import { stampSessionTiming } from "@/lib/submissions"
import { formatDbTimestamp, parseDbTimestamp, parseNullableTimestamp } from "@/lib/time"
import { requireConfirmedUpload, requireConfirmedUploads } from "@/lib/uploads/confirmed"
import { isOwnedKey, objectExists, publicUrlFor } from "@/lib/uploads/r2"
import { keyFromStoredReference, parseObjectKey } from "@/lib/uploads/referenced"
import { warmupPhaseOf } from "@/lib/warmup"

/**
 * Journal entries against a project: logging a new one and correcting a finished one.
 *
 * Split from `routers/projects` only to keep each file reviewable; registered flat beside the project procedures. The list read and the entry delete stay REST (no browser caller fetches either – the trail snapshot carries entries).
 */

function loadOwnedSession(userId: string, projectId: string, sessionId: string) {
	return db.orm.public.WorkSession.where({ deletedAt: null, id: sessionId, themeProjectId: projectId })
		.where(session => session.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))))
		.include("themeProject", project => project.select("buildStatus", "designStatus", "theme"))
		.first()
}

/** A passed week's entries are the record it is judged on, so they stay put. */
function weekOpenFor(userId: string, projectId: string, session: { phase: Phase; themeProject: { theme: Theme } }) {
	return isWeekOpen(userId, projectId, scheduledWeekFor(session.themeProject.theme, session.phase))
}

export const projectSessionsRouter = {
	/**
	 * Log a journal entry against a project.
	 *
	 * One transaction: a session and the streak it feeds have to land together, or a rolled-back write leaves an inflated streak with nothing behind it. The gates above the transaction are the fast fail; the phase and week are re-read inside it immediately before the write.
	 */
	createSession: writeProcedure.input(sessionCreateSchema.extend({ id: cuid })).handler(async ({ context, input }) => {
		const project = mustFound(await ownProjectQuery(db, context.gate.user.id, input.id).first(), "Project not found")

		const access = await getSubmissionAccess(context.gate.user.id, input.id)
		if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)

		// A deleted reel still owed no longer holds journaling: its checkpoint stays visibly undone until re-recorded, but logging work is not made to wait on it.

		if (project.theme === Theme.WARMUP && input.phase !== warmupPhaseOf(project))
			throw new HttpError("VALIDATION_FAILED", "Entries on a warm-up project go on the phase it is submitted as")

		const week = scheduledWeekFor(project.theme, input.phase)
		await assertWeekStarted(week, context.gate.user.id)
		if (!(await isWeekOpen(context.gate.user.id, input.id, week)))
			throw new HttpError("WEEK_CLOSED", WEEK_CLOSED_MESSAGE)

		const phaseStatus = statusFor(project, input.phase)
		assertPhaseEditable(
			phaseStatus,
			"This phase is in review, so unsubmit before logging more work",
			"This phase has been submitted and decided, so new entries cannot be added",
		)

		// Evidence has to be the claimant's own. Keys are not secrets – the feed hands out a full video URL for every reel – so without this someone could attach a stranger's timelapse as proof of hours they did not work, which is the one thing the timelapse rule exists to make hard.
		const foreign = input.media.map(m => m.objectKey).filter(key => !isOwnedKey(context.gate.user.id, key))
		if (foreign.length > 0) throw new HttpError("VALIDATION_FAILED", "Those uploads are not yours")

		const mediaRecords = await requireConfirmedUploads(
			context.gate.user.id,
			input.media.map(m => m.objectKey),
			["sessions"],
		)
		for (const media of input.media) {
			const record = mediaRecords.get(media.objectKey)
			const kind = record?.contentType.startsWith("video/") ? MediaType.VIDEO : MediaType.IMAGE
			if (media.type !== kind)
				throw new HttpError("VALIDATION_FAILED", "That upload is not the kind of file it says it is")
		}

		// Timelapses are the same rule asked of Lapse: each must be the caller's own, published, and done processing. And one recording backs one session – otherwise the same footage could be offered as proof twice. That check is read-then-create, so it happens inside the transaction under a lock on the recording; two parallel submits of the same clip otherwise both pass it.
		const lapseIds = [...new Set(input.timelapses.map(t => t.lapseId))]
		const timelapses = await verifyOwnTimelapses(context.gate.user.id, lapseIds)

		const timing = await stampSessionTiming(new Date())
		// The day the entry is for: today, or the day it was worked if that is inside the current program week. Its week number is the same either way, so `timing` supplies that.
		const workedDay = workedDayFor(await getProgramSettings(), input.workedOn, new Date())

		const session = await db.transaction(async tx => {
			await lockKey(tx, `journal:${context.gate.user.id}`)
			await lockUserCredit(tx, context.gate.user.id)
			if (lapseIds.length > 0) {
				for (const lapseId of [...lapseIds].toSorted()) await lockKey(tx, `lapse:${lapseId}`)

				const taken = await tx.orm.public.SessionTimelapse.where(timelapse => timelapse.externalId.in(lapseIds))
					.where(timelapse =>
						timelapse.workSession.some(entry =>
							and(
								entry.deletedAt.isNull(),
								entry.themeProject.some(owner => owner.deletedAt.isNull()),
							),
						),
					)
					.select("externalId")
					.first()
				if (taken) {
					const title = timelapses.find(t => t.id === taken.externalId)?.title ?? "That timelapse"
					throw new HttpError("CONFLICT", `"${title}" already backs another journal entry`)
				}
			}

			// Owner and deletion are read again here: `deleteProject` takes the same journal lock, so an entry can never land on a project deleted meanwhile.
			const current = mustFound(
				await ownProjectQuery(tx, context.gate.user.id, input.id)
					.select("buildStatus", "designStatus", "submissionExtensionUntil")
					.first(),
				"Project not found",
			)
			const currentStatus = statusFor(current, input.phase)
			assertPhaseEditable(
				currentStatus,
				"This phase is in review, so unsubmit before logging more work",
				"This phase has been submitted and decided, so new entries cannot be added",
			)
			const weekUser = await tx.orm.public.User.whereUnique({ id: context.gate.user.id })
				.select("submissionExtensionUntil")
				.first()
			const weekExtension = await tx.orm.public.WeekExtension.whereUnique({ userId: context.gate.user.id, week })
				.select("submissionExtensionUntil")
				.first()
			const settings = await getProgramSettings()
			const closesAt = weekCloseFor(
				settings,
				week,
				weekUser?.submissionExtensionUntil ? parseDbTimestamp(weekUser.submissionExtensionUntil) : null,
				current.submissionExtensionUntil ? parseDbTimestamp(current.submissionExtensionUntil) : null,
				weekExtension?.submissionExtensionUntil ? parseDbTimestamp(weekExtension.submissionExtensionUntil) : null,
			)
			const closed = new Date() >= closesAt
			if (deadlinePassedFor(settings, week) || (closed && !(await ignoresSchedule(context.gate.user.id))))
				throw new HttpError("WEEK_CLOSED", WEEK_CLOSED_MESSAGE)

			if (input.hoursSource === HoursSource.MANUAL) {
				const { claimedToday } = await tx.orm.public.WorkSession.where({
					deletedAt: null,
					effectiveDate: workedDay,
					hoursSource: HoursSource.MANUAL,
				})
					.where(entry =>
						entry.themeProject.some(owner => and(owner.deletedAt.isNull(), owner.userId.eq(context.gate.user.id))),
					)
					.aggregate(a => ({ claimedToday: a.sum("hoursClaimed") }))
				if ((claimedToday ?? 0) + input.hoursClaimed > 24)
					throw new HttpError(
						"VALIDATION_FAILED",
						"That would put more than 24 hours of self-reported work on one day. Split it across the days it was worked.",
					)
			}

			const created = await tx.orm.public.WorkSession.create({
				content: input.content || null,
				effectiveDate: workedDay,
				hoursClaimed: input.hoursClaimed,
				hoursSource: input.hoursSource,
				phase: input.phase,
				themeProjectId: input.id,
				title: sanitize(input.title),
				weekNumber: timing.weekNumber,
			})
			if (input.media.length > 0)
				await tx.orm.public.SessionMedia.createAll(
					input.media.map((m, i) => {
						const record = mediaRecords.get(m.objectKey)
						return {
							byteSize: record?.byteSize ?? null,
							contentType: record?.contentType ?? null,
							objectKey: m.objectKey,
							sortOrder: i,
							type: m.type,
							workSessionId: created.id,
						}
					}),
				)
			if (timelapses.length > 0)
				await tx.orm.public.SessionTimelapse.createAll(
					timelapses.map(t => ({
						coveredSeconds: t.durationSeconds,
						externalId: t.id,
						hackatimeProject: t.hackatimeProject,
						playbackUrl: t.playbackUrl,
						recordedAt: formatDbTimestamp(new Date(t.createdAt)),
						thumbnailUrl: t.thumbnailUrl,
						workSessionId: created.id,
					})),
				)
			await recomputeStreak(tx, context.gate.user.id)
			const full = await tx.orm.public.WorkSession.whereUnique({ id: created.id })
				.include("media")
				.include("timelapses")
				.firstOrThrow()
			return { ...full, media: full.media ?? [], timelapses: full.timelapses ?? [] }
		})

		await logGateAudit(context.gate, {
			action: AuditAction.USER_CREATE_SESSION,
			metadata: {
				hoursClaimed: input.hoursClaimed,
				hoursSource: input.hoursSource,
				phase: input.phase,
				themeProjectId: input.id,
			},
			targetId: session.id,
			targetType: "WorkSession",
		})

		// Deferred: the session is committed, so a recompute failure must not answer 500 for a write that landed (a retry would mint a second entry). The streak already recomputed in-transaction above; the week and active-day rollups converge on the next write or hourly refresh.
		after(async () => {
			try {
				await recomputeWeek(context.gate.user.id, session.weekNumber)
				await recomputeActiveDays(context.gate.user.id)
			} catch (err) {
				console.error("[session] post-create recompute failed:", err)
			}
		})

		after(() => scheduleRepoSync(input.id))
		if (timelapses.length > 0) after(() => refreshOverlap(input.id, input.phase))

		return { session }
	}),

	/**
	 * Replace one missing picture in a journal entry with a freshly uploaded one, without reopening the entry for editing.
	 *
	 * This exists for recovery from the upload-sweep incident: affected entries are often in closed or decided weeks, so the normal edit path refuses them. It is deliberately narrow — only a missing `sessions/<userId>/...` image already present in that owned entry's Markdown can be swapped, and the replacement must be a confirmed image upload in the caller's own sessions folder.
	 */
	replaceMissingImage: writeProcedure
		.input(replaceMissingImageSchema.extend({ id: cuid, sessionId: cuid }))
		.handler(async ({ context, input }) => {
			const userId = context.gate.user.id
			assertNotRateLimited(`journal-image-repair:${userId}`, "Slow down. Try again in a moment", 30, 60_000)
			const loaded = await loadOwnedSession(userId, input.id, input.sessionId)
			if (!loaded?.themeProject) throw new HttpError("NOT_FOUND", "Session not found")

			const oldKey = keyFromStoredReference(input.oldSrc, process.env.S3_PUBLIC_URL ?? "")
			const oldParts = oldKey === null ? null : parseObjectKey(oldKey)
			if (!oldKey || !oldParts || oldParts.folder !== "sessions" || oldParts.userId !== userId)
				throw new HttpError("VALIDATION_FAILED", "That is not a missing journal image in this entry")

			const newParts = parseObjectKey(input.newObjectKey)
			if (newParts?.folder !== "sessions" || newParts.userId !== userId || !isOwnedKey(userId, input.newObjectKey))
				throw new HttpError("VALIDATION_FAILED", "Choose an image uploaded to your own session folder")

			const confirmed = await requireConfirmedUpload(userId, input.newObjectKey, ["sessions"])
			if (!confirmed.contentType.startsWith("image/"))
				throw new HttpError("VALIDATION_FAILED", "That upload is not an image")

			if (input.newObjectKey !== oldKey && (await objectExists(oldKey)))
				throw new HttpError("VALIDATION_FAILED", "That image is still available")

			const newUrl = publicUrlFor(input.newObjectKey)
			if (!newUrl) throw new HttpError("NOT_CONFIGURED", "File uploads are not configured on this deployment")

			const initial = replaceJournalImageUrl(loaded.content ?? "", input.oldSrc, newUrl)
			if (initial.replaced === 0) throw new HttpError("NOT_FOUND", "That image is no longer in this entry")
			if (initial.content.length > MAX_SESSION_CONTENT)
				throw new HttpError("VALIDATION_FAILED", "That image link is too long for this entry")

			const updated = await db.transaction(async tx => {
				await lockKey(tx, `journal:${userId}`)
				const current = await tx.orm.public.WorkSession.where({
					deletedAt: null,
					id: input.sessionId,
					themeProjectId: input.id,
				})
					.where(session =>
						session.themeProject.some(project => and(project.deletedAt.isNull(), project.userId.eq(userId))),
					)
					.select("content")
					.first()
				if (!current) throw new HttpError("NOT_FOUND", "Session not found")
				const replacement = replaceJournalImageUrl(current.content ?? "", input.oldSrc, newUrl)
				if (replacement.replaced === 0) throw new HttpError("NOT_FOUND", "That image is no longer in this entry")
				if (replacement.content.length > MAX_SESSION_CONTENT)
					throw new HttpError("VALIDATION_FAILED", "That image link is too long for this entry")
				if (replacement.content !== (current.content ?? ""))
					await tx.orm.public.WorkSession.where({ id: input.sessionId }).updateFirst({ content: replacement.content })
				return replacement
			})

			await logGateAudit(context.gate, {
				action: AuditAction.USER_UPDATE_SESSION,
				metadata: {
					replacedImage: {
						from: input.oldSrc,
						projectId: input.id,
						to: newUrl,
					},
				},
				targetId: input.sessionId,
				targetType: "WorkSession",
			})
			after(() => scheduleRepoSync(input.id))

			return { content: updated.content, src: newUrl }
		}),

	/**
	 * Change a finished entry's words, hours, and timelapses. The node stays where it is – this is the same session, corrected, not another one.
	 */
	updateSession: writeProcedure
		.input(sessionUpdateSchema.extend({ id: cuid, sessionId: cuid }))
		.handler(async ({ context, input }) => {
			const { id, sessionId, ...data } = input

			const loaded = await loadOwnedSession(context.gate.user.id, id, sessionId)
			if (!loaded?.themeProject) throw new HttpError("NOT_FOUND", "Session not found")
			const session = { ...loaded, themeProject: loaded.themeProject }

			const access = await getSubmissionAccess(context.gate.user.id, id)
			if (!access.open) throw new HttpError("SUBMISSIONS_CLOSED", SUBMISSIONS_CLOSED_MESSAGE)
			const weekOpen = await weekOpenFor(context.gate.user.id, id, session)
			// Past the design deadline, a returned or reopened design can still have its entries corrected, but gains no hours.
			const editOnly =
				!weekOpen
				&& session.phase === Phase.DESIGN
				&& deadlinePassedFor(await getProgramSettings(), scheduledWeekFor(session.themeProject.theme, session.phase))
				&& (await designStillOpen(id))
			if (!weekOpen && !editOnly) throw new HttpError("WEEK_CLOSED", WEEK_CLOSED_MESSAGE)

			const phaseStatus = statusFor(session.themeProject, session.phase)
			assertPhaseEditable(
				phaseStatus,
				"This week is in review, so unsubmit it before editing its entries",
				"This week has been submitted and decided, so its entries are final",
			)
			if (session.hoursApproved !== null)
				throw new HttpError("PHASE_LOCKED", "This entry has been reviewed and can no longer be edited")

			const rows = await db.orm.public.SessionTimelapse.where({ workSessionId: sessionId })
				.select("externalId", "id")
				.all()
			const have = new Set(rows.flatMap(r => (r.externalId ? [r.externalId] : [])))
			const want = data.timelapses === undefined ? null : [...new Set(data.timelapses.map(t => t.lapseId))]
			const addIds = want ? want.filter(lapseId => !have.has(lapseId)) : []
			if (editOnly) {
				// A minute of slack: the sheet sends whole minutes, which can round a stored figure up.
				const addsHours = (data.hoursClaimed ?? 0) > session.hoursClaimed + 1 / 60
				const changesSource = data.hoursSource !== undefined && data.hoursSource !== session.hoursSource
				const movesDay = data.workedOn !== undefined && data.workedOn !== session.effectiveDate
				if (addsHours || changesSource || movesDay || addIds.length > 0)
					throw new HttpError(
						"WEEK_CLOSED",
						"The design deadline has passed, so this entry can be corrected but not given more hours, new timelapses or another day.",
					)
				if (data.hoursClaimed !== undefined) data.hoursClaimed = Math.min(data.hoursClaimed, session.hoursClaimed)
			}
			const fresh = (await verifyOwnTimelapses(context.gate.user.id, addIds)).map(t => ({
				durationSeconds: t.durationSeconds,
				hackatimeProject: t.hackatimeProject,
				id: t.id,
				playbackUrl: t.playbackUrl,
				recordedAt: t.createdAt,
				thumbnailUrl: t.thumbnailUrl,
				title: t.title,
			}))

			const movingDay = data.workedOn !== undefined && data.workedOn !== session.effectiveDate
			const nextDay = movingDay
				? workedDayFor(await getProgramSettings(), data.workedOn, new Date())
				: session.effectiveDate

			const updated = await db.transaction(async tx => {
				await lockKey(tx, `journal:${context.gate.user.id}`)
				if (want !== null) await reconcileSessionTimelapses(tx, sessionId, want, fresh)
				const nextSource = data.hoursSource ?? session.hoursSource
				const nextHours = data.hoursClaimed ?? session.hoursClaimed
				if (
					nextSource === HoursSource.MANUAL
					&& (data.hoursClaimed !== undefined || data.hoursSource !== undefined || movingDay)
				) {
					const { claimedToday } = await tx.orm.public.WorkSession.where({
						deletedAt: null,
						effectiveDate: nextDay,
						hoursSource: HoursSource.MANUAL,
					})
						.where(s =>
							s.themeProject.some(owner => and(owner.deletedAt.isNull(), owner.userId.eq(context.gate.user.id))),
						)
						.where(s => s.id.neq(sessionId))
						.aggregate(a => ({ claimedToday: a.sum("hoursClaimed") }))
					if ((claimedToday ?? 0) + nextHours > 24)
						throw new HttpError(
							"VALIDATION_FAILED",
							"That would put more than 24 hours of self-reported work on one day. Split it across the days it was worked.",
						)
				}
				const changed = await tx.orm.public.WorkSession.where({ deletedAt: null, id: sessionId, themeProjectId: id })
					.where(row => row.hoursApproved.isNull())
					.where(row =>
						or(
							and(
								row.phase.eq(Phase.DESIGN),
								row.themeProject.some(project => project.designStatus.in(EDITABLE_PHASE_STATUSES)),
							),
							and(
								row.phase.eq(Phase.BUILD),
								row.themeProject.some(project => project.buildStatus.in(EDITABLE_PHASE_STATUSES)),
							),
						),
					)
					.updateAndCount({
						...(data.title === undefined ? {} : { title: sanitize(data.title) }),
						...(data.content === undefined ? {} : { content: data.content || null }),
						...(data.hoursClaimed === undefined ? {} : { hoursClaimed: data.hoursClaimed }),
						...(data.hoursSource === undefined ? {} : { hoursSource: data.hoursSource }),
						...(movingDay ? { effectiveDate: nextDay } : {}),
					})
				if (changed !== 1) throw new HttpError("PHASE_LOCKED", "This week moved while its entry was being edited")
				return tx.orm.public.WorkSession.whereUnique({ id: sessionId }).firstOrThrow()
			})

			await logGateAudit(context.gate, {
				action: AuditAction.USER_UPDATE_SESSION,
				metadata: {
					after: { hoursClaimed: updated.hoursClaimed, timelapses: want ?? [...have], title: updated.title },
					before: { hoursClaimed: session.hoursClaimed, timelapses: [...have], title: session.title },
				},
				targetId: sessionId,
				targetType: "WorkSession",
			})

			// Deferred like create's: the edit is committed, so a recompute failure is a logged side effect, not a 500 that invites a confusing retry.
			after(async () => {
				try {
					if (data.hoursClaimed !== undefined || data.hoursSource !== undefined || data.timelapses !== undefined)
						await recomputeWeek(context.gate.user.id, session.weekNumber)
					if (data.hoursClaimed !== undefined || movingDay) await recomputeActiveDays(context.gate.user.id)
				} catch (err) {
					console.error("[session] post-update recompute failed:", err)
				}
			})

			if (want !== null) after(() => refreshOverlap(id, session.phase))
			after(() => scheduleRepoSync(id))

			return {
				session: {
					...updated,
					createdAt: parseDbTimestamp(updated.createdAt).toISOString(),
					deletedAt: parseNullableTimestamp(updated.deletedAt)?.toISOString() ?? null,
					reviewedAt: parseNullableTimestamp(updated.reviewedAt)?.toISOString() ?? null,
				},
			}
		}),
}
