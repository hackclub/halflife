import { describe, expect, test } from "bun:test"
import type { UploadedObjectSummary } from "@/lib/uploads/r2"
import { selectUnconfirmedForDeletion, UNCONFIRMED_GRACE_MS } from "@/lib/uploads/sweep"

const now = new Date("2026-12-09T12:00:00Z")

function object(key: string, ageMs: number | null): UploadedObjectSummary {
	return {
		key,
		lastModified: ageMs === null ? null : new Date(now.getTime() - ageMs),
		size: 10,
		storageClass: null,
		url: null,
	}
}

describe("selectUnconfirmedForDeletion", () => {
	test("selects an unconfirmed object past the grace", () => {
		const objects = [object("sessions/u/old.mp4", UNCONFIRMED_GRACE_MS + 1)]
		expect(selectUnconfirmedForDeletion(objects, new Set(), now)).toEqual(["sessions/u/old.mp4"])
	})

	test("keeps a confirmed object however old, and a young one however unconfirmed", () => {
		const objects = [
			object("sessions/u/confirmed.mp4", UNCONFIRMED_GRACE_MS * 30),
			object("sessions/u/young.mp4", 1000),
			object("sessions/u/at-grace.mp4", UNCONFIRMED_GRACE_MS),
		]
		expect(selectUnconfirmedForDeletion(objects, new Set(["sessions/u/confirmed.mp4"]), now)).toEqual([])
	})

	test("takes a stale pending upload even when its final key is confirmed", () => {
		const objects = [
			object("pending/sessions/u/a.mp4", UNCONFIRMED_GRACE_MS + 1),
			object("pending/sessions/u/new.mp4", 1000),
		]
		expect(selectUnconfirmedForDeletion(objects, new Set(["sessions/u/a.mp4"]), now)).toEqual([
			"pending/sessions/u/a.mp4",
		])
	})

	test("never deletes on an unknown age", () => {
		expect(selectUnconfirmedForDeletion([object("sessions/u/x.mp4", null)], new Set(), now)).toEqual([])
	})
})
