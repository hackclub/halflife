import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { cache } from "react"
import type { Models } from "@/app/generated/prisma8/contract.d"
import {
	DEFAULT_EVENT_START_DATE,
	DEFAULT_PROGRAM_TIMEZONE,
	DESIGN_WEEKS,
	scheduledWeekFor,
	TOTAL_WEEKS,
} from "@/lib/config/program"
import { Phase, PhaseStatus, ReviewResult, Role, type Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import { getUserRoles, hasRole } from "@/lib/permissions"
import db, { type DbOrTx } from "@/lib/prisma8"
import { isPhaseDecided } from "@/lib/project-lock"
import {
	calendarDayNumber,
	DAY_MS,
	effectiveDateFor,
	formatDbTimestamp,
	parseDbTimestamp,
	parseNullableTimestamp,
	utcCalendarDay,
	zonedWallTime,
} from "@/lib/time"

/** The program settings row, with timestamps as Dates. Parsed from the PostgreSQL text Prisma 8 returns. */
export interface ProgramSettings {
	airtableSyncEnabled: boolean
	autoTakedownReportThreshold: number
	buildSubmissionsLastDay: string | null
	designSubmissionsLastDay: string | null
	eventStartDate: Date
	grantReissueEnabled: boolean
	id: string
	programTimezone: string
	repoSyncEnabled: boolean
	reviewClaimTtlMinutes: number
	shopClosesAt: Date | null
	shopGraceDays: number
	shopOpen: boolean
	submissionsCloseAt: Date | null
	submissionsOpen: boolean
	updatedAt: Date
}

function toProgramSettings(row: Models.public_ProgramSettings): ProgramSettings {
	return {
		airtableSyncEnabled: row.airtableSyncEnabled,
		autoTakedownReportThreshold: row.autoTakedownReportThreshold,
		buildSubmissionsLastDay: row.buildSubmissionsLastDay ?? null,
		designSubmissionsLastDay: row.designSubmissionsLastDay ?? null,
		eventStartDate: parseDbTimestamp(row.eventStartDate),
		grantReissueEnabled: row.grantReissueEnabled,
		id: row.id,
		programTimezone: row.programTimezone,
		repoSyncEnabled: row.repoSyncEnabled,
		reviewClaimTtlMinutes: row.reviewClaimTtlMinutes,
		shopClosesAt: parseNullableTimestamp(row.shopClosesAt),
		shopGraceDays: row.shopGraceDays,
		shopOpen: row.shopOpen,
		submissionsCloseAt: parseNullableTimestamp(row.submissionsCloseAt),
		submissionsOpen: row.submissionsOpen,
		updatedAt: parseDbTimestamp(row.updatedAt),
	}
}

/**
 * Re-exported rather than kept here: the check itself belongs next to the other shape helpers, because a zone is validated where it is typed and this module is server-only.
 */
export { isTimeZone } from "@/lib/schemas/common"
export { effectiveDateFor } from "@/lib/time"

/**
 * The settings row is created on demand so a fresh database is usable without a seed step having run first.
 *
 * Read once per server render: the layout's snapshot, the page, the week number and the access gates all ask for it, and each asking was a round trip. Nothing writes the row and then reads it back in the same render.
 */
export const getProgramSettings = cache(async (): Promise<ProgramSettings> => {
	const existing = await db.orm.public.ProgramSettings.whereUnique({ id: "singleton" }).first()
	if (existing) return toProgramSettings(existing)
	const created = await db.orm.public.ProgramSettings.create({
		eventStartDate: formatDbTimestamp(new Date(`${DEFAULT_EVENT_START_DATE}T00:00:00.000Z`)),
		id: "singleton",
		programTimezone: DEFAULT_PROGRAM_TIMEZONE,
	})
	return toProgramSettings(created)
})

/**
 * Program week for a date, in the program's timezone.
 *
 * Week 1 is the seven days from eventStartDate. Returns 0 before the program opens and TOTAL_WEEKS + 1 or higher after it ends, so callers can distinguish "not started" from "over" without a second query.
 *
 * Counted in calendar days rather than elapsed milliseconds: a week flips at program-timezone midnight, the same instant `weekOpensAt` starts the next. Counting from the UTC epoch would stamp the last four or five hours of every Sunday evening in New York – the hours people actually journal in – into the next week while the current one is still open.
 *
 * The start is anchored to its UTC calendar date, which is what `eventStartDate` stores (see `weekClosesAt`), while the moment being placed is read in the program's timezone.
 */
export function weekNumberForDate(start: Date, date: Date, timeZone: string): number {
	const elapsed = calendarDayNumber(date, timeZone) - utcCalendarDay(start)
	if (elapsed < 0) return 0
	return Math.floor(elapsed / 7) + 1
}

/**
 * The span a program week covers, in the program's own timezone: the midnight its first day opens at, and the 11:59 PM its last day closes at.
 *
 * Derived from `weekOpensAt` and `weekClosesAt` rather than counted in elapsed milliseconds from the start date, because those are the instants the server enforces. A range that ended hours before the deadline it describes would tell a client the week closed early, and counting UTC instants drifts by an hour across a daylight-saving change.
 */
export function weekDateRange(
	settings: Pick<
		ProgramSettings,
		"buildSubmissionsLastDay" | "designSubmissionsLastDay" | "eventStartDate" | "programTimezone"
	>,
	week: number,
): { start: Date; end: Date } | null {
	if (week < 1 || week > TOTAL_WEEKS) return null
	return { end: scheduledCloseFor(settings, week), start: weekOpensAt(settings, week) }
}

/**
 * Midnight after a program week's last day, in the program's timezone, so it is the same instant in New York as on a server in Frankfurt.
 *
 * `eventStartDate` is stored as UTC midnight of the calendar day the program opens (the admin form reads it back with `toISOString().slice(0, 10)`), so its UTC date is the program's first day, and week N's last day is 7N - 1 days after it.
 */
function midnightAfterWeek(settings: Pick<ProgramSettings, "eventStartDate" | "programTimezone">, week: number): Date {
	const start = settings.eventStartDate
	// The Monday after the week, as a wall-clock midnight in the program zone.
	const wall = Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate() + week * 7)
	return zonedWallTime(wall, settings.programTimezone)
}

/** Midnight at the start of the day `at` falls on in `timeZone`. */
export function startOfDay(at: Date, timeZone: string): Date {
	const [year, month, day] = effectiveDateFor(at, timeZone).split("-")
	return zonedWallTime(Date.UTC(Number(year), Number(month) - 1, Number(day)), timeZone)
}

/** How far before midnight a week closes: the deadline is 11:59 PM, not 12:00 AM. */
const CLOSE_BEFORE_MIDNIGHT_MS = 60 * 1000

/**
 * The moment a program week stops taking work: 11:59 PM on its last day, in the program's timezone. Anything at 11:59 or later is refused; the minute to midnight belongs to no week.
 *
 * Build weeks run as one block: every week after the design weeks closes together when the last week closes, so makers can build in any order across the back half. Design weeks still close one at a time.
 */
export function weekClosesAt(
	settings: Pick<ProgramSettings, "eventStartDate" | "programTimezone">,
	week: number,
): Date {
	const lastDay = week > DESIGN_WEEKS && week <= TOTAL_WEEKS ? TOTAL_WEEKS : week
	return new Date(midnightAfterWeek(settings, lastDay).getTime() - CLOSE_BEFORE_MIDNIGHT_MS)
}

/**
 * The moment design phases stop taking hand-ins: 11:59 PM on the day the admins set, in the programme's timezone, the same minute a week closes. Null when no deadline is set.
 *
 * It sits over every extension but time staff give one project (see `assertDesignOpen`).
 */
export function designSubmissionsCloseAt(
	settings: Pick<ProgramSettings, "designSubmissionsLastDay" | "programTimezone">,
): Date | null {
	return closeOnDay(settings.designSubmissionsLastDay, settings.programTimezone)
}

/**
 * 11:59 PM on a `YYYY-MM-DD` day in the program's timezone, or null for no day. The same minute a week closes.
 */
export function closeOnDay(day: string | null, timeZone: string): Date | null {
	if (!day) return null
	const [year, month, date] = day.split("-")
	const nextMidnight = zonedWallTime(Date.UTC(Number(year), Number(month) - 1, Number(date) + 1), timeZone)
	return new Date(nextMidnight.getTime() - CLOSE_BEFORE_MIDNIGHT_MS)
}

/** The moment build weeks stop taking work. Null when no build deadline is set. */
function buildSubmissionsCloseAt(
	settings: Pick<ProgramSettings, "buildSubmissionsLastDay" | "programTimezone">,
): Date | null {
	return closeOnDay(settings.buildSubmissionsLastDay, settings.programTimezone)
}

/**
 * The hard deadline over one curriculum week, with the kind that names it: the design deadline over the design weeks, the build deadline over the build weeks. Null for a week neither reaches, the warm-up included.
 */
export function deadlineForWeek(
	settings: Pick<ProgramSettings, "buildSubmissionsLastDay" | "designSubmissionsLastDay" | "programTimezone">,
	week: number,
): { at: Date; kind: "build" | "design" } | null {
	if (week < 1 || week > TOTAL_WEEKS) return null
	if (week <= DESIGN_WEEKS) {
		const at = designSubmissionsCloseAt(settings)
		return at && { at, kind: "design" }
	}
	const at = buildSubmissionsCloseAt(settings)
	return at && { at, kind: "build" }
}

/**
 * When a week closes before anyone's extension: the build deadline for the build weeks, which all close on it, and the schedule for the design weeks and the warm-up. Extensions are added on top of this in `weekCloseFor`.
 */
export function scheduledCloseFor(
	settings: Pick<
		ProgramSettings,
		"buildSubmissionsLastDay" | "designSubmissionsLastDay" | "eventStartDate" | "programTimezone"
	>,
	week: number,
): Date {
	const deadline = deadlineForWeek(settings, week)
	return deadline?.kind === "build" ? deadline.at : weekClosesAt(settings, week)
}

/**
 * Whether the hard deadline over a week is behind us: the design deadline over the design weeks, the build deadline over the build weeks. The admin waiver ends there. Nothing reopens a build week after it; a design week reopens only by hand (see `weekCloseFor`).
 */
export function deadlinePassedFor(
	settings: Pick<ProgramSettings, "buildSubmissionsLastDay" | "designSubmissionsLastDay" | "programTimezone">,
	week: number,
	now: Date = new Date(),
): boolean {
	const deadline = deadlineForWeek(settings, week)
	return deadline !== null && now >= deadline.at
}

/**
 * Whether this maker has an approved design (on a project that still exists).
 *
 * The shipping-address and identity reminders both gate on exactly this – an approved design is what
 * grants and shop orders wait on – so the existence query lives here once rather than in each reminder.
 */
export async function hasApprovedDesign(userId: string): Promise<boolean> {
	const approved = await db.orm.public.ThemeProject.where({
		deletedAt: null,
		designStatus: PhaseStatus.approved,
		userId,
	})
		.select("id")
		.first()
	return Boolean(approved)
}

/**
 * The resubmission grace announced in #half-life-bulletin on 2026-12-17: a design returned from the start of `from` up to the design deadline can be fixed and handed in again until the end of `until`, in the programme's timezone. A return after the deadline is final.
 */
const DESIGN_RETURN_GRACE = { from: "2026-12-17", until: "2026-12-25" } as const

/**
 * When a design closes, given when it was last returned: the grace close for a return inside the grace window, otherwise the design deadline. Null when no deadline is set.
 */
function designCloseAfterReturn(
	settings: Pick<ProgramSettings, "designSubmissionsLastDay" | "programTimezone">,
	returnedAt: Date | null,
): Date | null {
	const deadline = designSubmissionsCloseAt(settings)
	if (!deadline || !returnedAt) return deadline
	const [year, month, day] = DESIGN_RETURN_GRACE.from.split("-")
	const from = zonedWallTime(Date.UTC(Number(year), Number(month) - 1, Number(day)), settings.programTimezone)
	if (returnedAt < from || returnedAt >= deadline) return deadline
	return closeOnDay(DESIGN_RETURN_GRACE.until, settings.programTimezone)
}

/**
 * Designs reopened by hand along with an extra submission (see `UNCOUNTED_SUBMISSION_IDS`), keyed by project id: each can be changed and handed in again until the end of its day in the programme's timezone, past the deadline and the return grace. An extra submission stays open for one week from when it is given.
 */
export const DESIGN_REOPENED_UNTIL: { readonly [projectId: string]: string } = {
	// keyboard (Andy Jiang), given 2026-12-21.
	cmveql0mr09ux01rcfw99urbb: "2026-12-28",
	// DIY RC Airplane (James Funkhouser), given 2026-12-21.
	ri2x3fjtwdte50k5k8bvdgm9: "2026-12-28",
}

/** Until when staff have reopened one design by hand, or null when they have not: the later of `DESIGN_REOPENED_UNTIL` and the project's own `designReopenedUntil`. */
export function handReopenedUntil(
	settings: Pick<ProgramSettings, "programTimezone">,
	project: { designReopenedUntil: string | null; id: string },
): Date | null {
	const listed = closeOnDay(DESIGN_REOPENED_UNTIL[project.id] ?? null, settings.programTimezone)
	const granted = project.designReopenedUntil ? parseDbTimestamp(project.designReopenedUntil) : null
	return listed ? effectiveWeekClose(listed, granted) : granted
}

/** When the project's design was returned, if its latest design decision is a return; null otherwise. */
async function designReturnedAt(themeProjectId: string): Promise<Date | null> {
	const last = await db.orm.public.PhaseSubmission.where({ phase: Phase.DESIGN, themeProjectId })
		.orderBy(submission => submission.createdAt.desc())
		.select("resolvedAt", "resolvedResult")
		.first()
	return last?.resolvedResult === ReviewResult.RETURNED && last.resolvedAt ? parseDbTimestamp(last.resolvedAt) : null
}

/**
 * The latest moment one design can still be handed in: the design deadline, moved by `DESIGN_RETURN_GRACE` or a hand reopening. Null when no deadline is set. The server's refusal and the trail's locks both read this, so they cannot disagree.
 */
export function designHandInClose(
	settings: Pick<ProgramSettings, "designSubmissionsLastDay" | "programTimezone">,
	project: { designReopenedUntil: string | null; id: string },
	returnedAt: Date | null,
): Date | null {
	const close = designCloseAfterReturn(settings, returnedAt)
	if (!close) return null
	return effectiveWeekClose(close, handReopenedUntil(settings, project))
}

/**
 * Refuse a hand-in, or an edit to a design's details or parts list, once the hard deadline has passed. Journal entries are not held by it: they follow the week's own close (see `weekCloseFor`). A build is not affected. Admins are not exempt, and an admin's forced submit does not skip it.
 *
 * The only things that move it are `DESIGN_RETURN_GRACE`, for a design whose latest review returned it inside the grace window, and time given by staff: `DESIGN_REOPENED_UNTIL`, or the project's `designReopenedUntil`, which an extra submission and a project or week extension given by an admin all set. It is always one project's: nothing on the account moves it.
 */
export async function assertDesignOpen(themeProjectId?: string): Promise<void> {
	if (await designStillOpen(themeProjectId)) return
	const settings = await getProgramSettings()
	const deadline = designSubmissionsCloseAt(settings)
	if (!deadline) return
	throw new HttpError(
		"SUBMISSIONS_CLOSED",
		`The design deadline was the end of ${formatProgramDate(deadline, settings.programTimezone)}. This design can no longer be changed or submitted.`,
	)
}

/** Whether `assertDesignOpen` would let the design through: the deadline is ahead, or the grace or time given by staff still holds. */
export async function designStillOpen(themeProjectId?: string): Promise<boolean> {
	const settings = await getProgramSettings()
	const deadline = designSubmissionsCloseAt(settings)
	if (!deadline || new Date() < deadline) return true
	if (!themeProjectId) return false
	const project = await db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
		.select("designReopenedUntil", "id")
		.first()
	const closesAt = project && designHandInClose(settings, project, await designReturnedAt(themeProjectId))
	return Boolean(closesAt && new Date() < closesAt)
}

/**
 * The moment a program week starts taking work: midnight at the start of its Monday in the program's timezone, a minute after the week before it closes. Week 1's is the program's first midnight.
 *
 * The build block opens together: every week after the design weeks opens when the first build week opens. Week 0 is the warm-up, which is not scheduled and never waits.
 */
export function weekOpensAt(settings: Pick<ProgramSettings, "eventStartDate" | "programTimezone">, week: number): Date {
	const firstDay = week > DESIGN_WEEKS && week <= TOTAL_WEEKS ? DESIGN_WEEKS : week - 1
	return midnightAfterWeek(settings, firstDay)
}

/**
 * Refuse work on a curriculum week that has not opened. Nothing on the trail can be started early, the first checkpoint included; the client locks the same weeks, and this is what holds when a request goes around it.
 *
 * Week 0 is the warm-up, which is not scheduled and never waits. Admins never wait either (see `ignoresSchedule`).
 */
export async function assertWeekStarted(week: number, userId: string): Promise<void> {
	if (week < 1) return
	if (await ignoresSchedule(userId)) return
	const settings = await getProgramSettings()
	const opensAt = weekOpensAt(settings, week)
	if (new Date() < opensAt)
		throw new HttpError(
			"WEEK_NOT_STARTED",
			`Week ${week} opens on ${formatProgramDate(opensAt, settings.programTimezone)}.`,
		)
}

/**
 * Whether the calendar is waived for this user: true for admins, who can do any checkpoint whenever they want – before its week opens, after it has passed, and while submissions are switched off – so staff can walk the whole trail to test it or to help someone. It pairs with the sidebar's lock bypass, which opens the checkpoints in the browser; this is what lets the writes behind them land.
 *
 * Only timing is waived. Hour floors, repo checks, owed reels, review state and everything else a write answers to still apply. Read once per request, because one write can pass through several of these gates.
 */
export const ignoresSchedule = cache(
	async (userId: string): Promise<boolean> => hasRole(await getUserRoles(userId), Role.ADMIN),
)

/**
 * When a week closes for one participant's project: its scheduled close, or later if either extension column says so. The same two overrides that reopen submissions reopen a passed week, so an admin granting more time has one lever to pull rather than two.
 */
export function effectiveWeekClose(closesAt: Date, ...extensions: (Date | null | undefined)[]): Date {
	return extensions.reduce<Date>((latest, ext) => (ext && ext > latest ? ext : latest), closesAt)
}

/** The grants that can move one week's close for one maker. */
export interface WeekExtensions {
	projectUntil?: Date | null
	/** Until when staff reopened the week's design by hand. Null for a build week. */
	reopenedUntil?: Date | null
	userUntil?: Date | null
	weekUntil?: Date | null
}

/**
 * When a week closes for one participant.
 *
 * An extension on the project, the week or the account stops at the design deadline: returns and late joins write the first two on their own, and the account's would open every design at once. Only `reopenedUntil`, which staff set on one project, carries a design week past it. Nothing carries a build week past the build deadline.
 *
 * Every place that reads a week's close goes through this (the journal and hours gate, the trail's countdown and hours clipping), so they all agree on the same instant.
 */
export function weekCloseFor(
	settings: Pick<
		ProgramSettings,
		"buildSubmissionsLastDay" | "designSubmissionsLastDay" | "eventStartDate" | "programTimezone"
	>,
	week: number,
	{ projectUntil, reopenedUntil, userUntil, weekUntil }: WeekExtensions = {},
): Date {
	const extended = effectiveWeekClose(scheduledCloseFor(settings, week), projectUntil, userUntil, weekUntil)
	const deadline = deadlineForWeek(settings, week)
	if (deadline?.kind === "build") return deadline.at
	return effectiveWeekClose(deadline && extended > deadline.at ? deadline.at : extended, reopenedUntil)
}

/** Read the grants covering one week of one maker's project, on a given client so a transaction sees the rows it is about to write against. */
export async function loadWeekExtensions(
	client: DbOrTx,
	settings: Pick<ProgramSettings, "programTimezone">,
	userId: string,
	themeProjectId: string,
	week: number,
): Promise<WeekExtensions> {
	const [user, project, weekExtension] = await Promise.all([
		client.orm.public.User.whereUnique({ id: userId }).select("submissionExtensionUntil").first(),
		client.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
			.select("designReopenedUntil", "designReviewedAt", "designStatus", "id", "submissionExtensionUntil")
			.first(),
		client.orm.public.WeekExtension.whereUnique({ userId, week }).select("submissionExtensionUntil").first(),
	])
	let reopenedUntil = project && week <= DESIGN_WEEKS ? handReopenedUntil(settings, project) : null
	// Approval ends the design's extra time early. Left running, it would claim tracked time the build owns (see `measurePairOverlap`).
	const approvedAt =
		project?.designStatus === PhaseStatus.approved ? parseNullableTimestamp(project.designReviewedAt) : null
	if (reopenedUntil && approvedAt && approvedAt < reopenedUntil) reopenedUntil = approvedAt
	return {
		projectUntil: parseNullableTimestamp(project?.submissionExtensionUntil ?? null),
		reopenedUntil,
		userUntil: parseNullableTimestamp(user?.submissionExtensionUntil ?? null),
		weekUntil: parseNullableTimestamp(weekExtension?.submissionExtensionUntil ?? null),
	}
}

/** `weekCloseFor` with this maker's own grants read in. */
export async function makerWeekClose(
	client: DbOrTx,
	settings: Parameters<typeof weekCloseFor>[0],
	userId: string,
	themeProjectId: string,
	week: number,
): Promise<Date> {
	return weekCloseFor(settings, week, await loadWeekExtensions(client, settings, userId, themeProjectId, week))
}

export const WEEK_CLOSED_MESSAGE =
	"This week has passed! Submit what you have – its journal entries, hours and reels are frozen now. If you need more time, ask in the Slack channel."

/**
 * Whether work can still be logged against a project's week. Passed weeks can still be submitted – that is the whole point of closing them – but not added to, edited or trimmed.
 */
export async function isWeekOpen(userId: string, themeProjectId: string, week: number): Promise<boolean> {
	const settings = await getProgramSettings()
	// The admin waiver ends at the hard deadline: past it, staff need an extension like anyone else.
	if (!deadlinePassedFor(settings, week) && (await ignoresSchedule(userId))) return true
	return new Date() < (await makerWeekClose(db, settings, userId, themeProjectId, week))
}

export async function currentWeekNumber(): Promise<number> {
	const settings = await getProgramSettings()
	return weekNumberForDate(settings.eventStartDate, new Date(), settings.programTimezone)
}

/**
 * The days a journal entry may be dated to right now, as program-timezone `YYYY-MM-DD` strings.
 *
 * `today` is the latest allowed day: nothing is dated ahead of the clock. `earliest` is the first day of the current program week, so an entry can be backdated to a day it was worked within this week and no further. Before the program opens there is no week to backdate within, so only today is allowed.
 */
export function journalWindow(
	settings: Pick<ProgramSettings, "eventStartDate" | "programTimezone">,
	now: Date,
): { earliest: string; today: string } {
	const today = effectiveDateFor(now, settings.programTimezone)
	const week = weekNumberForDate(settings.eventStartDate, now, settings.programTimezone)
	if (week < 1) return { earliest: today, today }
	const firstDay = utcCalendarDay(settings.eventStartDate) + (week - 1) * 7
	return { earliest: new Date(firstDay * DAY_MS).toISOString().slice(0, 10), today }
}

/**
 * The day a journal entry is filed against. Without a `workedOn` that is today; with one, it has to sit inside `journalWindow`, which keeps the entry in the program week it is filed in, so its week number, its streak and its place in the week's record are the same whichever day it names.
 */
export function workedDayFor(
	settings: Pick<ProgramSettings, "eventStartDate" | "programTimezone">,
	workedOn: string | undefined,
	now: Date,
): string {
	const { earliest, today } = journalWindow(settings, now)
	if (workedOn === undefined) return today
	if (workedOn > today) throw new HttpError("VALIDATION_FAILED", "An entry can't be dated after today.")
	if (workedOn < earliest)
		throw new HttpError(
			"VALIDATION_FAILED",
			`An entry can only be dated within the current program week, which started on ${earliest}.`,
		)
	return workedOn
}

export function formatProgramDate(date: Date, timeZone: string): string {
	return date.toLocaleDateString("en-US", {
		day: "numeric",
		month: "long",
		timeZone,
		year: "numeric",
	})
}

// ─── Access gates ────────────────────────────────────────────────────────────

export type SubmissionAccessReason =
	"OPEN" | "USER_EXTENSION" | "PROJECT_EXTENSION" | "WEEK_EXTENSION" | "ADMIN" | "CLOSED" | "NOT_STARTED"

export interface SubmissionAccess {
	closesAt: Date | null
	extensionUntil: Date | null
	open: boolean
	reason: SubmissionAccessReason
}

/**
 * The latest week extension covering a project's two weeks, read from a given client.
 *
 * Both of a project's weeks count, because a grant written for a week the maker had not started still has to cover the project once they begin it. Shared by the access pre-check (`getSubmissionAccess`) and the submit transaction, so the two cannot disagree about which weeks a grant covers – a disagreement let an ordinary submit pass the pre-check and fail in the transaction.
 */
export async function latestWeekExtension(client: DbOrTx, userId: string, theme: Theme): Promise<Date | null> {
	const weeks = [scheduledWeekFor(theme, Phase.DESIGN), scheduledWeekFor(theme, Phase.BUILD)]
	const rows = await client.orm.public.WeekExtension.where({ userId })
		.where(row => row.week.in(weeks))
		.select("submissionExtensionUntil")
		.all()
	return rows.reduce<Date | null>((latest, row) => {
		const until = parseDbTimestamp(row.submissionExtensionUntil)
		return latest === null || until > latest ? until : latest
	}, null)
}

/**
 * Whether this participant may still write to this project.
 *
 * Three levels of override, all as rows rather than manual database surgery: a per-user one covering everything they do, a per-project one, and a per-week one that can be granted before the week's project exists. Any being in the future opens the gate. The week one reaches either of the project's two weeks, because a grant written for a week the maker had not started still has to cover the project once they begin it.
 */
export async function getSubmissionAccess(userId: string, themeProjectId?: string): Promise<SubmissionAccess> {
	const now = new Date()
	const [settings, user, project] = await Promise.all([
		getProgramSettings(),
		db.orm.public.User.whereUnique({ id: userId }).select("submissionExtensionUntil").first(),
		themeProjectId
			? db.orm.public.ThemeProject.whereUnique({ id: themeProjectId })
					.select("submissionExtensionUntil", "theme")
					.first()
			: Promise.resolve(null),
	])

	const userExt = user?.submissionExtensionUntil ? parseDbTimestamp(user.submissionExtensionUntil) : null
	const projectExt = project?.submissionExtensionUntil ? parseDbTimestamp(project.submissionExtensionUntil) : null

	const globallyOpen = settings.submissionsOpen && (!settings.submissionsCloseAt || settings.submissionsCloseAt > now)

	if (globallyOpen)
		return {
			closesAt: settings.submissionsCloseAt,
			extensionUntil: null,
			open: true,
			reason: "OPEN",
		}

	if (userExt && userExt > now)
		return {
			closesAt: settings.submissionsCloseAt,
			extensionUntil: userExt,
			open: true,
			reason: "USER_EXTENSION",
		}

	if (projectExt && projectExt > now)
		return {
			closesAt: settings.submissionsCloseAt,
			extensionUntil: projectExt,
			open: true,
			reason: "PROJECT_EXTENSION",
		}

	if (project) {
		const weekExt = await latestWeekExtension(db, userId, project.theme)
		if (weekExt && weekExt > now)
			return {
				closesAt: settings.submissionsCloseAt,
				extensionUntil: weekExt,
				open: true,
				reason: "WEEK_EXTENSION",
			}
	}

	if (await ignoresSchedule(userId))
		return {
			closesAt: settings.submissionsCloseAt,
			extensionUntil: null,
			open: true,
			reason: "ADMIN",
		}

	return {
		closesAt: settings.submissionsCloseAt,
		extensionUntil: null,
		open: false,
		reason: "CLOSED",
	}
}

export const SUBMISSIONS_CLOSED_MESSAGE = "Submissions are closed. If you need an extension, ask in the Slack channel."

export type ShopAccessReason = "OPEN" | "PENDING_REVIEW" | "GRACE_PERIOD" | "CLOSED"

export interface ShopAccess {
	closesAt: Date | null
	graceUntil: Date | null
	open: boolean
	reason: ShopAccessReason
}

/**
 * What a maker's review activity buys them past the shop's close date.
 *
 * The shop stays open while anything is awaiting review, and for a grace window after the latest review. Pure, so the purchase transaction can ask the same question of the rows it just read instead of re-deriving the rule next to the money.
 */
export interface ShopGraceState {
	awaitingReview: number
	buildReviewedAt: Date | null
	designReviewedAt: Date | null
}

export function shopGraceAccess(
	settings: { shopGraceDays: number },
	state: ShopGraceState,
	now: Date = new Date(),
): { graceUntil: Date | null; open: boolean } {
	if (state.awaitingReview > 0) return { graceUntil: null, open: true }

	// The last review is a max over every project's two review dates, not the most recently *updated* row: editing a title or granting an extension bumps `updatedAt` without touching a review, which would mask a review that just landed and close the grace window early.
	const [reviewedAt] = [state.designReviewedAt, state.buildReviewedAt]
		.filter((d): d is Date => Boolean(d))
		.toSorted((a, b) => b.getTime() - a.getTime())
	if (!reviewedAt) return { graceUntil: null, open: false }

	const graceUntil = new Date(reviewedAt.getTime() + settings.shopGraceDays * DAY_MS)
	return { graceUntil, open: graceUntil > now }
}

/**
 * The shop stays open past its close date for anyone with work still in the queue, and for a grace window after their last review – otherwise credit awarded at the buzzer is unspendable through no fault of the participant.
 */
export async function getShopAccess(userId: string): Promise<ShopAccess> {
	const now = new Date()
	const settings = await getProgramSettings()

	const closesAt = settings.shopClosesAt
	const beforeClose = !closesAt || closesAt > now

	if (settings.shopOpen && beforeClose) return { closesAt, graceUntil: null, open: true, reason: "OPEN" }

	if (!settings.shopOpen) return { closesAt, graceUntil: null, open: false, reason: "CLOSED" }

	const [awaitingReview, lastReview] = await Promise.all([
		db.orm.public.ThemeProject.where({ deletedAt: null, userId })
			.where(project =>
				or(project.designStatus.eq(PhaseStatus.in_review), project.buildStatus.eq(PhaseStatus.in_review)),
			)
			.aggregate(a => ({ count: a.count() })),
		// The last review is a max over every project's two review dates, not the most recently *updated* row: editing a title or granting an extension bumps `updatedAt` without touching a review, which would mask a review that just landed and close the grace window early.
		db.orm.public.ThemeProject.where({ deletedAt: null, userId }).aggregate(a => ({
			buildReviewedAt: a.max("buildReviewedAt"),
			designReviewedAt: a.max("designReviewedAt"),
		})),
	])

	const grace = shopGraceAccess(
		settings,
		{
			awaitingReview: awaitingReview.count,
			buildReviewedAt: parseNullableTimestamp(lastReview.buildReviewedAt),
			designReviewedAt: parseNullableTimestamp(lastReview.designReviewedAt),
		},
		now,
	)
	if (!grace.open) return { closesAt, graceUntil: null, open: false, reason: "CLOSED" }
	return {
		closesAt,
		graceUntil: grace.graceUntil,
		open: true,
		reason: grace.graceUntil ? "GRACE_PERIOD" : "PENDING_REVIEW",
	}
}

export const SHOP_CLOSED_MESSAGE =
	"The shop is closed. It stays open while you have work awaiting review, and for a short window after your last review."

/**
 * The phase statuses in which a project's own details may no longer change: one a reviewer is reading right now, and one already decided.
 *
 * A decided phase is frozen everywhere else too – its entries, its parts list and its tier are the record the decision was made against – so the title, description, repo link, cover and artifact links cannot change under it either.
 */
export const FROZEN_PHASE_STATUSES: PhaseStatus[] = [PhaseStatus.in_review, PhaseStatus.approved, PhaseStatus.rejected]

/**
 * The keys of a project patch that would actually change the project.
 *
 * A tier the project already has is not a change. The submit sheet sends its tier with every hand-in, so a decided design would otherwise refuse the build's hand-in over a tier nobody moved – the lock is about what changes, not about what the request mentions. A cover image the project already has is not a change either, for the same reason: re-sending the current key must not count as an edit to a project whose details are final.
 */
export function changedProjectKeys(
	project: { coverImageKey?: string | null; requestedTier: number | null },
	patch: { [_: string]: unknown },
): string[] {
	return Object.keys(patch).filter(
		key =>
			(key !== "requestedTier" || patch.requestedTier !== project.requestedTier)
			&& (key !== "coverImageKey" || patch.coverImageKey !== project.coverImageKey),
	)
}

export { isPhaseDecided, projectEditLockReason } from "@/lib/project-lock"

/**
 * Why the description alone cannot change right now, or null when it can.
 *
 * A design decision is not the end of the project: the build is handed in weeks later, and the submit gate refuses a description below its floor or one still carrying the starter's text. Freezing the description at design approval leaves those makers with no way to hand the build in – which is what happened to designs approved before that floor existed. Every other detail stays frozen with the design decision (see `projectEditLockReason`); the description stays editable until the build itself is in review or decided.
 */
export function projectDescriptionLockReason(project: {
	buildStatus: PhaseStatus
	designStatus: PhaseStatus
}): string | null {
	if (project.designStatus === PhaseStatus.in_review || project.buildStatus === PhaseStatus.in_review)
		return "In review, so it can't be edited. Unsubmit to change it"
	if (isPhaseDecided(project.buildStatus)) return "The build has been decided, so its description is final"
	return null
}
