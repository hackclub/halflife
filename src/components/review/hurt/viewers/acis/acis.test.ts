import { expect, test } from "bun:test"
import { Acis } from "@/components/review/hurt/viewers/acis/acis"
import { Sab } from "@/components/review/hurt/viewers/acis/sab"

const text = new TextEncoder()
const name = (tag: number, value: string): number[] => [tag, value.length, ...text.encode(value)]
const word = (tag: number, value: number): number[] => [tag, ...new Uint8Array(Int32Array.of(value).buffer)]
const ref = (index: number): number[] => word(12, index)
const real = (value: number): number[] => [6, ...new Uint8Array(Float64Array.of(value).buffer)]
const vector = (...values: number[]): number[] => [20, ...new Uint8Array(Float64Array.from(values).buffer)]
const YES = [10]
const NO = [11]

/** One record with the attribute, history and owner fields every entity starts with. */
function record(type: string, ...fields: number[][]): number[] {
	const parts = type.split("-")
	const names = parts.map((part, i) => name(i + 1 < parts.length ? 14 : 13, part)).flat()
	return [...names, ...ref(-1), ...word(4, -1), ...ref(-1), ...fields.flat(), 17]
}

function file(records: number[][]): Acis {
	const header = [...text.encode("ASM BinaryFile4"), ...new Uint8Array(16)]
	const product = [...name(7, "p"), ...name(7, "k"), ...name(7, "d"), ...real(1), ...real(0), ...real(0)]
	return new Acis(new Sab(Uint8Array.from([...header, ...product, ...records.flat(), ...name(13, "End-of-ASM-data")])))
}

const BODY = record("body", ref(1), ref(-1), ref(-1))
const LUMP = record("lump", ref(-1), ref(2))
const face = (next: number, surface: number): number[] =>
	record("face", ref(next), ref(-1), ref(-1), ref(-1), ref(surface), NO, NO)

/** A round thread that turns through `angle` radians. */
const thread = (angle: number): number[] =>
	record(
		"spline-surface",
		NO,
		[15],
		name(13, "helix_spl_circ"),
		[...NO, ...NO, ...YES, ...real(0), ...YES, ...real(angle), ...NO, ...NO],
		vector(0, 0, 0),
		vector(1, 0, 0),
		vector(0, 1, 0),
		vector(0, 0, 1),
		real(0),
		vector(0, 0, 1),
		real(0.1),
		[16],
	)

/** A body whose faces are `count` threads. */
function threads(count: number, angle: number): Acis {
	const faces = Array.from({ length: count }, (_, i) => face(i + 1 < count ? 3 + i + 1 : -1, 3 + count + i))
	const surfaces = Array.from({ length: count }, () => thread(angle))
	return file([BODY, LUMP, record("shell", ref(-1), ref(-1), ref(3)), ...faces, ...surfaces])
}

test("builds every thread of an ordinary part", () => {
	const acis = threads(20, 200)
	expect(acis.bodies()[0].lumps[0].shells[0].every((f) => f.surface !== null)).toBe(true)
	expect(acis.missing.surfaces).toBe(0)
})

test("leaves out threads that claim endless turns", () => {
	const acis = threads(3, 1e12)
	acis.bodies()
	expect(acis.missing.surfaces).toBe(3)
})

test("stops building threads once a file has asked for too many", () => {
	const acis = threads(15, 9000)
	const faces = acis.bodies()[0].lumps[0].shells[0]
	expect(faces.filter((f) => f.surface !== null).length).toBeGreaterThan(0)
	expect(acis.missing.surfaces).toBeGreaterThan(0)
})

test("reads each subshell once when they refer to each other", () => {
	const count = 40
	const subshells = Array.from({ length: count }, (_, i) => {
		const next = ref(i + 1 < count ? 3 + i + 1 : -1)
		return record("subshell", ref(-1), next, next, ref(3 + count))
	})
	const acis = file([BODY, LUMP, record("shell", ref(-1), ref(3), ref(-1)), ...subshells, face(-1, -1)])
	expect(acis.bodies()[0].lumps[0].shells[0]).toHaveLength(count)
})
