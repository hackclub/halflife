import { afterAll, describe, expect, test } from "bun:test"
import { writeNpsAnswer } from "@/lib/airtable/nps"
import { Role } from "@/lib/enums"
import db from "@/lib/prisma8"
import { formatDbTimestamp } from "@/lib/time"

/** Runs only against a throwaway, migrated `*_e2e` database. No Airtable is configured, so an account that may answer reaches `not_configured`. */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const suffix = crypto.randomUUID().slice(0, 8)
const old = formatDbTimestamp(new Date(Date.now() - 3 * 86_400_000))
const ids = {
	admin: `nps-admin-${suffix}`,
	fresh: `nps-fresh-${suffix}`,
	idle: `nps-idle-${suffix}`,
	user: `nps-user-${suffix}`,
}

const save = (id: string) => writeNpsAnswer(id, { howLikelyRecommend: 9 })

describe.skipIf(!scratch)("writeNpsAnswer", () => {
	afterAll(async () => {
		for (const id of Object.values(ids)) {
			await db.orm.public.Post.where({ userId: id }).deleteAndCount()
			await db.orm.public.UserRole.where({ userId: id }).deleteAndCount()
			await db.orm.public.User.where({ id }).deleteAndCount()
		}
	})

	test("saves only for the accounts the form is offered to", async () => {
		delete process.env.AIRTABLE_API_KEY
		for (const id of Object.values(ids))
			await db.orm.public.User.create({
				email: `${id}@example.com`,
				id,
				...(id === ids.fresh ? {} : { createdAt: old }),
			})
		await db.orm.public.UserRole.create({ role: Role.ADMIN, userId: ids.admin })
		await db.orm.public.Post.create({
			byteSize: 1,
			caption: "Hello",
			contentType: "video/mp4",
			objectKey: `nps-${suffix}`,
			userId: ids.user,
		})
		expect(await save(ids.admin)).toEqual({ skipped: "admin" })
		expect(await save(ids.fresh)).toEqual({ skipped: "new_account" })
		expect(await save(ids.idle)).toEqual({ skipped: "not_started" })
		expect(await save(ids.user)).toEqual({ skipped: "not_configured" })
	})
})
