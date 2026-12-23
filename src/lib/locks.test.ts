import { describe, expect, test } from "bun:test"
import { lockUserCredit } from "@/lib/currency"
import { lockKey } from "@/lib/locks"
import type { DbOrTx } from "@/lib/prisma8"

/** A transaction stand-in recording the plan lockKey built and executed. */
function fakeTx(): { calls: { strings: string[]; values: unknown[] }[]; tx: DbOrTx } {
	const calls: { strings: string[]; values: unknown[] }[] = []
	const tx = {
		execute: (plan: { strings: string[]; values: unknown[] }) => {
			calls.push(plan)
			return Promise.resolve()
		},
		raw: {
			sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
				affectedCount: () => ({ build: () => ({ strings: [...strings], values }) }),
			}),
		},
	}
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the fake implements only the two calls lockKey makes
	return { calls, tx: tx as unknown as DbOrTx }
}

describe("lockKey", () => {
	test("takes the transaction advisory lock on the hashed key, as the plan's only parameter", async () => {
		const { calls, tx } = fakeTx()
		await lockKey(tx, "lapse:user-1")
		expect(calls).toHaveLength(1)
		expect(calls[0]?.strings.join("?")).toBe("SELECT pg_advisory_xact_lock(hashtextextended(?, 0))")
		expect(calls[0]?.values).toEqual(["lapse:user-1"])
	})
})

describe("lockUserCredit", () => {
	test("serializes on the credit-namespaced key for the one user", async () => {
		const { calls, tx } = fakeTx()
		await lockUserCredit(tx, "user-42")
		expect(calls[0]?.values).toEqual(["credit:user-42"])
	})
})
