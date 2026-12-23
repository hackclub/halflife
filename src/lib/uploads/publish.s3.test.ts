import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test"
import { createHash } from "node:crypto"
import { z } from "zod"
import { completeHandoffObject, createHandoff, getHandoffStatus, prepareHandoffUpload } from "@/lib/handoff"
import db from "@/lib/prisma8"
import { PENDING_PREFIX, pendingKey } from "@/lib/uploads/folders"
import { copyObject, listUploadedObjects, objectExists, presignUpload, putObject, statObject } from "@/lib/uploads/r2"
import { sweepUnconfirmedUploads } from "@/lib/uploads/sweep"
import { publishStoredUpload } from "@/lib/uploads/verify"

/**
 * Runs only against a throwaway `*_e2e` database and an S3-compatible server on this machine.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_uploads_e2e S3_ENDPOINT=http://127.0.0.1:9000 S3_BUCKET_NAME=… S3_ACCESS_KEY_ID=… S3_SECRET_ACCESS_KEY=… bun test --conditions=react-server src/lib/uploads/publish.s3.test.ts`.
 */
const scratch =
	/\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
	&& /^http:\/\/(127\.0\.0\.1|localhost):/.test(process.env.S3_ENDPOINT ?? "")
const userId = `publish-user-${Math.random().toString(36).slice(2, 8)}`

const SignedSchema = z.object({ objectKey: z.string(), uploadUrl: z.string() })

/** Post to a route with the request alone, as the mocked guard below takes it. */
async function ask(route: (...args: never[]) => unknown, body: unknown): Promise<Response> {
	const req = new Request("http://localhost/x", {
		body: JSON.stringify(body),
		headers: { "content-type": "application/json" },
		method: "POST",
	})
	const answer: unknown = await Reflect.apply(route, undefined, [req])
	if (!(answer instanceof Response)) throw new TypeError("The route did not answer with a response")
	return answer
}

const VIDEO = Buffer.from("00000018667479706d703432000000006d70343269736f6d", "hex")
const OTHER_VIDEO = Buffer.concat([VIDEO, Buffer.from("another recording")])
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
)

const videoKey = (): string => `sessions/${userId}/${crypto.randomUUID()}.mp4`
const claim = { contentType: "video/mp4", filename: "a.mp4", size: VIDEO.length }

async function send(url: string | null, body: Buffer, type: string): Promise<void> {
	const res = await fetch(url ?? "", { body: new Uint8Array(body), headers: { "content-type": type }, method: "PUT" })
	if (!res.ok) throw new Error(`The bucket answered ${res.status}`)
}

describe.skipIf(!scratch)("publishing a direct upload", () => {
	beforeAll(async () => {
		await db.orm.public.User.create({ email: `${userId}@example.com`, id: userId })
	})

	afterAll(async () => {
		await db.orm.public.UploadHandoff.where({ userId }).deleteAll()
		await db.orm.public.UploadedObject.where({ userId }).deleteAll()
		await db.orm.public.User.where({ id: userId }).deleteFirst()
	})

	test("the signed URL writes to pending, and confirming moves the file to its key", async () => {
		const key = videoKey()
		const { objectKey, uploadUrl } = await presignUpload(key, "video/mp4")
		expect(objectKey).toBe(key)
		await send(uploadUrl, VIDEO, "video/mp4")
		expect(await objectExists(key)).toBe(false)

		const published = await publishStoredUpload(key, "video", "video/mp4")
		expect(published.size).toBe(VIDEO.length)
		expect(await statObject(key)).toMatchObject({ size: VIDEO.length, type: "video/mp4" })
		expect(await objectExists(pendingKey(key))).toBe(false)
	})

	test("the same URL cannot change the file once it is confirmed, even through a second confirm", async () => {
		const key = videoKey()
		const { uploadUrl } = await presignUpload(key, "video/mp4")
		await send(uploadUrl, VIDEO, "video/mp4")
		await publishStoredUpload(key, "video", "video/mp4")

		await send(uploadUrl, OTHER_VIDEO, "video/mp4")
		expect((await publishStoredUpload(key, "video", "video/mp4")).size).toBe(VIDEO.length)
		expect((await statObject(key)).size).toBe(VIDEO.length)
		expect(await objectExists(pendingKey(key))).toBe(false)
	})

	test("confirming twice, in turn or at once, gives the same answer", async () => {
		const key = videoKey()
		await send((await presignUpload(key, "video/mp4")).uploadUrl, VIDEO, "video/mp4")
		const both = await Promise.all([
			publishStoredUpload(key, "video", "video/mp4"),
			publishStoredUpload(key, "video", "video/mp4"),
		])
		const again = await publishStoredUpload(key, "video", "video/mp4")
		expect(both).toEqual([again, again])
	})

	test("refuses a copy when the file changed after it was checked", async () => {
		const key = videoKey()
		await putObject(pendingKey(key), VIDEO, "video/mp4")
		const { etag } = await statObject(pendingKey(key))
		await putObject(pendingKey(key), OTHER_VIDEO, "video/mp4")
		await expect(copyObject(pendingKey(key), key, etag)).rejects.toThrow("changed while it was being checked")
		expect(await objectExists(key)).toBe(false)
	})

	test("discards what fails the checks, and never publishes it", async () => {
		const text = videoKey()
		await send((await presignUpload(text, "video/mp4")).uploadUrl, Buffer.from("<html>not a video</html>"), "video/mp4")
		await expect(publishStoredUpload(text, "video", "video/mp4")).rejects.toThrow("does not look like a video")
		const typed = videoKey()
		await send((await presignUpload(typed, "video/mp4")).uploadUrl, VIDEO, "text/html")
		await expect(publishStoredUpload(typed, "video", "video/mp4")).rejects.toThrow("wrong content type")
		const misnamed = `sessions/${userId}/${"0".repeat(64)}.png`
		await send((await presignUpload(misnamed, "image/png")).uploadUrl, PNG, "image/png")
		await expect(publishStoredUpload(misnamed, "image", "image/png")).rejects.toThrow("did not pass the checks")
		await expect(publishStoredUpload(videoKey(), "video", "video/mp4")).rejects.toThrow("did not arrive")
		for (const key of [text, typed, misnamed]) {
			expect(await objectExists(key)).toBe(false)
			expect(await objectExists(pendingKey(key))).toBe(false)
		}
	})

	test("a phone's upload is published, recorded, and safe to confirm again", async () => {
		const handoff = await createHandoff(userId)
		const { objectKey, uploadUrl } = await prepareHandoffUpload(handoff.token, claim)
		await send(uploadUrl, VIDEO, "video/mp4")
		expect(await completeHandoffObject(handoff.token, { ...claim, objectKey })).toEqual({ objectKey })
		expect(await getHandoffStatus(handoff.id, userId)).toMatchObject({ objectKey, state: "ready" })
		expect(await db.orm.public.UploadedObject.where({ objectKey, userId }).first()).not.toBeNull()

		expect(await completeHandoffObject(handoff.token, { ...claim, objectKey })).toEqual({ objectKey })
		await expect(completeHandoffObject(handoff.token, { ...claim, objectKey: videoKey() })).rejects.toThrow(
			"already been used",
		)
	})

	test("the routes keep their contract, and refuse a pending key or someone else's", async () => {
		void mock.module("@/lib/guards", () => ({
			withWriteSession: (handler: (req: Request, ctx: unknown) => Promise<Response>) => (req: Request) =>
				handler(req, { gate: { roles: [], user: { id: userId } } }),
		}))
		const { POST: presign } = await import("@/app/api/upload/presign/route")
		const { POST: confirm } = await import("@/app/api/upload/confirm/route")
		const picture = {
			contentType: "image/png",
			filename: "a.png",
			sha256: createHash("sha256").update(PNG).digest("hex"),
			size: PNG.length,
		}
		const signed = SignedSchema.parse(await (await ask(presign, picture)).json())
		expect(signed.objectKey).toBe(`sessions/${userId}/${picture.sha256}.png`)
		await send(signed.uploadUrl, PNG, "image/png")
		const said = { contentType: "image/png", objectKey: signed.objectKey, size: PNG.length }
		expect((await ask(confirm, said)).status).toBe(201)
		expect((await ask(confirm, said)).status).toBe(201)
		// Already stored: no URL to send to, and confirming it still works.
		expect(await (await ask(presign, picture)).json()).toMatchObject({ objectKey: signed.objectKey, uploadUrl: null })

		expect((await ask(confirm, { ...said, objectKey: pendingKey(signed.objectKey) })).status).toBe(403)
		expect((await ask(confirm, { ...said, objectKey: `pending/${userId}/x.png` })).status).toBe(400)
		expect((await ask(confirm, { ...said, objectKey: "sessions/someone-else/x.png" })).status).toBe(403)
	})

	test("the sweep looks at pending uploads and leaves a fresh one", async () => {
		const key = videoKey()
		await putObject(pendingKey(key), VIDEO, "video/mp4")
		expect((await sweepUnconfirmedUploads({ dryRun: false })).deleted).toBe(0)
		const { objects } = await listUploadedObjects({ prefix: PENDING_PREFIX })
		expect(objects.map(object => object.key)).toContain(pendingKey(key))
	})
})
