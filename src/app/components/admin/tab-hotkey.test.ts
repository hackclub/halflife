import { describe, expect, test } from "bun:test"
import { tabHotkey, tabHotkeyIndex, tabHotkeyShortcut } from "./tab-hotkey"

describe("tabHotkey", () => {
	test("the tabs take the digit keys in order, 1 to 9 then 0", () => {
		expect([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(tabHotkey)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"])
	})

	test("a tab past the tenth has no digit", () => {
		expect(tabHotkey(10)).toBeUndefined()
		expect(tabHotkey(11)).toBeUndefined()
		expect(tabHotkey(-1)).toBeUndefined()
	})
})

describe("tabHotkeyShortcut", () => {
	test("names the digit the tab answers to", () => {
		expect(tabHotkeyShortcut(0)).toBe("Alt+1")
		expect(tabHotkeyShortcut(9)).toBe("Alt+0")
	})

	test("a tab past the tenth advertises no shortcut", () => {
		expect(tabHotkeyShortcut(10)).toBeUndefined()
	})
})

describe("tabHotkeyIndex", () => {
	test("a typed digit answers to its tab, 0 included", () => {
		expect(tabHotkeyIndex("1", "Digit1")).toBe(0)
		expect(tabHotkeyIndex("9", "Digit9")).toBe(8)
		expect(tabHotkeyIndex("0", "Digit0")).toBe(9)
	})

	test("the typed digit wins over the physical key", () => {
		expect(tabHotkeyIndex("2", "Digit1")).toBe(1)
	})

	test("a key that types no digit falls back to its physical position", () => {
		// Option+1 on a Mac types ¡, and Option+0 types °.
		expect(tabHotkeyIndex("¡", "Digit1")).toBe(0)
		expect(tabHotkeyIndex("°", "Digit0")).toBe(9)
	})

	test("keys that are not digits have no tab", () => {
		expect(tabHotkeyIndex("x", "KeyX")).toBeUndefined()
		expect(tabHotkeyIndex("[", "BracketLeft")).toBeUndefined()
		expect(tabHotkeyIndex("", "")).toBeUndefined()
	})
})
