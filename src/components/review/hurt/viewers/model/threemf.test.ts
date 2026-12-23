import { expect, test } from "bun:test"
import { strToU8, zipSync } from "fflate"
import { readThreeMf, threeMfModel } from "@/components/review/hurt/viewers/model/threemf"

const MESH =
	'<object id="0"><mesh><vertices><vertex x="0" y="0" z="0"/><vertex x="1" y="0" z="0"/><vertex x="0" y="1" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh></object>'

/** One triangle, doubled `depth` times by objects that each place the one before them twice. */
async function doubled(depth: number): Promise<ReturnType<typeof threeMfModel>> {
	const nested = Array.from(
		{ length: depth },
		(_, i) =>
			`<object id="${i + 1}"><components><component objectid="${i}"/><component objectid="${i}"/></components></object>`,
	)
	const xml = `<model unit="millimeter"><resources>${MESH}${nested.join("")}</resources><build><item objectid="${depth}"/></build></model>`
	const zip = zipSync({ "3D/3dmodel.model": strToU8(xml) })
	const document = await readThreeMf(new Uint8Array(zip).buffer)
	if (!document) throw new Error("not read")
	return threeMfModel(document)
}

test("places every copy of a repeated part", async () => {
	expect((await doubled(5)).parts).toHaveLength(32)
})

test("refuses a file whose nested parts multiply without end", () => {
	expect(doubled(24)).rejects.toThrow("too many times")
})
