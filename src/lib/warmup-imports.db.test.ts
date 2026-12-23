import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { fieldKey, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { importWarmupProjects } from "@/lib/airtable/warmup-import"
import { Phase } from "@/lib/enums"
import { importMacondoProjects } from "@/lib/macondo-projects-csv"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { createWarmupProject } from "@/lib/provisioning"

/**
 * Runs only against a throwaway `*_e2e` database.
 *
 * Run with `DATABASE_URL=postgresql://…/halflife_warmup_e2e bun --conditions=react-server test src/lib/warmup-imports.db.test.ts`.
 */
const scratch = /\/[A-Za-z0-9_]*_e2e(\?|$)/.test(process.env.DATABASE_URL ?? "")
const actor = { email: null, id: "importer" }
const HEAD = "project_id,project_title,author_email,journals"
const realFetch = globalThis.fetch
const realKeys = { AIRTABLE_API_KEY: process.env.AIRTABLE_API_KEY, AIRTABLE_BASE_ID: process.env.AIRTABLE_BASE_ID }

const journals = (content: string) =>
	`"${JSON.stringify([{ content, created_at: "2026-10-02", hours: 2, title: "Day 1" }]).replaceAll('"', '""')}"`
const countOf = async (table: "PhaseSubmission" | "ThemeProject" | "User" | "WorkSession") =>
	(await db.orm.public[table].aggregate(a => ({ n: a.count() }))).n
const counts = async () => ({
	handIns: await countOf("PhaseSubmission"),
	projects: await countOf("ThemeProject"),
	sessions: await countOf("WorkSession"),
	users: await countOf("User"),
})

describe.skipIf(!scratch)("warm-up imports", () => {
	beforeEach(async () => {
		await db.orm.public.ThemeProject.where(row => row.id.isNotNull()).deleteAll()
		await db.orm.public.AuditLog.where(row => row.id.isNotNull()).deleteAll()
		await db.orm.public.User.where(row => row.id.isNotNull()).deleteAll()
		await db.orm.public.User.create({ email: "importer@example.com", emailVerified: true, id: actor.id })
		await getProgramSettings()
	})

	afterAll(() => {
		globalThis.fetch = realFetch
		for (const [key, value] of Object.entries(realKeys))
			if (value === undefined) delete process.env[key]
			else process.env[key] = value
	})

	test("two overlapping Macondo runs of one file make one project per row", async () => {
		const csv = [HEAD, ...[1, 2, 3].map(n => `m${n},Lamp ${n},maker@example.com,${journals("Wired it")}`)].join("\n")
		const [a, b] = await Promise.all([importMacondoProjects(actor, csv), importMacondoProjects(actor, csv)])
		expect(a.imported + b.imported).toBe(3)
		expect(a.failed + b.failed).toBe(0)
		expect(await counts()).toEqual({ handIns: 3, projects: 3, sessions: 3, users: 2 })
		expect(await importMacondoProjects(actor, csv)).toMatchObject({ alreadyImported: 3, imported: 0 })
	})

	test("imported projects do not use up the maker's warm-up limit", async () => {
		const csv = [HEAD, ...[1, 2, 3].map(n => `m${n},Lamp ${n},maker@example.com,${journals("Wired it")}`)].join("\n")
		expect(await importMacondoProjects(actor, csv)).toMatchObject({ imported: 3 })
		const { id: userId } = await db.orm.public.User.where({ email: "maker@example.com" }).firstOrThrow()
		const own = (n: number) => ({
			description: null,
			githubRepo: null,
			requestedTier: 1,
			title: `Own ${n}`,
			userId,
			warmupPhase: Phase.DESIGN,
		})
		for (const n of [1, 2, 3]) await createWarmupProject(own(n))
		expect(await createWarmupProject(own(4)).catch(String)).toContain("already have 3")
	})

	test("a row that fails part-way leaves nothing behind, and the rest are filed", async () => {
		const csv = [
			HEAD,
			`bad,Broken,bad@example.com,${journals("nul \u0000 byte")}`,
			`good,Fine,good@example.com,${journals("ok")}`,
		].join("\n")
		expect(await importMacondoProjects(actor, csv)).toMatchObject({ failed: 1, imported: 1 })
		expect(await importMacondoProjects(actor, csv)).toMatchObject({ alreadyImported: 1, failed: 1 })
		expect(await counts()).toEqual({ handIns: 1, projects: 1, sessions: 1, users: 2 })
	})

	test("a banned maker's row is refused by name", async () => {
		await db.orm.public.User.create({
			bannedAt: "2026-10-01 00:00:00.000",
			email: "Banned@example.com",
			emailVerified: true,
		})
		const summary = await importMacondoProjects(actor, `${HEAD}\nm1,Lamp,banned@example.com,`)
		expect(summary.outcomes[0]).toMatchObject({ reason: "Account is banned", status: "failed" })
		expect((await counts()).projects).toBe(0)
	})

	test("the Airtable import files a row once, up to the warm-up limit", async () => {
		process.env.AIRTABLE_API_KEY = "test"
		process.env.AIRTABLE_BASE_ID = "appTest"
		const { email, hoursSelfReported, projectName, stage } = YSWS_SUBMISSION.fields
		const records = [1, 2, 3, 4].map(n => ({
			createdTime: `2026-10-0${n}T00:00:00.000Z`,
			fields: {
				[email.name]: "maker@example.com",
				[hoursSelfReported.name]: 4,
				[projectName.name]: `Lamp ${n}`,
				[stage.name]: "Design",
			},
			id: `rec${n}`,
		}))
		const patched: string[] = []
		const answer = (_url: string | URL | Request, init?: RequestInit): Promise<Response> => {
			if (init?.method === "PATCH") patched.push(typeof init.body === "string" ? init.body : "")
			return Promise.resolve(Response.json({ records }))
		}
		globalThis.fetch = answer
		expect(await importWarmupProjects(actor)).toMatchObject({ failed: 0, imported: 3, skipped: 1 })
		expect(patched).toHaveLength(3)
		expect(patched[0]).toContain(fieldKey(YSWS_SUBMISSION.fields.reviewStatus))
		expect(await counts()).toEqual({ handIns: 3, projects: 3, sessions: 3, users: 2 })
		const project = await db.orm.public.ThemeProject.where({ title: "Lamp 1" }).first()
		expect(project).toMatchObject({ buildStatus: "draft", designStatus: "in_review", theme: "WARMUP" })
		expect(await importWarmupProjects(actor)).toMatchObject({ alreadyImported: 3, imported: 0, skipped: 1 })
	})
})
