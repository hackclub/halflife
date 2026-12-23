import { describe, expect, test } from "bun:test"
import { type Thread, withItems, withPage } from "./comment-thread"

const c = (id: string): { id: string } => ({ id })
const ids = (thread: Thread<{ id: string }>): string[] => thread.items.map(item => item.id)

describe("a reel's comment thread", () => {
	test("a comment sent to a thread that failed to load leaves it retryable", () => {
		const failed: Thread<{ id: string }> = { items: [], nextCursor: null, status: "error" }
		const sent = withItems(failed, items => [c("new"), ...items])
		expect(sent.status).toBe("error")
		expect(ids(withPage(sent, { items: [c("b"), c("a")], nextCursor: "n" }, null))).toEqual(["new", "b", "a"])
	})

	test("a comment sent while the first page loads stays at the top, once", () => {
		const sent = withItems<{ id: string }>(undefined, items => [c("new"), ...items])
		expect(sent.status).toBe("loading")
		expect(ids(withPage(sent, { items: [c("a")], nextCursor: null }, null))).toEqual(["new", "a"])
		expect(ids(withPage(sent, { items: [c("new"), c("a")], nextCursor: null }, null))).toEqual(["new", "a"])
	})

	test("a later page goes below, without repeating a comment", () => {
		const thread: Thread<{ id: string }> = { items: [c("c"), c("b")], nextCursor: "b", status: "loading" }
		const next = withPage(thread, { items: [c("b"), c("a")], nextCursor: null }, "b")
		expect(ids(next)).toEqual(["c", "b", "a"])
		expect(next.nextCursor).toBeNull()
	})
})
