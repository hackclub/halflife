import "server-only"
import {
	type AirtableConfig,
	type AirtableRecord,
	getAirtableConfig,
	listAllAirtableRecords,
} from "@/lib/airtable/client"
import { type FieldDef, fieldKey, YSWS_PENDING_REVIEW, YSWS_SUBMISSION } from "@/lib/airtable/schema"
import { projectWeekLabel } from "@/lib/airtable/sync-labels"
import { updateYswsRecord } from "@/lib/airtable/ysws"
import { AuditAction, logAuditTx } from "@/lib/audit"
import { WARMUP_WEEK_ID } from "@/lib/config/program"
import { TIERS } from "@/lib/config/tiers"
import { Phase } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import { round2 } from "@/lib/money"
import { encryptPII, isPiiConfigured } from "@/lib/pii"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { normalizeRepo } from "@/lib/repo"
import { sanitize } from "@/lib/sanitize"
import { isRecord } from "@/lib/unknown"
import { recordConfirmedUpload } from "@/lib/uploads/confirmed"
import { buildObjectKey, isUploadConfigured, MAX_UPLOAD_BYTES, putObject } from "@/lib/uploads/r2"
import { fetchRemoteImage } from "@/lib/uploads/remote"
import { fileWarmupProject, type ImportActor, importedSources, type WarmupRow } from "@/lib/warmup-writer"

/**
 * Bring the warm-up weeks' projects into Half Life.
 *
 * Before the program opened, projects were handed in through a Fillout form that writes rows into the `YSWS Project Submission` table – the same table Half Life's own submissions land in. This reads those rows, files each one on the Warm Up track, creates the submitter's account if they have not signed up yet, and sends the project to Ari so it enters the same review queue as everything submitted through the site.
 *
 * Ownership and idempotency:
 *
 * - A row Half Life itself wrote (an AIRTABLE_SYNC_SUCCESS audit row carries its record id) is never imported; it is already a local submission.
 *
 * - A row that was imported is recorded in an ADMIN_IMPORT_AIRTABLE_PROJECT audit row keyed by its Airtable record id, so re-running the import only picks up rows that arrived since.
 *
 * - Warm-up projects are `Theme.WARMUP`, which is not one of the five season themes, so they do not occupy a maker's season slots. Unlike a season theme, `WARMUP` is not unique per maker: the form may have been filled in more than once, and every row is a different project. Each row therefore becomes its own project – the `(userId, theme)` unique index is partial and skips warm-up rows (see prisma/contract.prisma), so a second one does not collide with the first.
 *
 * Reads go through field NAMES: the Airtable REST API keys `fields` by column name unless `returnFieldsByFieldId` is requested, which nothing here does. The schema's `fld…` ids are for writes (`fieldKey`).
 */

export interface WarmupImportOutcome {
	email: string | null
	/** Why it was skipped or failed, in an operator's terms. */
	reason: string | null
	recordId: string
	status: "imported" | "already_imported" | "skipped" | "failed"
	themeProjectId: string | null
	userId: string | null
}

export interface WarmupImportSummary {
	alreadyImported: number
	failed: number
	fetched: number
	imported: number
	outcomes: WarmupImportOutcome[]
	skipped: number
	table: string
}

// ─── Reading rows ────────────────────────────────────────────────────────────

function rawField(record: AirtableRecord, field: FieldDef): unknown {
	return record.fields[field.name] ?? record.fields[field.id]
}

function readString(record: AirtableRecord, field: FieldDef): string | null {
	const value = rawField(record, field)
	if (typeof value === "string") return value.trim() || null
	if (typeof value === "number" && Number.isFinite(value)) return String(value)
	return null
}

function readNumber(record: AirtableRecord, field: FieldDef): number | null {
	const value = rawField(record, field)
	if (typeof value === "number" && Number.isFinite(value)) return value
	if (typeof value === "string") {
		const parsed = Number(value.replaceAll(/[$,\s]/g, ""))
		return Number.isFinite(parsed) ? parsed : null
	}
	return null
}

function readAttachmentUrl(record: AirtableRecord, field: FieldDef): string | null {
	const value = rawField(record, field)
	if (!Array.isArray(value)) return null
	for (const entry of value as unknown[])
		if (entry && typeof entry === "object" && "url" in entry && typeof entry.url === "string" && entry.url)
			return entry.url

	return null
}

/** The moment the row was created, or now when Airtable did not say. */
function recordDate(record: AirtableRecord): Date {
	const parsed = record.createdTime ? Date.parse(record.createdTime) : Number.NaN
	return Number.isFinite(parsed) ? new Date(parsed) : new Date()
}

function normalizedEmail(raw: string | null): string | null {
	const email = raw?.trim().toLowerCase() ?? ""
	return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null
}

/** Slack ids and Hackatime ids both arrive as opaque short tokens. */
function cleanExternalId(raw: string | null): string | null {
	const id = raw?.trim() ?? ""
	return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null
}

function phaseForStage(stage: string | null): Phase {
	return stage?.trim().toLowerCase().startsWith("design") ? Phase.DESIGN : Phase.BUILD
}

/**
 * The smallest funding tier that covers what the form asked for, capped at 3.
 *
 * The form's number is a dollar ask, not a tier, and the tier is a reviewer's decision anyway: this only sets `requestedTier`, so the project card has the tier the maker asked for and a design approval has something to start from.
 */
function tierForRequestedFunding(usd: number | null): number {
	if (usd === null || usd <= 0) return TIERS[0].id
	for (const tier of TIERS) if (usd <= tier.grantUsd) return tier.id
	return TIERS.at(-1)?.id ?? 3
}

interface ParsedWarmupRow {
	address: {
		line1: string | null
		line2: string | null
		city: string | null
		state: string | null
		zip: string | null
		country: string | null
		birthday: string | null
	}
	createdAt: Date
	description: string | null
	email: string
	hackatimeId: string | null
	hours: number | null
	journalUrl: string | null
	lapseLinks: string | null
	name: string | null
	phase: Phase
	playableUrl: string | null
	repoUrl: string | null
	requestedFunding: number | null
	screenshotUrl: string | null
	slackId: string | null
	title: string
}

function parseRow(record: AirtableRecord): { ok: true; row: ParsedWarmupRow } | { ok: false; reason: string } {
	const f = YSWS_SUBMISSION.fields
	const email = normalizedEmail(readString(record, f.email))
	if (!email) return { ok: false, reason: "the row has no usable email address" }
	const title = readString(record, f.projectName)
	if (!title) return { ok: false, reason: "the row has no project name" }

	const first = readString(record, f.firstName)
	const last = readString(record, f.lastName)
	const name = [first, last].filter(Boolean).join(" ").trim() || null
	const hours = readNumber(record, f.hoursSelfReported)

	return {
		ok: true,
		row: {
			address: {
				birthday: readString(record, f.birthday),
				city: readString(record, f.city),
				country: readString(record, f.country),
				line1: readString(record, f.addressLine1),
				line2: readString(record, f.addressLine2),
				state: readString(record, f.state),
				zip: readString(record, f.zip),
			},
			createdAt: recordDate(record),
			description: readString(record, f.description),
			email,
			hackatimeId: cleanExternalId(readString(record, f.hackatimeId)),
			hours: hours !== null && hours > 0 ? round2(hours) : null,
			journalUrl: readString(record, f.journalUrl),
			lapseLinks: readString(record, f.lapseLinks),
			name,
			phase: phaseForStage(readString(record, f.stage)),
			playableUrl: readString(record, f.playableUrl),
			// A warm-up form's "Code URL" is the repo; the playable link is a fallback so a project without one still has something a reviewer and the repo checks can open.
			repoUrl: readString(record, f.codeUrl) ?? readString(record, f.playableUrl),
			requestedFunding: readNumber(record, f.requestedFunding),
			screenshotUrl: readAttachmentUrl(record, f.screenshot),
			slackId: cleanExternalId(readString(record, f.slackId)),
			title,
		},
	}
}

function listWarmupRecords(config: AirtableConfig): Promise<AirtableRecord[]> {
	return listAllAirtableRecords(config, YSWS_SUBMISSION.tableId, { operation: "listWarmupProjects" })
}

// ─── Idempotency ─────────────────────────────────────────────────────────────

/** Rows Half Life's own submit flow wrote, which are already local submissions. */
async function halfLifeWrittenRecordIds(): Promise<Set<string>> {
	const rows = await db.orm.public.AuditLog.where({ action: AuditAction.AIRTABLE_SYNC_SUCCESS })
		.select("metadata")
		.all()
	const out = new Set<string>()
	for (const row of rows) {
		const meta = isRecord(row.metadata) ? row.metadata : null
		if (typeof meta?.recordId === "string") out.add(meta.recordId)
	}
	return out
}

// ─── Cover re-hosting ────────────────────────────────────────────────────────

/**
 * Airtable attachment URLs are signed and expire in about two hours, so a cover has to be copied into R2 to outlive the import. Best-effort: a missing cover is cosmetic and must not fail the project.
 *
 * The URL is whatever the imported row held, so it is fetched through the guarded remote-image path (SSRF blocklist, redirect cap, DNS pinning) and its bytes sniffed, rather than a bare fetch that trusts the remote Content-Type.
 */
async function rehostScreenshot(userId: string, url: string): Promise<string | null> {
	if (!isUploadConfigured()) return null
	try {
		const { bytes, ext, contentType } = await fetchRemoteImage(url, MAX_UPLOAD_BYTES)
		if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) return null
		const key = buildObjectKey(userId, "covers", ext)
		await putObject(key, bytes, contentType)
		// Without this record the hourly sweep deletes the cover as an unconfirmed upload.
		await recordConfirmedUpload({ byteSize: bytes.byteLength, contentType, folder: "covers", objectKey: key, userId })
		return key
	} catch (err) {
		console.warn("[airtable] could not re-host a warm-up screenshot:", err)
		return null
	}
}

/** Give an imported project its cover. Runs after the project is committed, so nothing here may fail the row. */
export async function importCover(themeProjectId: string, userId: string, url: string): Promise<void> {
	const key = await rehostScreenshot(userId, url)
	if (!key) return
	try {
		await db.orm.public.ThemeProject.where({ id: themeProjectId }).updateFirst({ coverImageKey: key })
	} catch (err) {
		console.error(`[airtable] could not set the cover of imported project ${themeProjectId}:`, err)
	}
}

// ─── The import itself ───────────────────────────────────────────────────────

function encryptedPiiFields(row: ParsedWarmupRow): {
	encryptedAddressStreet?: string
	encryptedAddressLine2?: string
	encryptedAddressCity?: string
	encryptedAddressState?: string
	encryptedAddressZip?: string
	encryptedAddressCountry?: string
	encryptedBirthday?: string
} {
	if (!isPiiConfigured()) return {}
	const { address } = row
	const out: {
		encryptedAddressStreet?: string
		encryptedAddressLine2?: string
		encryptedAddressCity?: string
		encryptedAddressState?: string
		encryptedAddressZip?: string
		encryptedAddressCountry?: string
		encryptedBirthday?: string
	} = {}
	if (address.line1) out.encryptedAddressStreet = encryptPII(address.line1)
	if (address.line2) out.encryptedAddressLine2 = encryptPII(address.line2)
	if (address.city) out.encryptedAddressCity = encryptPII(address.city)
	if (address.state) out.encryptedAddressState = encryptPII(address.state)
	if (address.zip) out.encryptedAddressZip = encryptPII(address.zip)
	if (address.country) out.encryptedAddressCountry = encryptPII(address.country)
	if (address.birthday) out.encryptedBirthday = encryptPII(address.birthday)
	return out
}

/** One form row as the project it becomes. */
function warmupRow(record: AirtableRecord, row: ParsedWarmupRow, actor: ImportActor): WarmupRow {
	const { createdAt, phase } = row
	const journalParts = [
		row.description,
		row.journalUrl ? `Journal: ${row.journalUrl}` : null,
		row.playableUrl ? `Playable: ${row.playableUrl}` : null,
		row.lapseLinks ? `Timelapse: ${row.lapseLinks}` : null,
	].filter((part): part is string => Boolean(part))
	return {
		capped: true,
		createdAt,
		email: row.email,
		// The row already exists in the table – it is where this import came from – so record its record id the same way a successful write does. That is what keeps the retry job from posting a second copy, lets a resubmission update this row instead of creating one, and lets an unsubmit remove it (see lib/airtable/sync). Nothing was written to Airtable here; `imported` says where the id came from.
		logAlso: (tx, themeProjectId) =>
			logAuditTx(tx, {
				action: AuditAction.AIRTABLE_SYNC_SUCCESS,
				actorEmail: actor.email,
				actorId: actor.id,
				metadata: { imported: true, phase, recordId: record.id, sourceTable: YSWS_SUBMISSION.tableId },
				targetId: themeProjectId,
				targetType: "ThemeProject",
			}),
		metadata: { phase, sourceTable: YSWS_SUBMISSION.tableId },
		// No slackId or hackatimeUserId: the form is filled in by whoever holds it, so a submitter could attach somebody else's tracked account to an address they chose. Those links are made from a signed-in HCA account, where the identity is proved.
		newUser: { name: sanitize(row.name ?? ""), ...encryptedPiiFields(row) },
		phase,
		project: {
			description: sanitize(row.description ?? ""),
			// The form's "Code URL" is free text, and the playable-url fallback is not a repo at all, so the value is run through the repo field's own rule: a bare `github.com/me/thing` gains its scheme, and anything that will not parse becomes null rather than a link nothing can open.
			githubRepo: normalizeRepo(row.repoUrl ?? "").url,
			requestedTier: tierForRequestedFunding(row.requestedFunding),
			title: sanitize(row.title),
		},
		// Journal content is Markdown, stored as typed – the same as the journal route – and made safe where it is rendered.
		sessions:
			journalParts.length > 0 || row.hours !== null
				? [
						{
							content: journalParts.length > 0 ? journalParts.join("\n\n") : null,
							createdAt,
							hours: row.hours ?? 0,
							title: sanitize(`${row.title} (warm-up submission)`),
						},
					]
				: [],
		source: { id: record.id, key: "airtableRecordId" },
		submittedAt: createdAt,
	}
}

/**
 * Mark an imported row as in review on Airtable: its Loops status, and the week it is for.
 *
 * The import puts the project in front of reviewers, but it never wrote these cells. The status is only written at hand-in and on a decision, and the week is only written at hand-in too, so an imported row kept both blank until Ari decided. That is what the pre-season Fillout rows looked like.
 *
 * One request for both, so a row cannot get one without the other. Best-effort: the import has already committed by the time this runs, so a refused write is logged rather than failing the row.
 */
async function markInReview(recordId: string): Promise<void> {
	const { projectWeek, reviewStatus } = YSWS_SUBMISSION.fields
	const written = await updateYswsRecord(recordId, {
		[fieldKey(reviewStatus)]: YSWS_PENDING_REVIEW,
		[fieldKey(projectWeek)]: projectWeekLabel(WARMUP_WEEK_ID),
	})
	if (!written.ok) console.error(`[airtable] warm-up import could not mark ${recordId} as in review: ${written.reason}`)
}

/**
 * Import every warm-up row that has not been imported yet.
 *
 * Sequential on purpose: each row can download a screenshot, and the Airtable client already rate-limits at the base's 5 req/s. `getProgramSettings` runs up front because the singleton row may need creating, which a transaction must not do while it holds a lock.
 */
export async function importWarmupProjects(actor: ImportActor): Promise<WarmupImportSummary> {
	const config = getAirtableConfig()
	if (!config) throw new HttpError("NOT_CONFIGURED", "Airtable is not configured on this deployment")

	const [records, imported, written, settings] = await Promise.all([
		listWarmupRecords(config),
		importedSources(db, "airtableRecordId"),
		halfLifeWrittenRecordIds(),
		getProgramSettings(),
	])

	const outcomes: WarmupImportOutcome[] = []
	for (const record of records) {
		const base: WarmupImportOutcome = {
			email: null,
			reason: null,
			recordId: record.id,
			status: "failed",
			themeProjectId: null,
			userId: null,
		}

		if (imported.has(record.id)) {
			outcomes.push({ ...base, status: "already_imported", themeProjectId: imported.get(record.id) ?? null })
			continue
		}
		if (written.has(record.id)) {
			outcomes.push({ ...base, reason: "Half Life already writes this Airtable row", status: "skipped" })
			continue
		}

		const parsed = parseRow(record)
		if (!parsed.ok) {
			outcomes.push({ ...base, reason: parsed.reason, status: "skipped" })
			continue
		}

		try {
			const filed = await fileWarmupProject(warmupRow(record, parsed.row, actor), actor, settings.programTimezone)
			const { email } = parsed.row
			if (filed.status === "refused") {
				outcomes.push({ ...base, email, reason: filed.reason, status: "skipped" })
				continue
			}
			if (filed.status === "already_imported") {
				const reason = "another import run filed this row first"
				outcomes.push({ ...base, email, reason, status: "skipped", themeProjectId: filed.themeProjectId })
				continue
			}

			await markInReview(record.id)
			if (parsed.row.screenshotUrl) await importCover(filed.themeProjectId, filed.userId, parsed.row.screenshotUrl)
			outcomes.push({
				...base,
				email,
				reason: filed.createdUser ? "created the maker's account" : null,
				status: "imported",
				themeProjectId: filed.themeProjectId,
				userId: filed.userId,
			})
		} catch (err) {
			console.error(`[airtable] warm-up import failed for ${record.id}:`, err)
			outcomes.push({
				...base,
				email: parsed.row.email,
				reason: messageOf(err),
			})
		}
	}

	const count = (status: WarmupImportOutcome["status"]) => outcomes.filter(o => o.status === status).length
	return {
		alreadyImported: count("already_imported"),
		failed: count("failed"),
		fetched: records.length,
		imported: count("imported"),
		outcomes,
		skipped: count("skipped"),
		table: YSWS_SUBMISSION.tableId,
	}
}
