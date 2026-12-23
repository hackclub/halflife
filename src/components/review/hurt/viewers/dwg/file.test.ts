import { expect, test } from "bun:test"
import { asmRecords } from "@/components/review/hurt/viewers/dwg/acds"
import { DwgError, decompress } from "@/components/review/hurt/viewers/dwg/file"

const SEGMENT_HEADER = 48
const BLOB_HEADER = 32
const MAGIC = new TextEncoder().encode("ASM BinaryFile4")

/** A data store whose `entries` records all point at one blob, which claims `total` bytes but stores `stored`. */
function store(entries: number, total: number, stored: number): Uint8Array {
	const segments = 48
	const table = segments + SEGMENT_HEADER + 3 * 12
	const record = table + SEGMENT_HEADER + 8 + entries * 12
	const reference = record + SEGMENT_HEADER + 20
	const page = reference + 4 + 32 + 8
	const bytes = new Uint8Array(page + SEGMENT_HEADER + BLOB_HEADER + stored)
	const view = new DataView(bytes.buffer)
	const u32 = (at: number, value: number): void => view.setUint32(at, value, true)
	u32(24, segments)
	u32(32, 3)
	u32(40, 0)
	for (const [i, at] of [table, record, page].entries()) u32(segments + SEGMENT_HEADER + i * 12, at)
	u32(table + SEGMENT_HEADER, entries)
	for (let i = 0; i < entries; i++) u32(table + SEGMENT_HEADER + 8 + i * 12, 1)
	u32(record + SEGMENT_HEADER + 16, reference - record)
	u32(reference, 0xbb106bb1)
	u32(reference + 4, total)
	u32(reference + 12, 1)
	u32(reference + 36, 2)
	u32(reference + 40, stored)
	bytes.set(MAGIC, page + SEGMENT_HEADER + BLOB_HEADER)
	return bytes
}

test("reads a solid stored as a blob", () => {
	const [record] = asmRecords(store(1, 64, 64))
	expect(record.sab).toHaveLength(64)
	expect(record.sab.subarray(0, MAGIC.length)).toEqual(MAGIC)
})

test("skips a blob that claims more bytes than its pages hold", () => {
	expect(asmRecords(store(1, 256 * 1024 * 1024, 64))).toHaveLength(0)
})

test("copies a blob once however many records point at it", () => {
	const records = asmRecords(store(500, 64, 64))
	expect(records).toHaveLength(500)
	expect(new Set(records.map((record) => record.sab.buffer)).size).toBe(1)
})

test("refuses a page that claims to unpack to gigabytes", () => {
	expect(() => decompress(new Uint8Array([0x11, 0, 0]), 0xffffffff)).toThrow(DwgError)
})
