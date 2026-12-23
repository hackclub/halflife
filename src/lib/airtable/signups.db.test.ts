import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { z } from "zod"
import { syncLoopsProperties } from "@/lib/airtable/loops"
import { bufferRsvp, bufferRsvpForUser, drainRsvpBuffer } from "@/lib/airtable/rsvp"
import { fieldKey, RSVP } from "@/lib/airtable/schema"
import { backfillAnalytics } from "@/lib/analytics"
import { Theme } from "@/lib/enums"
import db from "@/lib/prisma8"

/**
 * Runs only against a throwaway `*_e2e` database, with a stand-in for Airtable.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_airtable_e2e bun --conditions=react-server test src/lib/airtable/signups.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const EMAIL = fieldKey(RSVP.fields.email)
const realFetch = globalThis.fetch
const realKeys = { base: process.env.AIRTABLE_BASE_ID, key: process.env.AIRTABLE_API_KEY }

interface Row {
	fields: { [_: string]: unknown }
	id: string
}
const cells = z.record(z.string(), z.unknown())
const Body = z.object({
	fields: cells.optional(),
	performUpsert: z.unknown().optional(),
	records: z.array(z.object({ fields: cells, id: z.string().optional() })).optional(),
})

/** The Signups table: list, patch and upsert, refusing a whole request for one missing row as Airtable does. */
let table = new Map<string, Row["fields"]>()
let duringWrite: (() => Promise<void>) | null = null
const gone = () =>
	Response.json({ error: { message: "Record does not exist", type: "ROW_DOES_NOT_EXIST" } }, { status: 422 })

async function airtable(url: string | URL | Request, init?: RequestInit): Promise<Response> {
	if (init?.method !== "PATCH")
		return Response.json({ records: [...table].map(([id, fields]) => ({ fields, id })) satisfies Row[] })
	await duringWrite?.()
	const body = Body.parse(JSON.parse(typeof init.body === "string" ? init.body : "{}"))
	if (body.performUpsert) {
		const fields = body.records?.[0]?.fields ?? {}
		const id = [...table].find(([, row]) => row[EMAIL] === fields[EMAIL])?.[0] ?? `recNew${table.size}`
		table.set(id, { ...table.get(id), ...fields })
		return Response.json({ records: [{ fields, id }], updatedRecords: [] })
	}
	const single = new URL(String(url instanceof Request ? url.url : url)).pathname.split("/").at(-1) ?? ""
	const rows = body.records ?? [{ fields: body.fields ?? {}, id: single }]
	if (rows.some(row => !table.has(row.id ?? ""))) return gone()
	for (const row of rows) table.set(row.id ?? "", { ...table.get(row.id ?? ""), ...row.fields })
	return Response.json({ fields: {}, id: single, records: [] })
}

const held = (email: string) => db.orm.public.RsvpBuffer.where({ email }).first()
const person = (id: string) => db.orm.public.User.create({ email: `${id}@example.com`, emailVerified: true, id })

describe.skipIf(!scratch)("the Signups table", () => {
	beforeEach(async () => {
		process.env.AIRTABLE_API_KEY = "test"
		process.env.AIRTABLE_BASE_ID = "appTest"
		globalThis.fetch = airtable
		table = new Map()
		duringWrite = null
		await db.orm.public.RsvpBuffer.where(row => row.id.isNotNull()).deleteAll()
		await db.orm.public.User.where(row => row.id.isNotNull()).deleteAll()
	})

	afterAll(() => {
		globalThis.fetch = realFetch
		process.env.AIRTABLE_API_KEY = realKeys.key
		process.env.AIRTABLE_BASE_ID = realKeys.base
		if (realKeys.key === undefined) delete process.env.AIRTABLE_API_KEY
		if (realKeys.base === undefined) delete process.env.AIRTABLE_BASE_ID
	})

	test("an account made while its signup is being drained is still sent", async () => {
		await bufferRsvp({ email: "a@example.com" })
		duringWrite = () => bufferRsvpForUser("user-a", "a@example.com", null)
		await drainRsvpBuffer()
		expect(await held("a@example.com")).toMatchObject({ syncedToAirtable: false, userId: "user-a" })
		expect((await held("a@example.com"))?.airtableRecordId).not.toBeNull()

		duringWrite = null
		await drainRsvpBuffer()
		expect(await held("a@example.com")).toMatchObject({ syncedToAirtable: true })
		expect([...table.values()]).toMatchObject([{ [fieldKey(RSVP.fields.userId)]: "user-a" }])
	})

	test("a signup whose row was deleted moves to the row its email is on", async () => {
		await db.orm.public.RsvpBuffer.create({ airtableRecordId: "recDead", email: "b@example.com" })
		table.set("recLive", { [EMAIL]: "b@example.com" })
		expect(await drainRsvpBuffer()).toMatchObject({ failed: 0 })
		expect(await held("b@example.com")).toMatchObject({ airtableRecordId: "recLive", syncedToAirtable: true })
	})

	test("a signed-in signup taken while Airtable is down keeps its account, and never moves to another", async () => {
		await bufferRsvp({ email: "c@example.com" })
		await bufferRsvp({ email: "c@example.com", userId: "user-c" })
		await bufferRsvp({ email: "c@example.com", userId: "user-other" })
		expect(await held("c@example.com")).toMatchObject({ finishedAccountCreation: true, userId: "user-c" })
	})

	test("one deleted row costs the Loops sync nothing but that row", async () => {
		const ids = Array.from({ length: 25 }, (_, i) => `loops-${String(i).padStart(2, "0")}`)
		for (const id of ids) {
			await person(id)
			await db.orm.public.User.where({ id }).updateAll({ lastLoginAt: "2026-12-01 00:00:00.000" })
			table.set(`rec-${id}`, { [EMAIL]: `${id}@example.com` })
		}
		await db.orm.public.RsvpBuffer.create({
			airtableRecordId: "recDead",
			email: "loops-00@example.com",
			userId: "loops-00",
		})
		expect(await syncLoopsProperties()).toMatchObject({ failed: 0, matched: 25, updated: 25 })
		// The link heals too, so the next run reaches the row by its id.
		expect((await held("loops-00@example.com"))?.airtableRecordId).toBe("rec-loops-00")

		for (const id of ids) await db.orm.public.User.where({ id }).updateAll({ lastLoginAt: "2026-12-02 00:00:00.000" })
		// Deleted between the listing and the write.
		duringWrite = () => Promise.resolve(void table.delete("rec-loops-03"))
		expect(await syncLoopsProperties()).toMatchObject({ failed: 1, updated: 24 })
	})

	test("running the analytics backfill again keeps the dates already held", async () => {
		await person("maker")
		await db.orm.public.ThemeProject.create({
			description: "A lamp",
			namedAt: "2026-10-01 00:00:00.000",
			requestedTier: 1,
			theme: Theme.WARMUP,
			title: "Lamp",
			userId: "maker",
		})
		await backfillAnalytics()
		const project = await db.orm.public.ThemeProject.where({ userId: "maker" }).select("namedAt").first()
		expect(project?.namedAt).toStartWith("2026-10-01")
		const user = await db.orm.public.User.where({ id: "maker" }).select("firstProjectAt").first()
		expect(user?.firstProjectAt).toStartWith("2026-10-01")
	})
})
