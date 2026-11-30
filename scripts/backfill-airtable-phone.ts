import "../src/lib/auth"
import {
	type AirtableConfig,
	AirtableListSchema,
	airtableFetch,
	getAirtableConfig,
	withRateLimitRetry,
} from "../src/lib/airtable/client"
import { fieldKey, YSWS_SUBMISSION } from "../src/lib/airtable/schema"
import { recordIdsFromSyncEvents } from "../src/lib/airtable/sync"
import { updateYswsRecord } from "../src/lib/airtable/ysws"
import { AuditAction, type Phase } from "../src/lib/enums"
import { fetchHcaIdentity } from "../src/lib/hca-profile"
import { oauthAccessToken } from "../src/lib/oauth-token"
import { decryptUserPII } from "../src/lib/pii"
import db from "../src/lib/prisma8"
import { phaseSchema } from "../src/lib/schemas/common"

/**
 * Fill the blank `Phone Number` cell on `YSWS Project Submission` rows with the maker's phone number from Hack Club Auth.
 *
 * Physical fulfilment needs a phone number on the row, and rows written before the column existed have none. The number is read from the maker's stored copy first, which sign-ins and hand-ins keep current. HCA (`phone_number` on `/api/v1/me`, under `basic_info`, which the app already requests) is only asked for a maker with no stored number, once per maker with a blank row. The number is then written into every one of their rows that is still blank.
 *
 * Runs daily as the `airtable-phone-backfill` Orchard job (`jobs/steps/airtable-phone-backfill.json`), so a number a maker adds to HCA later reaches their row without anyone running it by hand.
 *
 * Only blank cells are written, so a value already on a row is never overwritten. A row whose maker has no HCA account, or whose HCA identity has no phone number, is listed with the reason. The maker has to add a number at https://auth.hackclub.com before a rerun can fill it.
 *
 * The number is never printed or written to a file: it is personal data, and this only moves it from HCA to Airtable.
 *
 * The column has to exist on the table first. Without it, every write is refused by Airtable and reported as failed, and nothing else on the row changes.
 *
 * Read-only unless `--commit` is passed. Run with `bun --conditions=react-server scripts/backfill-airtable-phone.ts [--commit]`. In production run it where `DATABASE_URL`, the Airtable secrets, and the HCA credentials all point at the live environment.
 */

const commit = process.argv.includes("--commit")

interface Target {
	phase: Phase
	recordId: string
	title: string
	userId: string
}

interface Update extends Target {
	phone: string
}

interface Missing {
	phase: Phase
	reason: string
	recordId: string
	title: string
}

interface PhoneLookup {
	phone: string | null
	reason: string
}

function textCell(value: unknown): string {
	return typeof value === "string" ? value.trim() : ""
}

/** The phone cell of every submission row, keyed by record id. A row missing from the result has been deleted in Airtable. */
async function phoneCells(config: AirtableConfig, key: string): Promise<Map<string, string>> {
	const byId = new Map<string, string>()
	let offset: string | undefined
	do {
		const page = await withRateLimitRetry("listYswsPhones", () =>
			airtableFetch(
				AirtableListSchema,
				config,
				`${encodeURIComponent(YSWS_SUBMISSION.tableId)}?pageSize=100&fields%5B%5D=${encodeURIComponent(key)}${offset ? `&offset=${encodeURIComponent(offset)}` : ""}`,
			),
		)
		for (const record of page.records) byId.set(record.id, textCell(record.fields[key]))
		;({ offset } = page)
	} while (offset)
	return byId
}

/** The phone number HCA holds for this maker, or the reason there is none. Never throws: one maker's failure must not stop the rest. */
async function phoneFor(userId: string): Promise<PhoneLookup> {
	try {
		// The stored copy first, as the address backfill does: sign-ins and hand-ins keep it current, so HCA is only asked for a maker whose number is not on file.
		const user = await db.orm.public.User.whereUnique({ id: userId }).select("encryptedPhone").first()
		const stored = decryptUserPII({ encryptedPhone: user?.encryptedPhone }).phone?.trim()
		if (stored) return { phone: stored, reason: "" }

		const account = await db.orm.public.Account.where({ providerId: "hca", userId }).select("id").first()
		if (!account) return { phone: null, reason: "No linked HCA account" }

		const accessToken = await oauthAccessToken(account.id, userId)
		if (!accessToken) return { phone: null, reason: "HCA token could not be refreshed; the maker has to sign in again" }

		const { phone } = await fetchHcaIdentity(accessToken)
		if (!phone) return { phone: null, reason: "HCA has no phone number for this account (or did not answer)" }
		return { phone, reason: "" }
	} catch (err) {
		console.warn(`[phone] HCA lookup failed for ${userId}:`, err)
		return { phone: null, reason: "HCA lookup failed; see the log above" }
	}
}

async function main() {
	const config = getAirtableConfig()
	if (!config) {
		console.error("Set AIRTABLE_API_KEY and AIRTABLE_BASE_ID first")
		process.exit(1)
	}
	const key = fieldKey(YSWS_SUBMISSION.fields.phone)

	const projects = await db.orm.public.ThemeProject.where({ deletedAt: null }).select("id", "title", "userId").all()
	if (projects.length === 0) {
		console.log("No projects; nothing to backfill.")
		return
	}

	const events = await db.orm.public.AuditLog.where({ action: AuditAction.AIRTABLE_SYNC_SUCCESS })
		.where(entry => entry.targetId.in(projects.map(p => p.id)))
		.orderBy(entry => entry.createdAt.desc())
		.select("metadata", "targetId")
		.all()
	const records = recordIdsFromSyncEvents(events)
	const cells = await phoneCells(config, key)

	const ownerByProject = new Map(projects.map(project => [project.id, project.userId]))
	const titleByProject = new Map(projects.map(project => [project.id, project.title]))

	const targets: Target[] = []
	const missing: Missing[] = []
	let complete = 0
	let gone = 0

	for (const [phaseKey, recordId] of records.entries()) {
		// The key is `${projectId}:${phase}`, and the phase half came from audit metadata, so it is checked before a row is filed under it.
		const separator = phaseKey.indexOf(":")
		if (separator === -1) continue
		const parsedPhase = phaseSchema.safeParse(phaseKey.slice(separator + 1))
		if (!parsedPhase.success) continue

		const projectId = phaseKey.slice(0, separator)
		const phase = parsedPhase.data
		const phone = cells.get(recordId)
		if (phone === undefined) {
			gone++
			continue
		}
		if (phone) {
			complete++
			continue
		}

		const title = titleByProject.get(projectId) ?? projectId
		const userId = ownerByProject.get(projectId)
		if (!userId) {
			missing.push({ phase, reason: "Project owner not found", recordId, title })
			continue
		}
		targets.push({ phase, recordId, title, userId })
	}

	// One HCA lookup per maker, however many of their rows are blank. A maker with a complete row elsewhere is not asked.
	const owners = [...new Set(targets.map(target => target.userId))]
	const phoneByUser = new Map<string, string>()
	const reasonByUser = new Map<string, string>()
	for (const userId of owners) {
		const lookup = await phoneFor(userId)
		if (lookup.phone) phoneByUser.set(userId, lookup.phone)
		else reasonByUser.set(userId, lookup.reason)
	}

	const updates: Update[] = []
	for (const target of targets) {
		const phone = phoneByUser.get(target.userId)
		if (phone) {
			updates.push({ ...target, phone })
			continue
		}
		missing.push({
			phase: target.phase,
			reason: reasonByUser.get(target.userId) ?? "No phone number found",
			recordId: target.recordId,
			title: target.title,
		})
	}

	console.log(
		`Projects: ${projects.length}; synced submission rows: ${records.size} (${gone} row(s) since deleted in Airtable, ${complete} already have a phone number)`,
	)
	console.log(
		`Makers with a blank row: ${owners.length}; rows to fill: ${updates.length}; blank rows with no phone number available: ${missing.length}`,
	)
	for (const update of updates.slice(0, 10))
		console.log(`  fill  ${update.phase}  ${update.title} (${update.recordId})`)
	if (updates.length > 10) console.log(`  …and ${updates.length - 10} more`)

	for (const row of missing.slice(0, 20))
		console.log(`  missing  ${row.phase}  ${row.title} (${row.recordId})  reason: ${row.reason}`)
	if (missing.length > 20) console.log(`  …and ${missing.length - 20} more`)

	if (!commit) {
		console.log("Dry run. Pass --commit to write the phone numbers to these rows.")
		return
	}

	let updated = 0
	let rowGone = 0
	let failed = 0
	for (const update of updates) {
		const written = await updateYswsRecord(update.recordId, { [key]: update.phone })
		if (written.ok) updated++
		else if (written.reason === "row_gone") rowGone++
		else {
			failed++
			console.error(`  ${update.phase}  ${update.title} (${update.recordId}) failed: ${written.reason}`)
		}
	}
	console.log(`updated: ${updated}, row gone: ${rowGone}, failed: ${failed}`)
}

try {
	await main()
} catch (err) {
	console.error(err)
	process.exitCode = 1
} finally {
	await db.close()
}

// `lib/auth` leaves a handle open (the OAuth client), so the work finishes and the process then never exits. The database is closed; end the script explicitly so a scheduled job step does not sit there until its timeout.
process.exit(process.exitCode ?? 0)
