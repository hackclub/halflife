import { describe, expect, test } from "bun:test"
import { createSlot } from "@/lib/concurrency"

const tick = async (): Promise<void> => {
	await Promise.resolve()
	await Promise.resolve()
}

describe("createSlot", () => {
	test("a release followed by a same-tick acquire does not over-admit past the max", async () => {
		const acquire = createSlot(1)
		const releaseFirst = await acquire()

		let waiterHolds = false
		const waiting = acquire().then(release => {
			waiterHolds = true
			return release
		})
		// A second caller arriving in the same tick as the release, before the queued waiter's wake-up runs. The
		// slot passes straight to the waiter, so this caller queues behind it instead of taking the freed slot.
		releaseFirst()
		let lateHolds = false
		const late = acquire().then(release => {
			lateHolds = true
			return release
		})

		const releaseWaiter = await waiting
		expect(waiterHolds).toBe(true)
		expect(lateHolds).toBe(false)

		releaseWaiter()
		const releaseLate = await late
		expect(lateHolds).toBe(true)
		releaseLate()
	})

	test("release is idempotent and cannot mint an extra slot", async () => {
		const acquire = createSlot(1)
		const release = await acquire()

		let secondHolds = false
		const second = acquire().then(next => {
			secondHolds = true
			return next
		})
		release()
		release()
		await tick()

		let thirdHolds = false
		const third = acquire().then(next => {
			thirdHolds = true
			return next
		})
		const releaseSecond = await second
		expect(secondHolds).toBe(true)
		expect(thirdHolds).toBe(false)

		releaseSecond()
		const releaseThird = await third
		expect(thirdHolds).toBe(true)
		releaseThird()
	})

	test("admits up to max holders at once and queues the rest in order", async () => {
		const acquire = createSlot(2)
		const order: string[] = []
		const first = await acquire()
		const second = await acquire()
		const thirdWait = acquire().then(release => {
			order.push("third")
			return release
		})
		const fourthWait = acquire().then(release => {
			order.push("fourth")
			return release
		})

		first()
		const third = await thirdWait
		expect(order).toEqual(["third"])
		second()
		const fourth = await fourthWait
		expect(order).toEqual(["third", "fourth"])
		third()
		fourth()
	})
})
