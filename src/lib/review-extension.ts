import "server-only"
import { DAY_MS, formatDbTimestamp, parseNullableTimestamp } from "@/lib/time"

/**
 * How long a maker is given to act on a return: a week, not the three days an admin grants by hand.
 *
 * A returned phase is a request for changes, so its maker has to open the project again, fix it and hand it in – and by the time a review lands late in a week that work may no longer fit before the close. The window is measured from the return rather than the week's own close, so an extension only bites when the scheduled close is sooner, and it never shortens a longer extension an admin already put on record.
 */
export const RETURN_EXTENSION_MS = 7 * DAY_MS

/** A returned phase's extension: at least a week from now, kept at whichever is later than what is already on record. */
export function returnExtensionUntil(current: Date | null | undefined, now: Date = new Date()): Date {
	return new Date(Math.max(now.getTime() + RETURN_EXTENSION_MS, current?.getTime() ?? 0))
}

/**
 * The column update that puts a week's extension on a project, from the project's own current value.
 *
 * The three paths that return work – a reviewer's return, an admin's un-approval and a reopen – all write the same later-of-the-two date, so a second return during the extension does not shorten it.
 */
export function extensionUpdate(project: { submissionExtensionUntil: string | null }): {
	submissionExtensionUntil: string
} {
	return {
		submissionExtensionUntil: formatDbTimestamp(
			returnExtensionUntil(parseNullableTimestamp(project.submissionExtensionUntil)),
		),
	}
}
