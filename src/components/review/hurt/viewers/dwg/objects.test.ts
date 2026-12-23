import { expect, test } from "bun:test"
import type { DwgFile } from "@/components/review/hurt/viewers/dwg/file"
import { DwgObjects } from "@/components/review/hurt/viewers/dwg/objects"

const INSERT = 7
const SOLID = 38

interface Item {
	type: number
	handle: number
	/** The block this sits in, or null for the drawing itself. */
	owner: number | null
	/** The block an insert places. */
	block?: number
}

const bits = (value: number, count: number): string => value.toString(2).padStart(count, "0")
const reference = (value: number): string => `${bits(5, 4)}${bits(2, 4)}${bits(value, 16)}`

/** One entity with every optional field at its default. */
function entity({ type, handle, owner, block }: Item): number[] {
	const common = `${bits(0, 2)}${bits(type, 8)}${reference(handle)}100${owner === null ? "10" : "00"}10101010`
	const style = `000000${bits(0, 8)}00010${bits(0, 8)}`
	const placed = block === undefined ? "" : "10101011" + "10" + "101010"
	const data = common + style + placed
	const handles = (owner === null ? "" : reference(owner)) + reference(0) + (block === undefined ? "" : reference(block))
	const size = Math.ceil((data.length + handles.length) / 8)
	const all = data.padEnd(size * 8 - handles.length, "0") + handles
	const head = [size & 0xff, size >> 8, ...(handles.length < 128 ? [handles.length] : [(handles.length & 0x7f) | 0x80, handles.length >> 7])]
	return [...head, ...Array.from({ length: size }, (_, i) => Number.parseInt(all.slice(i * 8, i * 8 + 8), 2))]
}

/** A drawing holding `items`, whose handles must rise. */
function drawing(items: Item[]): DwgFile {
	const objects: number[] = []
	const map: number[] = [0, 0]
	let last = 0
	let size = 0
	for (const item of items) {
		map.push(((item.handle - last) & 0x7f) | 0x80, (item.handle - last) >> 7, (size & 0x7f) | 0x80, size >> 7)
		last = item.handle
		const bytes = entity(item)
		size = bytes.length
		objects.push(...bytes)
	}
	map[0] = map.length >> 8
	map[1] = map.length & 0xff
	const sections: { [_: string]: number[] } = { "AcDb:Handles": map, "AcDb:AcDbObjects": objects }
	return { section: (name: string) => Uint8Array.from(sections[name]) } as unknown as DwgFile
}

test("places a solid once for each insert of its block", () => {
	const placements = new DwgObjects(
		drawing([
			{ type: INSERT, handle: 1, owner: null, block: 500 },
			{ type: INSERT, handle: 2, owner: null, block: 500 },
			{ type: SOLID, handle: 3, owner: 500 },
		]),
	).solidPlacements()
	expect(placements.get(3)).toHaveLength(2)
})

test("gives up on blocks that nest without end, and still places the rest", () => {
	const nested = Array.from({ length: 160 }, (_, i) => {
		const level = Math.floor(i / 10)
		return { type: INSERT, handle: i + 1, owner: level === 0 ? null : 500 + level, block: 501 + level }
	})
	const objects = new DwgObjects(drawing([...nested, { type: SOLID, handle: 200, owner: null }]))
	expect(objects.solidPlacements().get(200)).toHaveLength(1)
})
