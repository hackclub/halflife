import { expect, test } from "bun:test"
import hashes from "@/lib/journal-recovery-hashes.json" with { type: "json" }

// A picture the tool looks for but the server does not list would be restored and never credited.
test("every picture the recovery tool looks for can be credited", async () => {
	const tool = await Bun.file(`${import.meta.dir}/../../scripts/find-missing-journal-images/hashes_data.go`).text()
	const wanted = tool.match(/[0-9a-f]{64}/g) ?? []
	const listed = new Set(hashes)
	expect(wanted.length).toBeGreaterThan(0)
	expect(wanted.filter(hash => !listed.has(hash))).toEqual([])
})
