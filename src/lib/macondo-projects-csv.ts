import { rehostScreenshot } from "@/lib/airtable/warmup-import"
import { AuditAction, logAuditTx } from "@/lib/audit"
import { parseCsvRecords } from "@/lib/csv"
import { HoursSource, Phase, PhaseStatus, Theme } from "@/lib/enums"
import { HttpError } from "@/lib/errors"
import db from "@/lib/prisma8"
import { effectiveDateFor, getProgramSettings } from "@/lib/program"
import { normalizeRepo } from "@/lib/repo"
import { escapeLikePattern } from "@/lib/text"
import { formatDbTimestamp } from "@/lib/time"
import { isRecord } from "@/lib/unknown"

/**
 * Projects submitted through Macondo (macondo.hackclub.com), taken out as a CSV and brought in as warm-up projects.
 *
 * Matches a7ipcp1.csv's columns exactly, but is tolerant of new/renamed columns: an unknown column is ignored, a required one missing fails the whole file, and every row needs an email and a title. Each row becomes one ThemeProject with Theme.WARMUP, and each entry in its `journals` column becomes a WorkSession carrying its hours – the same shape the Airtable warm-up import produces, so nothing downstream has to special-case them.
 */

const MAX_ROWS = 500

// Only ever read through `typeof` below, to derive the `Column` union that keeps HEADER_ALIASES honest - every alias has to name a real column. That is a type-position use, which this rule cannot see (the config is not type-aware), hence the disable.
const COLUMNS = [
	"project_id",
	"project_title",
	"project_description",
	"journals",
	"journal_count",
	"journal_hours_total",
	"demo_url",
	"repository_url",
	"thumbnail_url",
	"author_email",
	"collaborator_emails",
	"collaborator_hackatime_projects",
	"tier",
	"author_hackatime_projects",
	"created_at",
	"submitted_at",
	"transferred_at",
	"macondo_url",
] as const
type Column = (typeof COLUMNS)[number]

/** Spreadsheet headings people actually type, folded onto the columns. */
const HEADER_ALIASES: { [_: string]: Column } = {
	author: "author_email",
	authoremail: "author_email",
	authorhackatimeprojects: "author_hackatime_projects",
	authorsemail: "author_email",
	collaboratoremails: "collaborator_emails",
	collaboratorhackatimeprojects: "collaborator_hackatime_projects",
	collaborators: "collaborator_emails",
	count: "journal_count",
	created: "created_at",
	createdat: "created_at",
	demo: "demo_url",
	demourl: "demo_url",
	description: "project_description",
	email: "author_email",
	hours: "journal_hours_total",
	id: "project_id",
	journalcount: "journal_count",
	journalhourstotal: "journal_hours_total",
	journals: "journals",
	macondo: "macondo_url",
	macondourl: "macondo_url",
	name: "project_title",
	projectdescription: "project_description",
	projectid: "project_id",
	projecttitle: "project_title",
	repo: "repository_url",
	repositoryurl: "repository_url",
	repourl: "repository_url",
	submitted: "submitted_at",
	submittedat: "submitted_at",
	thumbnail: "thumbnail_url",
	thumbnailurl: "thumbnail_url",
	tier: "tier",
	title: "project_title",
	transferredat: "transferred_at",
}

export interface MacondoJournal {
	content: string | null
	createdAt: Date | null
	hours: number
	title: string | null
}

export interface MacondoRow {
	createdAt: Date | null
	demoUrl: string | null
	description: string | null
	email: string
	hoursTotal: number | null
	journals: MacondoJournal[]
	macondoUrl: string | null
	projectId: string
	repoUrl: string | null
	submittedAt: Date | null
	thumbnailUrl: string | null
	tier: number | null
	title: string
}

export interface CsvProblem {
	line: number
	message: string
}

/**
 * The Macondo CSV is JSON-in-a-cell for the journals column, which may be malformed or missing entirely – it degrades to an empty journal list rather than refusing the row, because the project's title, email and repo are still worth having.
 */
function parseJournals(raw: string): MacondoJournal[] {
	const trimmed = raw.trim()
	if (!trimmed) return []
	let data: unknown
	try {
		data = JSON.parse(trimmed)
	} catch {
		return []
	}
	if (!Array.isArray(data)) return []
	const out: MacondoJournal[] = []
	for (const entry of data) {
		if (!isRecord(entry)) continue
		const e = entry
		const hours = Number(e.hours)
		out.push({
			content: typeof e.content === "string" ? e.content : null,
			createdAt:
				typeof e.created_at === "string" && !Number.isNaN(Date.parse(e.created_at)) ? new Date(e.created_at) : null,
			hours: Number.isFinite(hours) && hours > 0 ? hours : 0,
			title: typeof e.title === "string" ? e.title : null,
		})
	}
	return out
}

function date(raw: string): Date | null {
	const v = raw.trim()
	if (!v) return null
	const t = Date.parse(v)
	return Number.isFinite(t) ? new Date(t) : null
}

export function parseProjectsCsv(text: string): { rows: MacondoRow[]; problems: CsvProblem[] } {
	const lines = parseCsvRecords(text)
	const head = lines.shift()
	if (!head) return { problems: [{ line: 0, message: "The file is empty." }], rows: [] }

	const columns = head.fields.map(
		h =>
			HEADER_ALIASES[
				h
					.trim()
					.toLowerCase()
					.replaceAll(/[^a-z]/g, "")
			],
	)
	const problems: CsvProblem[] = []
	const missing: Column[] = []
	for (const required of ["project_id", "project_title", "author_email"] as Column[])
		if (!columns.includes(required)) missing.push(required)
	if (missing.length > 0)
		problems.push({ line: 1, message: `Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}.` })
	if (problems.length > 0) return { problems, rows: [] }

	if (lines.length === 0)
		return { problems: [{ line: 0, message: "The file has a header but no projects." }], rows: [] }
	if (lines.length > MAX_ROWS)
		return {
			problems: [{ line: 0, message: `At most ${MAX_ROWS} projects per import; this file has ${lines.length}.` }],
			rows: [],
		}

	const rows: MacondoRow[] = []
	for (const row of lines) {
		const cell = (c: Column) => {
			const i = columns.indexOf(c)
			return i === -1 ? "" : (row.fields[i] ?? "").trim()
		}
		const say = (message: string) => problems.push({ line: row.line, message })

		const email = cell("author_email").toLowerCase()
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
			say("author_email is missing or not an email address")
			continue
		}
		const title = cell("project_title")
		if (!title) {
			say("project_title is required")
			continue
		}
		const projectId = cell("project_id")
		if (!projectId) {
			say("project_id is required")
			continue
		}

		const rawTier = cell("tier")
		// Macondo writes the tier as "Tier 2" about as often as "2", and sometimes past 3: read the number out
		// wherever it sits, round it to the integer the column holds, and clamp rather than fail the row.
		const tierNumber = /\d+(?:\.\d+)?/.exec(rawTier)?.[0]
		const parsedTier = tierNumber === undefined ? null : Number(tierNumber)
		const tier =
			parsedTier === null || !Number.isFinite(parsedTier) ? null : Math.min(3, Math.max(1, Math.round(parsedTier)))

		const hoursTotalRaw = cell("journal_hours_total")
		const hoursTotal = hoursTotalRaw ? Number(hoursTotalRaw) : null
		rows.push({
			createdAt: date(cell("created_at")),
			demoUrl: cell("demo_url") || null,
			description: cell("project_description") || null,
			email,
			hoursTotal: hoursTotal !== null && Number.isFinite(hoursTotal) ? hoursTotal : null,
			journals: parseJournals(cell("journals")),
			macondoUrl: cell("macondo_url") || null,
			projectId,
			repoUrl: cell("repository_url") || null,
			submittedAt: date(cell("submitted_at")),
			thumbnailUrl: cell("thumbnail_url") || null,
			tier,
			title,
		})
	}

	return problems.length > 0 ? { problems, rows: [] } : { problems, rows }
}

export interface CsvImportOutcome {
	email: string
	projectId: string
	reason: string | null
	status: "imported" | "already_imported" | "failed"
	title: string
}

/**
 * Which projects a previous run already filed. Keyed on the CSV's project_id rather than a local id, so re-running a file neither duplicates nor touches a project.
 */
async function importedProjectIds(): Promise<Set<string>> {
	const rows = await db.orm.public.AuditLog.where({ action: AuditAction.ADMIN_IMPORT_AIRTABLE_PROJECT })
		.select("metadata")
		.all()
	const out = new Set<string>()
	for (const row of rows) {
		const meta = isRecord(row.metadata) ? row.metadata : null
		if (typeof meta?.macondoProjectId === "string") out.add(meta.macondoProjectId)
	}
	return out
}

export interface CsvImportSummary {
	alreadyImported: number
	failed: number
	imported: number
	outcomes: CsvImportOutcome[]
	read: number
}

interface ImportActor {
	email: string | null
	id: string
}

export async function importMacondoProjects(actor: ImportActor, csv: string): Promise<CsvImportSummary> {
	const parsed = parseProjectsCsv(csv)
	if (parsed.problems.length > 0)
		throw new HttpError("VALIDATION_FAILED", "Nothing was imported. Fix these and try again.", {
			problems: parsed.problems,
		})

	const done = await importedProjectIds()
	const settings = await getProgramSettings()

	let imported = 0
	let alreadyImported = 0
	let failed = 0
	const outcomes: CsvImportOutcome[] = []

	for (const row of parsed.rows) {
		if (done.has(row.projectId)) {
			alreadyImported += 1
			outcomes.push({
				email: row.email,
				projectId: row.projectId,
				reason: null,
				status: "already_imported",
				title: row.title,
			})
			continue
		}

		try {
			const createdAt = row.createdAt ?? new Date()

			const user =
				(await db.orm.public.User.where(candidate => candidate.email.ilike(escapeLikePattern(row.email)))
					.select("id")
					.first())
				?? (await db.orm.public.User.create({
					email: row.email,
					emailVerified: false,
					joinedProgramAt: formatDbTimestamp(createdAt),
				}))

			const createdAtText = formatDbTimestamp(createdAt)
			const project = await db.orm.public.ThemeProject.create({
				artifactLinks:
					row.demoUrl || row.macondoUrl
						? [
								...(row.demoUrl ? [{ label: "Demo", url: row.demoUrl }] : []),
								...(row.macondoUrl ? [{ label: "Macondo", url: row.macondoUrl }] : []),
							]
						: undefined,
				buildStatus: PhaseStatus.in_review,
				createdAt: createdAtText,
				description: row.description,
				// The cell is free text from a sheet, so it is run through the same rule the repo field uses; an address that will not parse becomes null rather than a link nothing can open.
				githubRepo: normalizeRepo(row.repoUrl ?? "").url,
				namedAt: createdAtText,
				requestedTier: row.tier ?? 1,
				theme: Theme.WARMUP,
				title: row.title,
				userId: user.id,
				warmupPhase: Phase.BUILD,
			})

			for (const journal of row.journals) {
				const journalAt = journal.createdAt ?? createdAt
				await db.orm.public.WorkSession.create({
					content: journal.content,
					createdAt: formatDbTimestamp(journalAt),
					effectiveDate: effectiveDateFor(journalAt, settings.programTimezone),
					hoursClaimed: journal.hours,
					hoursSource: HoursSource.MANUAL,
					phase: Phase.BUILD,
					themeProjectId: project.id,
					title: journal.title ?? "Devlog",
					weekNumber: 0,
				})
			}

			await db.orm.public.PhaseSubmission.create({
				createdAt: formatDbTimestamp(row.submittedAt ?? createdAt),
				onTime: false,
				phase: Phase.BUILD,
				scheduledWeek: 0,
				submittedInWeek: 0,
				themeProjectId: project.id,
			})

			let coverImported = false
			if (row.thumbnailUrl) {
				const key = await rehostScreenshot(user.id, row.thumbnailUrl)
				if (key) {
					await db.orm.public.ThemeProject.where({ id: project.id }).update({ coverImageKey: key })
					coverImported = true
				}
			}

			await db.transaction(async tx => {
				await logAuditTx(tx, {
					action: AuditAction.ADMIN_IMPORT_AIRTABLE_PROJECT,
					actorEmail: actor.email,
					actorId: actor.id,
					metadata: {
						coverImported,
						devlogCount: row.journals.length,
						email: row.email,
						macondoProjectId: row.projectId,
						source: "macondo-csv",
						title: row.title,
					},
					targetId: project.id,
					targetType: "ThemeProject",
				})
			})

			imported += 1
			done.add(row.projectId)
			outcomes.push({ email: row.email, projectId: row.projectId, reason: null, status: "imported", title: row.title })
		} catch (err) {
			failed += 1
			outcomes.push({
				email: row.email,
				projectId: row.projectId,
				reason: err instanceof Error ? err.message : String(err),
				status: "failed",
				title: row.title,
			})
		}
	}

	return { alreadyImported, failed, imported, outcomes, read: parsed.rows.length }
}
