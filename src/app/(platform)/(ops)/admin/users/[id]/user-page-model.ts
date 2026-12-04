import type { TimelineEvent } from "@/app/components/admin/UserTimeline"
import { scheduleForWeek, TOTAL_WEEKS, themeLabel } from "@/lib/config/program"
import type { LedgerEntryRow } from "@/lib/currency"
import { Phase } from "@/lib/enums"
import type { UserDetail } from "@/lib/queries/admin-users"
import type { WeekExtensionOption } from "./WeekExtensionForm"

/** Everything the account has that carries a date, in one list: when it joined, what roles it was given, its printer milestones, and every ledger movement. */
export const historyEventsOf = (user: UserDetail, ledger: LedgerEntryRow[]): TimelineEvent[] => [
	{ at: user.createdAt, title: "Joined the programme" },
	...user.roles.map(role => ({
		at: new Date(role.grantedAt),
		detail: role.grantedBy ? "Granted by a staff account" : undefined,
		title: `Given the ${role.role.toLowerCase()} role`,
	})),
	...(user.printerAward
		? [
				{ at: user.printerAward.qualifiedAt, title: "Qualified for a printer" },
				...(user.printerAward.shippedAt ? [{ at: user.printerAward.shippedAt, title: "Printer shipped" }] : []),
				...(user.printerAward.deliveredAt ? [{ at: user.printerAward.deliveredAt, title: "Printer delivered" }] : []),
				...(user.printerAward.revokedAt
					? [
							{
								at: user.printerAward.revokedAt,
								detail: user.printerAward.revokedReason ?? undefined,
								title: "Printer award revoked",
							},
						]
					: []),
			]
		: []),
	...ledger.map(entry => ({
		at: entry.createdAt,
		detail: entry.note ?? undefined,
		title: `${entry.kind.toLowerCase().replaceAll("_", " ")} ${entry.amount > 0 ? `+${entry.amount}` : entry.amount}`,
	})),
]

/** One option per week of the season, labelled with its slot and with any extension already on it. */
export function weekExtensionOptionsOf(extensions: UserDetail["weekExtensions"], now: Date): WeekExtensionOption[] {
	const weekExtensionByWeek = new Map(extensions.map(extension => [extension.week, extension]))
	return Array.from({ length: TOTAL_WEEKS }, (_, index) => {
		const week = index + 1
		const slot = scheduleForWeek(week)
		const extension = weekExtensionByWeek.get(week)
		const state = extension ? (extension.submissionExtensionUntil > now ? " · extended" : " · expired") : ""
		const label = slot
			? `Week ${week} – ${themeLabel(slot.theme.id)} ${slot.phase === Phase.DESIGN ? "design" : "build"}`
			: `Week ${week}`
		return {
			current: extension?.submissionExtensionUntil.toISOString() ?? null,
			label: `${label}${state}`,
			week,
		}
	})
}
