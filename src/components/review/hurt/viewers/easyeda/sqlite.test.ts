import { expect, test } from "bun:test"
import { openSqlite } from "@/components/review/hurt/viewers/easyeda/sqlite"

const PAGE = 512
const text = new TextEncoder()

function varint(value: number): number[] {
	const out = [value & 0x7f]
	for (let rest = value >>> 7; rest > 0; rest >>>= 7) out.unshift((rest & 0x7f) | 0x80)
	return out
}

/** A table `t` whose one leaf page lists `cells` rows that all point at the same long value. */
function database(cells: number, length: number): Uint8Array {
	const value = text.encode("x".repeat(length))
	const type = varint(length * 2 + 13)
	const record = [type.length + 1, ...type, ...value]
	const minLocal = Math.floor(((PAGE - 12) * 32) / 255) - 23
	const wanted = minLocal + ((record.length - minLocal) % (PAGE - 4))
	const local = wanted <= PAGE - 35 ? wanted : minLocal
	const overflow = Math.ceil((record.length - local) / (PAGE - 4))
	const bytes = new Uint8Array((2 + overflow) * PAGE)
	const view = new DataView(bytes.buffer)

	bytes.set(text.encode("SQLite format 3\0"))
	view.setUint16(16, PAGE)
	view.setUint32(56, 1)
	const schema = ["table", "t", "t"].map((s) => [...text.encode(s)])
	const sql = [...text.encode("CREATE TABLE t (v TEXT)")]
	const row = [6, ...schema.map((s) => s.length * 2 + 13), 1, sql.length * 2 + 13, ...schema.flat(), 2, ...sql]
	bytes[100] = 0x0d
	view.setUint16(103, 1)
	view.setUint16(108, 300)
	bytes.set([row.length, 1, ...row], 300)

	const cell = [...varint(record.length), 1, ...record.slice(0, local), 0, 0, 0, 3]
	const at = PAGE - cell.length
	bytes[PAGE] = 0x0d
	view.setUint16(PAGE + 3, cells)
	for (let i = 0; i < cells; i++) view.setUint16(PAGE + 8 + i * 2, at)
	bytes.set(cell, PAGE + at)
	for (let i = 0; i < overflow; i++) {
		const page = (2 + i) * PAGE
		view.setUint32(page, i + 1 < overflow ? i + 4 : 0)
		const from = local + i * (PAGE - 4)
		bytes.set(record.slice(from, from + PAGE - 4), page + 4)
	}
	return bytes
}

const lengths = (bytes: Uint8Array): number[] => [...openSqlite(bytes).rows("t")].map((row) => String(row.v).length)

test("reads a value kept on overflow pages", () => {
	expect(lengths(database(1, 20_000))).toEqual([20_000])
})

test("stops once rows add up to more than the file holds", () => {
	const bytes = database(100, 20_000)
	const total = lengths(bytes).reduce((sum, length) => sum + length, 0)
	expect(total).toBeLessThanOrEqual(bytes.length)
})
