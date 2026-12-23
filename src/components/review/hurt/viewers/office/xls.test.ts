import { expect, test } from "bun:test"
import { readXls } from "@/components/review/hurt/viewers/office/xls"

const SECTOR = 512

function record(type: number, data: number[]): number[] {
	return [type & 0xff, type >> 8, data.length & 0xff, data.length >> 8, ...data]
}

/** A workbook whose `sheets` tabs all point at the same worksheet. */
function workbook(sheets: number): ArrayBuffer {
	const bof = record(0x0809, [0, 6, 5, 0])
	const eof = record(0x000a, [])
	const offset = bof.length + sheets * 13 + eof.length
	const tab = record(0x0085, [offset & 0xff, offset >> 8, 0, 0, 0, 0, 1, 0, 65])
	const label = record(0x0204, [0, 0, 0, 0, 0, 0, 2, 0, 0, 72, 105])
	const stream = [...bof, ...Array.from({ length: sheets }, () => tab).flat(), ...eof, ...bof, ...label, ...eof]

	const sectors = Math.ceil(stream.length / SECTOR)
	const bytes = new Uint8Array((3 + sectors) * SECTOR)
	const view = new DataView(bytes.buffer)
	bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])
	view.setUint16(0x1e, 9, true)
	view.setUint16(0x20, 6, true)
	view.setUint32(0x2c, 1, true)
	view.setUint32(0x30, 1, true)
	view.setUint32(0x3c, 0xfffffffe, true)
	view.setUint32(0x44, 0xfffffffe, true)
	view.setUint32(0x4c, 0, true)
	const fat = (sector: number, next: number): void => view.setUint32(SECTOR + sector * 4, next, true)
	fat(0, 0xfffffffd)
	fat(1, 0xfffffffe)
	for (let i = 0; i < sectors; i++) fat(2 + i, i + 1 < sectors ? 3 + i : 0xfffffffe)
	const entry = (i: number, name: string, type: number, child: number, start: number, size: number): void => {
		const at = SECTOR * 2 + i * 128
		for (const [k, c] of [...name].entries()) view.setUint16(at + k * 2, c.charCodeAt(0), true)
		view.setUint16(at + 0x40, (name.length + 1) * 2, true)
		bytes[at + 0x42] = type
		view.setUint32(at + 0x44, 0xffffffff, true)
		view.setUint32(at + 0x48, 0xffffffff, true)
		view.setUint32(at + 0x4c, child, true)
		view.setUint32(at + 0x74, start, true)
		view.setUint32(at + 0x78, size, true)
	}
	entry(0, "Root Entry", 5, 1, 0xfffffffe, 0)
	entry(1, "Workbook", 2, 0xffffffff, 2, stream.length)
	bytes.set(stream, SECTOR * 3)
	return bytes.buffer
}

test("reads a worksheet", () => {
	expect(readXls(workbook(1))).toEqual([{ name: "A", rows: [["Hi"]] }])
})

test("reads a worksheet once however many tabs point at it", () => {
	expect(readXls(workbook(200))).toHaveLength(1)
})
