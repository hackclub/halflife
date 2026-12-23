import type { Route } from "next"
import { uncheckedRoute } from "@/lib/routes"
/** One place the admin console can go: a page inside the app, or a page on another part of the site that needs a full load. */
export interface AdminNavItem {
	/** Leave the client router for this one, as a plain link does. */
	hard?: boolean
	href: Route
	label: string
}

/** A heading in the sidebar and the palette, with the pages that sit under it. */
export interface AdminNavGroup {
	items: AdminNavItem[]
	label: string
}

/** A row in the command palette: a nav item, with the heading it sits under. */
export interface AdminPaletteEntry extends AdminNavItem {
	group: string
}

/** Whether a path is inside a nav item: `/admin` only ever matches itself, every other item also matches what sits below it. */
export const isAdminNavActive = (pathname: string, href: string): boolean => {
	if (href === "/admin") return pathname === "/admin"
	// Merchants and vendors each have their own sidebar item under Shop, so Shop covers only the rest of /admin/shop.
	if (
		href === "/admin/shop"
		&& ["/admin/shop/merchants", "/admin/shop/vendors"].some(own => pathname === own || pathname.startsWith(`${own}/`))
	)
		return false
	return pathname === href || pathname.startsWith(`${href}/`)
}

/**
 * The key each console page answers to while Alt is held.
 *
 * Most are the page's own initial. Where two pages want the same letter the one people reach more often keeps it: Reports takes R and Referrals E from rEferrals; the rest of the clashes take the next free letter of their name (progrAm, eVents, audIt, fulfillMent, reViews, ticKets). Past reviews takes C from deCisions. Uploads has every letter taken, so it takes the first free letter left. The chips put the key on show while Alt is held, so the odd one out is discoverable rather than memorised.
 */
export const ADMIN_HOTKEYS: { [_: string]: string } = {
	"/admin": "o",
	"/admin/audit": "i",
	"/admin/deadlines": "d",
	"/admin/disputes": "t",
	"/admin/events": "v",
	"/admin/feed": "f",
	"/admin/fulfillment": "m",
	"/admin/grants": "g",
	"/admin/ledger": "l",
	"/admin/program": "a",
	"/admin/projects": "p",
	"/admin/referrals": "e",
	"/admin/reports": "r",
	"/admin/reviews": "c",
	"/admin/shop": "s",
	"/admin/shop/merchants": "n",
	"/admin/tickets": "k",
	"/admin/uploads": "h",
	"/admin/users": "u",
	"/reviews": "w",
}

/**
 * The shortcut letter a key press asks for. A typed letter always answers, so a non-QWERTY layout gets the key it prints (Dvorak's C sits where QWERTY's I is, so C must not open I's page). Only a key that types no letter falls back to its physical position: Option+letter on a Mac types a symbol, and the physical key is then the letter it means.
 */
export const hotkeyLetter = (key: string, code: string): string => {
	const typed = key.toLowerCase()
	if (/^[a-z]$/.test(typed)) return typed
	return code.startsWith("Key") ? code.slice(3).toLowerCase() : ""
}

/** The key a page answers to, or undefined for a page that has none. */
export const adminHotkey = (href: string): string | undefined => ADMIN_HOTKEYS[href]

/** The fields of a directory user the palette needs to recognise one by their email or Slack ID. */
export interface PaletteUser {
	email: string
	id: string
	name: string | null
	slackId: string | null
}

// The local part takes the characters RFC 5322 allows, so brackets, colons and quotes around an address (`<mailto:…>`, `(…)`) are not part of it.
const EMAIL = /^[\w!#$%&'*+.=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+$/
// Slack IDs start with U (users) or W (enterprise users), then uppercase letters and digits.
const SLACK_ID = /^[UW][A-Z0-9]{6,}$/

/** Whether a query is shaped like an email address or a Slack ID, so it can name one person outright. */
export const isUserIdentifier = (query: string): boolean => {
	const trimmed = query.trim()
	return EMAIL.test(trimmed) || SLACK_ID.test(trimmed.toUpperCase())
}

/** The one user a query names by email (any case) or Slack ID (any case), from the users the directory returned. */
export const exactUser = (query: string, users: PaletteUser[]): PaletteUser | undefined => {
	if (!isUserIdentifier(query)) return undefined
	const trimmed = query.trim()
	const email = trimmed.toLowerCase()
	const slackId = trimmed.toUpperCase()
	return users.find(user => user.email.toLowerCase() === email || user.slackId === slackId)
}

/** Whether this person can reach the users directory at all, which decides whether a search by email or Slack ID may name their profile: the directory is the only thing that answers such a search, and only for people who may open it. */
export const hasUserDirectory = (groups: AdminNavGroup[]): boolean =>
	groups.some(group => group.items.some(item => item.href === "/admin/users"))

// Copied text writes a Slack ID in capitals, and it is a whole word of its own: a word such as "Welcome" or a local part such as "U0BER1GR3GX@…" is not one.
const SLACK_ID_IN_TEXT = /(?<![\w.+-])[UW][A-Z0-9]{6,}(?![\w@])/
const EMAIL_IN_TEXT = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/

/**
 * The email or Slack ID a clipboard holds, or null when it holds neither.
 *
 * A clipboard copied for this purpose usually holds the identifier on its own, so that answers first. Copied from a message instead, it may sit inside other text – a Slack mention (`<@U…>`) is the common case – and then the first identifier in the text is the one named.
 */
export const clipboardUserIdentifier = (text: string): string | null => {
	const trimmed = text.trim()
	if (isUserIdentifier(trimmed)) return trimmed
	const slack = SLACK_ID_IN_TEXT.exec(trimmed)
	const email = EMAIL_IN_TEXT.exec(trimmed)
	if (slack && email) return (slack.index ?? 0) <= (email.index ?? 0) ? slack[0] : email[0]
	return slack?.[0] ?? email?.[0] ?? null
}

/**
 * The rows the palette shows for a query. Pages match on their label or heading; a query of two or more characters also adds a search row that opens the users directory with that query, when this person can reach the directory at all. When the query names one user outright, their profile is the top row.
 */
export const paletteEntries = (groups: AdminNavGroup[], query: string, person?: PaletteUser): AdminPaletteEntry[] => {
	const trimmed = query.trim()
	const term = trimmed.toLowerCase()
	const pages = groups
		.flatMap(group => group.items.map(item => ({ ...item, group: group.label })))
		.filter(entry => term === "" || `${entry.label} ${entry.group}`.toLowerCase().includes(term))
	if (!hasUserDirectory(groups)) return pages
	const profile: AdminPaletteEntry[] = person
		? [
				{
					group: "User",
					href: uncheckedRoute(`/admin/users/${person.id}`),
					label: `Open ${person.name ?? person.email}`,
				},
			]
		: []
	if (trimmed.length < 2) return [...profile, ...pages]
	return [
		...profile,
		...pages,
		{
			group: "Search",
			href: `/admin/users?q=${encodeURIComponent(trimmed)}`,
			label: `Find users matching "${trimmed}"`,
		},
	]
}
