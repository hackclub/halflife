import { describe, expect, test } from "bun:test"
import { HttpError } from "@/lib/errors"
import { decodeCursor, encodeCursor, pageResult, readCursor } from "@/lib/pagination"

describe("encodeCursor / decodeCursor", () => {
	test("round-trips a dated position", () => {
		const at = new Date("2026-01-01T00:00:00.000Z")
		const cursor = encodeCursor({ at, id: "abc" })
		expect(decodeCursor(cursor)).toEqual({ at, id: "abc" })
	})

	test("round-trips a null leading value", () => {
		const cursor = encodeCursor({ at: null, id: "abc" })
		expect(decodeCursor(cursor)).toEqual({ at: null, id: "abc" })
	})

	test("rejects truncated or foreign cursors as a bad request", () => {
		expect(() => decodeCursor("!!!")).toThrow(HttpError)
		expect(() => decodeCursor("aGVsbG8")).toThrow(HttpError)
		try {
			decodeCursor("!!!")
		} catch (err) {
			expect(err).toBeInstanceOf(HttpError)
			expect(err).toMatchObject({ code: "INVALID_QUERY" })
		}
	})
})

describe("readCursor", () => {
	test("returns null for missing or invalid cursors", () => {
		expect(readCursor(undefined)).toBeNull()
		expect(readCursor("")).toBeNull()
		expect(readCursor("!!!")).toBeNull()
		expect(readCursor(encodeCursor({ at: null, id: "" }))).toBeNull()
	})

	test("reads a valid cursor without throwing", () => {
		const at = new Date("2026-01-01T00:00:00.000Z")
		expect(readCursor(encodeCursor({ at, id: "abc" }))).toEqual({ at, id: "abc" })
	})
})

describe("pageResult", () => {
	const order = { at: (_row: { id: string }) => null, column: "createdAt", direction: "desc" } as const

	test("returns a cursor to the page after it when there are more rows", () => {
		const rows = [{ id: "1" }, { id: "2" }, { id: "3" }]
		const { items, nextCursor } = pageResult(rows, 2, order)
		expect(items).toEqual([{ id: "1" }, { id: "2" }])
		expect(nextCursor).not.toBeNull()
		expect(decodeCursor(nextCursor ?? "")).toEqual({ at: null, id: "2" })
	})

	test("returns no cursor on the last page", () => {
		const { items, nextCursor } = pageResult([{ id: "1" }, { id: "2" }], 2, order)
		expect(items).toEqual([{ id: "1" }, { id: "2" }])
		expect(nextCursor).toBeNull()
	})

	test("handles an empty page", () => {
		expect(pageResult([], 2, order)).toEqual({ items: [], nextCursor: null })
	})
})
