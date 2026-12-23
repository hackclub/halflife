import { type AirtableRecord, getAirtableConfig, updateAirtableRows } from "../src/lib/airtable/client"
import { existingColumns } from "../src/lib/airtable/field-probe"
import { drainedRecordRows, LOOPS_FIELDS, listSignupRecords, resolveSignupRow } from "../src/lib/airtable/loops"
import { RSVP_TABLE_ID } from "../src/lib/airtable/schema"
import { scheduledWeekFor } from "../src/lib/config/program"
import db from "../src/lib/prisma8"
import { runBackfill } from "./lib/airtable-backfill"

/**
 * Backfill the `Loops - halfLifeWeek{n}ProjectSubmitted` checkboxes on the Signups table.
 *
 * These boxes are ticked live on submit (see `syncLoopsWeekSubmitted` in lib/airtable/loops) and healed hourly by `loops-sync`, which now covers them. Rows from before the live tick landed carry nothing, so this replays the state Postgres already holds onto them: week n is ticked when any hand-in exists for that scheduled week, in any state.
 *
 * Only the ten submitted boxes are ever written – the rest of the Loops columns are left alone, so this is safe to run even while the hourly sync owns them. Rows whose boxes already agree are left untouched, so a second run writes nothing.
 *
 * Read-only unless `--commit` is passed. Run with `bun --conditions=react-server scripts/backfill-loops-submitted.ts [--commit]`. In production run it where `DATABASE_URL` and the Airtable secrets both point at the live base, not from a dev machine against a local Postgres.
 */

const commit = process.argv.includes("--commit")
const WEEKS = Array.from({ length: 10 }, (_, i) => i + 1)

/** Every Signups row, indexed by every key the sync resolves with. */
function indexSignups(rows: readonly AirtableRecord[]) {
	const byEmail = new Map<string, AirtableRecord>()
	const byUserId = new Map<string, AirtableRecord>()
	for (const row of rows) {
		const email = row.fields[LOOPS_FIELDS.email]
		if (typeof email === "string" && !byEmail.has(email.trim().toLowerCase()))
			byEmail.set(email.trim().toLowerCase(), row)
		const userId = row.fields[LOOPS_FIELDS.userId]
		if (typeof userId === "string" && !byUserId.has(userId.trim())) byUserId.set(userId.trim(), row)
	}
	return { byEmail, byUserId }
}

async function main() {
	const config = getAirtableConfig()
	if (!config) throw new Error("Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID first")

	const wanted = WEEKS.map(LOOPS_FIELDS.submitted)
	const writable = await existingColumns(config, RSVP_TABLE_ID, wanted)
	const columns = wanted.filter(c => writable.has(c))
	if (columns.length === 0)
		throw new Error(
			`None of the ${wanted.map(c => `\`${c}\``).join(", ")} columns are on ${RSVP_TABLE_ID}; create them in Airtable before backfilling.`,
		)
	if (columns.length < wanted.length)
		console.log(`Only ${columns.length}/10 submitted columns exist; backfilling those and skipping the rest.`)

	const users = await db.orm.public.User.select("email", "id")
		.include("themeProjects", projects =>
			projects
				.where({ deletedAt: null })
				.select("theme")
				.include("submissions", submissions => submissions.select("phase", "scheduledWeek")),
		)
		.all()
	// Week n is ticked when any hand-in exists for that scheduled week, in any state. Rows from before `scheduledWeek` was recorded fall back to the theme and phase's own week; the warm-up's week 0 is not a program week.
	const wantByUser = new Map<string, Set<number>>()
	for (const u of users) {
		const weeks = new Set<number>()
		for (const p of u.themeProjects)
			for (const s of p.submissions) {
				const w = s.scheduledWeek ?? scheduledWeekFor(p.theme, s.phase)
				if (w >= 1 && w <= 10) weeks.add(w)
			}

		wantByUser.set(u.id, weeks)
	}
	const submitters = users.filter(u => (wantByUser.get(u.id)?.size ?? 0) > 0)
	console.log(`Users: ${users.length} (${submitters.length} with at least one hand-in)`)

	const records = await listSignupRecords(config, [LOOPS_FIELDS.email, LOOPS_FIELDS.userId, ...columns])
	const rows = { ...indexSignups(records), byRecordId: await drainedRecordRows(records) }

	const updates = new Map<string, { [_: string]: boolean }>()
	let matched = 0
	let unmatched = 0
	let aligned = 0
	for (const u of users) {
		const want = wantByUser.get(u.id) ?? new Set<number>()
		// Nobody to heal for someone who never handed anything in and whose row (if any) the listing already shows as clear – the hourly sync owns that steady state.
		if (want.size === 0) continue
		const hit = resolveSignupRow(u, rows)
		if (!hit) {
			unmatched++
			continue
		}
		matched++
		const fields: { [_: string]: boolean } = {}
		for (const c of columns) {
			const n = Number(/Week(\d+)ProjectSubmitted/.exec(c)?.[1])
			const value = want.has(n)
			if ((hit.row.fields[c] === true) !== value) fields[c] = value
		}
		if (Object.keys(fields).length === 0) aligned++
		else {
			const prev = updates.get(hit.row.id) ?? {}
			updates.set(hit.row.id, { ...prev, ...fields })
		}
	}

	console.log(
		`matched: ${matched}, unmatched (no Signups row): ${unmatched}, aligned: ${aligned}, to update: ${updates.size}`,
	)
	for (const [id, fields] of [...updates].slice(0, 10)) console.log(`  ${id}  →  ${JSON.stringify(fields)}`)
	if (updates.size > 10) console.log(`  …and ${updates.size - 10} more`)

	if (!commit) {
		console.log("Dry run. Pass --commit to tick the submitted boxes on these rows.")
		return
	}

	const { failed, written } = await updateAirtableRows(
		config,
		RSVP_TABLE_ID,
		[...updates].map(([id, fields]) => ({ fields, id })),
		"updateSignupsSubmitted",
	)
	console.log(`updated: ${written}, failed: ${failed}`)
	if (failed > 0) process.exitCode = 1
}

await runBackfill(main)
