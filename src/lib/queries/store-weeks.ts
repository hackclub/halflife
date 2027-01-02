import "server-only"
import { TOTAL_WEEKS } from "@/lib/config/program"
import {
	deadlineForWeek,
	effectiveWeekClose,
	type getProgramSettings,
	scheduledCloseFor,
	weekCloseFor,
	weekOpensAt,
} from "@/lib/program"

/**
 * When each week opens and closes, with the participant's extension, the week's own project's and the week itself applied.
 *
 * Which close an extension pushed out, and whose it is: a project extension only reaches its own week; a week extension reaches the week it names, whether or not that week's project exists yet; the account's reaches every week, so a later week's countdown would otherwise read as that week's own close.
 */
export function weekWindows(
	settings: Awaited<ReturnType<typeof getProgramSettings>>,
	userExtensionUntil: Date | null,
	projectExtensionUntil: (week: number) => Date | null,
	reopenedUntil: (week: number) => Date | null,
	weekExtensionUntil: (week: number) => Date | null,
): {
	closes: { [_: number]: number }
	opens: { [_: number]: number }
	weekExtensions: { [_: number]: "account" | "build" | "deadline" | "project" | "week" }
} {
	const closes: { [_: number]: number } = {}
	const opens: { [_: number]: number } = {}
	const weekExtensions: { [_: number]: "account" | "build" | "deadline" | "project" | "week" } = {}
	for (let week = 1; week <= TOTAL_WEEKS; week += 1) {
		opens[week] = weekOpensAt(settings, week).getTime()
		const scheduled = scheduledCloseFor(settings, week).getTime()
		const projectExtension = projectExtensionUntil(week)
		const weekExtension = weekExtensionUntil(week)
		const reopened = reopenedUntil(week)
		// Where the extensions would take the week, and where the hard deadlines let it stop. A build week always closes on the build deadline, and one the design deadline cuts short is labelled as the deadline, so the trail does not call either the maker's extension.
		const reached = effectiveWeekClose(
			new Date(scheduled),
			userExtensionUntil,
			projectExtension,
			weekExtension,
			reopened,
		).getTime()
		const close = weekCloseFor(settings, week, {
			projectUntil: projectExtension,
			reopenedUntil: reopened,
			userUntil: userExtensionUntil,
			weekUntil: weekExtension,
		}).getTime()
		closes[week] = close
		if (deadlineForWeek(settings, week)?.kind === "build") weekExtensions[week] = "build"
		else if (close > scheduled && reopened?.getTime() === close) weekExtensions[week] = "project"
		else if (close < reached) weekExtensions[week] = "deadline"
		else if (reached > scheduled)
			if (projectExtension?.getTime() === reached) weekExtensions[week] = "project"
			else if (weekExtension?.getTime() === reached) weekExtensions[week] = "week"
			else weekExtensions[week] = "account"
	}
	return { closes, opens, weekExtensions }
}
