import "server-only"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { displayName } from "@/lib/display-name"
import type { Phase } from "@/lib/enums"
import db from "@/lib/prisma8"
import { DAY_MS, parseDbTimestamp } from "@/lib/time"

/** Open disputes are the ones with no resolution; closed ones have one. */
export type DisputeState = "all" | "closed" | "open"

export interface DisputeFilters {
	/** Only disputes whose last activity is strictly before this instant. */
	activityBefore?: Date
	/** Only disputes opened strictly before this instant. */
	openedBefore?: Date
	phase?: Phase
	/** Matched against the project's title, its theme and the participant's name. */
	query?: string
	state: DisputeState
	/** Only the open disputes waiting on staff's reply, or only the ones waiting on the maker's. */
	waiting?: "maker" | "staff"
}

/**
 * One dispute as the queue lists it. `awaitingStaff` is true while it is open and the maker has the last word – they opened it, or replied after the reviewer – so it needs an answer from staff.
 */
export interface DisputeRow {
	awaitingStaff: boolean
	createdAt: Date
	id: string
	lastActivityAt: Date
	messageCount: number
	outcome: string | null
	participant: string
	participantId: string
	phase: Phase
	projectTitle: string
	resolvedAt: Date | null
	submissionId: string
	themeLabel: string
	themeProjectId: string
}

export interface DisputeSummary {
	/** Open disputes where the maker has the last word. */
	awaitingStaff: number
	/** Closed in the last seven days. */
	closedThisWeek: number
	/** How long the longest-waiting dispute that is awaiting staff has been waiting, in ms; null when none is. */
	oldestAwaitingMs: number | null
	open: number
}

/** The waiting disputes first, longest-waiting at the top; then the closed ones, most recent closure first. */
const byQueue = (a: DisputeRow, b: DisputeRow): number => {
	if (a.resolvedAt === null && b.resolvedAt === null)
		return Number(b.awaitingStaff) - Number(a.awaitingStaff) || a.lastActivityAt.getTime() - b.lastActivityAt.getTime()
	if (a.resolvedAt === null) return -1
	if (b.resolvedAt === null) return 1
	return b.resolvedAt.getTime() - a.resolvedAt.getTime()
}

/**
 * The disputes queue: filtered and ordered for the page, plus the figures its stat row shows. The figures are for the whole queue, not the filtered view, so the counts stay put while someone narrows the list.
 *
 * Participants are named, not addressed: the queue is open to every REVIEWER, so their emails stay out of it, the way the review queue keeps them out.
 */
export async function listDisputes(
	filters: DisputeFilters,
	now: Date = new Date(),
): Promise<{ rows: DisputeRow[]; summary: DisputeSummary }> {
	const found = await db.orm.public.ReviewDispute.include("messages", messages =>
		messages.select("createdAt", "fromReviewer"),
	)
		.include("user", user => user.select("displayName", "id", "name"))
		.include("submission", submission =>
			submission.select("id", "phase").include("themeProject", project => project.select("id", "theme", "title")),
		)
		.all()

	const everything: DisputeRow[] = found.flatMap(dispute => {
		const { submission, user } = dispute
		const project = submission?.themeProject
		// A dispute whose submission or project has gone is not something the queue can act on, so it is left out rather than failing the page.
		if (!submission || !project || !user) return []
		const messages = dispute.messages
			.map(message => ({ at: parseDbTimestamp(message.createdAt), fromReviewer: message.fromReviewer }))
			.toSorted((a, b) => a.at.getTime() - b.at.getTime())
		const last = messages.at(-1)
		const resolvedAt = dispute.resolvedAt ? parseDbTimestamp(dispute.resolvedAt) : null
		return [
			{
				awaitingStaff: resolvedAt === null && (last === undefined || !last.fromReviewer),
				createdAt: parseDbTimestamp(dispute.createdAt),
				id: dispute.id,
				lastActivityAt: last?.at ?? parseDbTimestamp(dispute.createdAt),
				messageCount: messages.length,
				outcome: dispute.outcome,
				participant: displayName(user) ?? "-",
				participantId: user.id,
				phase: submission.phase,
				projectTitle: projectDisplayTitle(project),
				resolvedAt,
				submissionId: submission.id,
				themeLabel: themeLabel(project.theme),
				themeProjectId: project.id,
			},
		]
	})

	const open = everything.filter(row => row.resolvedAt === null)
	const waiting = open.filter(row => row.awaitingStaff)
	const oldestWaiting = waiting.reduce<number | null>((oldest, row) => {
		const age = now.getTime() - row.lastActivityAt.getTime()
		return oldest === null || age > oldest ? age : oldest
	}, null)
	const summary: DisputeSummary = {
		awaitingStaff: waiting.length,
		closedThisWeek: everything.filter(
			row => row.resolvedAt !== null && row.resolvedAt.getTime() >= now.getTime() - 7 * DAY_MS,
		).length,
		oldestAwaitingMs: oldestWaiting,
		open: open.length,
	}

	const query = filters.query?.trim().toLowerCase() ?? ""
	const rows = everything
		.filter(row => {
			if (filters.state === "open" && row.resolvedAt !== null) return false
			if (filters.state === "closed" && row.resolvedAt === null) return false
			if (filters.phase && row.phase !== filters.phase) return false
			if (filters.activityBefore && row.lastActivityAt.getTime() >= filters.activityBefore.getTime()) return false
			if (filters.openedBefore && row.createdAt.getTime() >= filters.openedBefore.getTime()) return false
			if (filters.waiting === "staff" && !row.awaitingStaff) return false
			if (filters.waiting === "maker" && (row.resolvedAt !== null || row.awaitingStaff)) return false
			if (!query) return true
			return [row.projectTitle, row.themeLabel, row.participant].some(text => text.toLowerCase().includes(query))
		})
		.toSorted(byQueue)

	return { rows, summary }
}
