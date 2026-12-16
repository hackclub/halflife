/**
 * Why a help ticket closed.
 *
 * `answered` is what the Slack buttons record. The staff reasons are set from the admin tickets page: `helped` when a helper answered but nobody pressed a button, `superseded` when the answer has moved on since it was asked, `stale` when it has simply sat too long. Only answered closes count toward the helpers' board: a staff close does not say who helped, so it is not credited to anyone.
 */
export type HelpTicketCloseReason = "answered" | "helped" | "superseded" | "stale"

/** The reasons a staff member can close a ticket with. */
export type StaffCloseReason = Exclude<HelpTicketCloseReason, "answered">

export const STAFF_CLOSE_REASONS: readonly StaffCloseReason[] = ["helped", "superseded", "stale"]

/** How long a ticket has to have been open before the bulk close treats it as stale. */
export const STALE_AFTER_DAYS = 30

/** How many tickets one bulk close takes. Each one makes Slack calls, so a page's worth at a time keeps the request short, and the button can be pressed again for the rest. */
export const BULK_CLOSE_LIMIT = 25

export const STAFF_CLOSE_LABELS: { [_ in StaffCloseReason]: string } = {
	helped: "Helped",
	stale: "Stale",
	superseded: "Superseded",
}

/** The label a stored reason reads as. A null reason is a ticket closed before the column existed, which was always an answer. */
export function closeReasonLabel(reason: string | null): string {
	if (isStaffCloseReason(reason)) return STAFF_CLOSE_LABELS[reason]
	return "Answered"
}

/** Whether a stored reason is one staff chose, which keeps the close off the helpers' board. */
export function isStaffCloseReason(reason: string | null): reason is StaffCloseReason {
	return reason === "helped" || reason === "superseded" || reason === "stale"
}
