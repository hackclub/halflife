import { describe, expect, test } from "bun:test"
import { createSlot } from "@/lib/concurrency"

/** A promise with its settled state observable, for asserting who holds a slot and who is still queued. */
function tracked<T>(promise: Promise<T>): { settled(): boolean; value: Promise<T> } {
	let settled = false
	// oxlint-disable-next-line promise/prefer-await-to-then -- observing settlement is the point of the helper
	const value = promise.then(release => {
		settled = true
		return release
	})
	return { settled: () => settled, value }
}

describe("createSlot", () => {
	test("a release followed by a same-tick acquire does not over-admit past the max", async () => {
		const acquire = createSlot(1)
		const releaseFirst = await acquire()

		const waiter = tracked(acquire())
		// A second caller arriving in the same tick as the release, before the queued waiter's wake-up runs. The
		// slot passes straight to the waiter, so this caller queues behind it instead of taking the freed slot.
		releaseFirst()
		const late = tracked(acquire())

		const releaseWaiter = await waiter.value
		expect(waiter.settled()).toBe(true)
		expect(late.settled()).toBe(false)

		releaseWaiter()
		const releaseLate = await late.value
		expect(late.settled()).toBe(true)
		releaseLate()
	})

	test("release is idempotent and cannot mint an extra slot", async () => {
		const acquire = createSlot(1)
		const release = await acquire()

		const second = tracked(acquire())
		release()
		release()
		await Promise.resolve()
		await Promise.resolve()

		const third = tracked(acquire())
		const releaseSecond = await second.value
		expect(second.settled()).toBe(true)
		expect(third.settled()).toBe(false)

		releaseSecond()
		const releaseThird = await third.value
		expect(third.settled()).toBe(true)
		releaseThird()
	})

	test("admits up to max holders at once and queues the rest in order", async () => {
		const acquire = createSlot(2)
		const first = await acquire()
		const second = await acquire()
		const third = tracked(acquire())
		const fourth = tracked(acquire())

		first()
		const releaseThird = await third.value
		expect(third.settled()).toBe(true)
		expect(fourth.settled()).toBe(false)
		second()
		const releaseFourth = await fourth.value
		expect(fourth.settled()).toBe(true)
		releaseThird()
		releaseFourth()
	})
})
