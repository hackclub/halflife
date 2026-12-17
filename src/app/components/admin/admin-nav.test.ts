import { describe, expect, test } from "bun:test"
import { uncheckedRoute } from "@/lib/routes"
import {
	ADMIN_HOTKEYS,
	type AdminNavGroup,
	clipboardUserIdentifier,
	exactUser,
	hasUserDirectory,
	hotkeyLetter,
	isAdminNavActive,
	isUserIdentifier,
	type PaletteUser,
	paletteEntries,
} from "./admin-nav"

const groups: AdminNavGroup[] = [
	{
		items: [
			{ href: "/admin/users", label: "Users" },
			{ href: "/admin/projects", label: "Projects" },
		],
		label: "People",
	},
	{ items: [{ href: "/admin/deadlines", label: "Deadlines" }], label: "Programme" },
]

describe("hotkeyLetter", () => {
	test("a typed letter answers to what it prints, whatever its physical key", () => {
		// Dvorak: the key that types c is QWERTY's i.
		expect(hotkeyLetter("c", "KeyI")).toBe("c")
		expect(hotkeyLetter("O", "KeyS")).toBe("o")
	})

	test("a key that types no letter falls back to its physical position", () => {
		// Option+C on a Mac types ç.
		expect(hotkeyLetter("ç", "KeyC")).toBe("c")
	})

	test("keys that are not letters have no shortcut", () => {
		expect(hotkeyLetter("1", "Digit1")).toBe("")
		expect(hotkeyLetter("Dead", "Quote")).toBe("")
	})
})

describe("admin hotkeys", () => {
	test("every page answers to one lowercase letter, and no two pages agree", () => {
		const keys = Object.values(ADMIN_HOTKEYS)
		expect(new Set(keys).size).toBe(keys.length)
		for (const key of keys) expect(key).toMatch(/^[a-z]$/)
	})

	test("only console pages carry one", () => {
		for (const href of Object.keys(ADMIN_HOTKEYS))
			expect(href === "/reviews" || href === "/admin" || href.startsWith("/admin/")).toBe(true)
	})

	test("the sidebar's own pages are on the map", () => {
		for (const group of groups) for (const item of group.items) expect(ADMIN_HOTKEYS[item.href]).toBeDefined()
	})
})

describe("isAdminNavActive", () => {
	test("the overview matches only itself", () => {
		expect(isAdminNavActive("/admin", "/admin")).toBe(true)
		expect(isAdminNavActive("/admin/users", "/admin")).toBe(false)
	})

	test("a section matches the pages under it", () => {
		expect(isAdminNavActive("/admin/users/abc", "/admin/users")).toBe(true)
		expect(isAdminNavActive("/admin/usersx", "/admin/users")).toBe(false)
	})

	test("Shop is not active on the merchants page, which has its own item", () => {
		expect(isAdminNavActive("/admin/shop/merchants", "/admin/shop")).toBe(false)
		expect(isAdminNavActive("/admin/shop/merchants", "/admin/shop/merchants")).toBe(true)
		expect(isAdminNavActive("/admin/shop/vendors", "/admin/shop")).toBe(false)
		expect(isAdminNavActive("/admin/shop/vendors", "/admin/shop/vendors")).toBe(true)
		expect(isAdminNavActive("/admin/shop/basic-soldering-iron", "/admin/shop")).toBe(true)
	})
})

const pages = <T extends { group: string }>(entries: T[]): T[] => entries.filter(entry => entry.group !== "Search")

describe("paletteEntries", () => {
	test("an empty query lists every page in order", () => {
		expect(paletteEntries(groups, "").map(entry => entry.label)).toEqual(["Users", "Projects", "Deadlines"])
	})

	test("a query matches on the label", () => {
		expect(pages(paletteEntries(groups, "dead")).map(entry => entry.label)).toEqual(["Deadlines"])
	})

	test("a query matches on the heading a page sits under", () => {
		expect(pages(paletteEntries(groups, "programme")).map(entry => entry.label)).toEqual(["Deadlines"])
	})

	test("a longer query also offers a user search", () => {
		const entries = paletteEntries(groups, " ada ")
		expect(entries.at(-1)?.href).toBe("/admin/users?q=ada")
		expect(entries.at(-1)?.group).toBe("Search")
	})

	test("a one-letter query does not offer a user search", () => {
		expect(paletteEntries(groups, "a").some(entry => entry.group === "Search")).toBe(false)
	})

	test("no user search without the users page in the sidebar", () => {
		const withoutUsers: AdminNavGroup[] = [
			{ items: [{ href: "/admin/deadlines", label: "Deadlines" }], label: "Programme" },
		]
		expect(paletteEntries(withoutUsers, "ada").some(entry => entry.group === "Search")).toBe(false)
	})

	test("a person named outright is the top row, opening their profile", () => {
		const ada = { email: "ada@example.com", id: "usr_1", name: "Ada", slackId: "U0BER1GR3GX" }
		const entries = paletteEntries(groups, "U0BER1GR3GX", ada)
		expect(entries[0]?.group).toBe("User")
		expect(entries[0]?.href).toBe(uncheckedRoute("/admin/users/usr_1"))
		expect(entries[0]?.label).toBe("Open Ada")
		expect(entries.at(-1)?.group).toBe("Search")
	})

	test("no profile row without a person to open", () => {
		expect(paletteEntries(groups, "U0BER1GR3GX").some(entry => entry.group === "User")).toBe(false)
	})

	test("no profile row without the users page in the sidebar", () => {
		const withoutUsers: AdminNavGroup[] = [
			{ items: [{ href: "/admin/deadlines", label: "Deadlines" }], label: "Programme" },
		]
		const ada = { email: "ada@example.com", id: "usr_1", name: "Ada", slackId: null }
		expect(paletteEntries(withoutUsers, "ada@example.com", ada).some(entry => entry.group === "User")).toBe(false)
	})
})

describe("isUserIdentifier", () => {
	test("an email address or a Slack ID names a user", () => {
		expect(isUserIdentifier("ada@example.com")).toBe(true)
		expect(isUserIdentifier(" U0BER1GR3GX ")).toBe(true)
		expect(isUserIdentifier("u0ber1gr3gx")).toBe(true)
	})

	test("a name or a partial query does not", () => {
		expect(isUserIdentifier("ada")).toBe(false)
		expect(isUserIdentifier("ada@")).toBe(false)
		expect(isUserIdentifier("U12")).toBe(false)
		expect(isUserIdentifier("<mailto:ada@example.com>")).toBe(false)
	})
})

describe("exactUser", () => {
	const users: PaletteUser[] = [
		{ email: "ada@example.com", id: "usr_1", name: "Ada", slackId: "U0BER1GR3GX" },
		{ email: "grace@example.com", id: "usr_2", name: null, slackId: null },
	]

	test("matches an email in any case", () => {
		expect(exactUser("ADA@example.com", users)?.id).toBe("usr_1")
	})

	test("matches a Slack ID in any case", () => {
		expect(exactUser("u0ber1gr3gx", users)?.id).toBe("usr_1")
	})

	test("does not match a partial address or a name", () => {
		expect(exactUser("ada", users)).toBeUndefined()
		expect(exactUser("ada@example", users)).toBeUndefined()
	})
})

describe("hasUserDirectory", () => {
	test("a sidebar with the users page can reach the directory", () => {
		expect(hasUserDirectory(groups)).toBe(true)
	})

	test("a sidebar without it cannot", () => {
		const withoutUsers: AdminNavGroup[] = [
			{ items: [{ href: "/admin/deadlines", label: "Deadlines" }], label: "Programme" },
		]
		expect(hasUserDirectory(withoutUsers)).toBe(false)
		expect(hasUserDirectory([])).toBe(false)
	})
})

describe("clipboardUserIdentifier", () => {
	test("an identifier copied on its own answers trimmed", () => {
		expect(clipboardUserIdentifier(" U0BER1GR3GX\n")).toBe("U0BER1GR3GX")
		expect(clipboardUserIdentifier("ada@example.com")).toBe("ada@example.com")
	})

	test("a Slack mention copied from a message answers with its ID", () => {
		expect(clipboardUserIdentifier("<@U0BER1GR3GX>")).toBe("U0BER1GR3GX")
		expect(clipboardUserIdentifier("ask <@U0BER1GR3GX|ada> please")).toBe("U0BER1GR3GX")
	})

	test("an email copied from a message answers with the address, not the word before it", () => {
		expect(clipboardUserIdentifier("Welcome lewin@hackclub.com")).toBe("lewin@hackclub.com")
		expect(clipboardUserIdentifier("Username: ada@example.com")).toBe("ada@example.com")
		expect(clipboardUserIdentifier("Hi Uriel2026@example.com")).toBe("Uriel2026@example.com")
	})

	test("an email wrapped as a mailto link or in brackets answers with the bare address", () => {
		expect(clipboardUserIdentifier("<mailto:ada@example.com>")).toBe("ada@example.com")
		expect(clipboardUserIdentifier("<mailto:ada@example.com|ada@example.com>")).toBe("ada@example.com")
		expect(clipboardUserIdentifier("(ada@example.com)")).toBe("ada@example.com")
	})

	test("an email whose local part looks like a Slack ID answers with the address", () => {
		expect(clipboardUserIdentifier("U0BER1GR3GX@example.com")).toBe("U0BER1GR3GX@example.com")
	})

	test("the first identifier in copied text answers", () => {
		expect(clipboardUserIdentifier("ada@example.com (U0BER1GR3GX)")).toBe("ada@example.com")
		expect(clipboardUserIdentifier("U0BER1GR3GX, ada@example.com")).toBe("U0BER1GR3GX")
	})

	test("an email at the end of a sentence answers without the full stop", () => {
		expect(clipboardUserIdentifier("write to ada@example.com.")).toBe("ada@example.com")
	})

	test("text holding no identifier answers null", () => {
		expect(clipboardUserIdentifier("")).toBeNull()
		expect(clipboardUserIdentifier("Ada Lovelace")).toBeNull()
		expect(clipboardUserIdentifier("U12")).toBeNull()
	})
})
