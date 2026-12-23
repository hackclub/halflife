import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { completeHandoff, createHandoff, getHandoffStatus, prepareHandoffUpload } from "@/lib/handoff"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_handoff_e2e bun test --conditions=react-server src/lib/handoff.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = Math.random().toString(36).slice(2, 8)
const userId = `handoff-user-${suffix}`
const S3 = { S3_ACCESS_KEY_ID: "x", S3_BUCKET_NAME: "x", S3_ENDPOINT: "http://127.0.0.1:9", S3_SECRET_ACCESS_KEY: "x" }
const bytes = Buffer.from("00000018667479706d703432000000006d70343269736f6d", "hex")
const before = Object.fromEntries(Object.keys(S3).map(name => [name, process.env[name]]))

describe.skipIf(!scratch)("handoff fallback", () => {
	beforeAll(async () => {
		// A bucket nothing answers for, so the upload through the server fails after the code is spent.
		Object.assign(process.env, S3)
		await db.orm.public.User.create({ email: `${userId}@example.com`, id: userId })
	})

	afterAll(async () => {
		Object.assign(process.env, before)
		await db.orm.public.User.where({ id: userId }).deleteAndCount()
	})

	test("a spent code never reports the key of an upload that did not arrive", async () => {
		const handoff = await createHandoff(userId)
		await prepareHandoffUpload(handoff.token, { contentType: "video/mp4", filename: "a.mp4", size: bytes.length })
		const sent = completeHandoff(handoff.token, {
			bytes: () => Promise.resolve(bytes),
			name: "a.mp4",
			size: bytes.length,
			type: "video/mp4",
		})
		await expect(sent).rejects.toThrow()
		expect((await getHandoffStatus(handoff.id, userId))?.state).toBe("waiting")
	})
})
