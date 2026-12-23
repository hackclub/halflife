import { describe, expect, test } from "bun:test"
import { firstPageCovers, mergeFreshRows, type RowsPage, reloadRows } from "./infinite-rows"

/** A server list read two at a time, the cursor being the index to read from. */
function pageOf(list: readonly string[], from: number): RowsPage<string> {
	const next = from + 2
	return { items: list.slice(from, next), nextCursor: next < list.length ? String(next) : null }
}

describe("reloadRows", () => {
	test("drops a row that left the list and reads changed rows again, past the first page", async () => {
		const loaded = ["a", "b", "c", "d"]
		const now = ["a", "b", "d2", "e", "f", "g"]
		const reloaded = await reloadRows(pageOf(now, 0), loaded.length, cursor =>
			Promise.resolve(pageOf(now, Number(cursor))),
		)
		expect(reloaded).toEqual({ items: ["a", "b", "d2", "e"], nextCursor: "4" })
	})

	test("stops at the end of a list that got shorter", async () => {
		const now = ["a", "b", "c"]
		const reloaded = await reloadRows(pageOf(now, 0), 6, cursor => Promise.resolve(pageOf(now, Number(cursor))))
		expect(reloaded).toEqual({ items: now, nextCursor: null })
	})
})

describe("firstPageCovers", () => {
	test("a first page replaces the rows when nothing further was loaded, or nothing further exists", () => {
		expect(firstPageCovers(["a", "b"], { items: ["b", "c"], nextCursor: "2" })).toBe(true)
		expect(firstPageCovers(["a", "b", "c"], { items: ["b", "c"], nextCursor: null })).toBe(true)
		expect(firstPageCovers(["a", "b", "c"], { items: ["b", "c"], nextCursor: "2" })).toBe(false)
	})
})

describe("mergeFreshRows", () => {
	test("puts the fresh rows first and keeps the rest", () => {
		expect(mergeFreshRows(["a", "b", "c"], ["b", "z"], row => row)).toEqual(["b", "z", "a", "c"])
	})
})
