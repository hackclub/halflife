import { importCover } from "@/lib/airtable/warmup-import"
import { parseCsvRecords } from "@/lib/csv"
import { Phase } from "@/lib/enums"
import { HttpError, messageOf } from "@/lib/errors"
import db from "@/lib/prisma8"
import { getProgramSettings } from "@/lib/program"
import { normalizeRepo } from "@/lib/repo"
import { sanitize, sanitizeOptional } from "@/lib/sanitize"
import { isRecord } from "@/lib/unknown"
import { fileWarmupProject, type ImportActor, importedSources, type WarmupRow } from "@/lib/warmup-writer"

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

export interface CsvImportSummary {
	alreadyImported: number
	failed: number
	imported: number
	outcomes: CsvImportOutcome[]
	read: number
}

/** One CSV row as the project it becomes. Every one is a finished build, handed in on Macondo. */
function warmupRow(row: MacondoRow): WarmupRow {
	const createdAt = row.createdAt ?? new Date()
	const links = [
		...(row.demoUrl ? [{ label: "Demo", url: row.demoUrl }] : []),
		...(row.macondoUrl ? [{ label: "Macondo", url: row.macondoUrl }] : []),
	]
	return {
		// These are projects already made elsewhere, so the limit on starting warm-ups here has never applied to them, and they do not use it up (see `cappedWarmupCount`).
		capped: false,
		createdAt,
		email: row.email,
		metadata: { devlogCount: row.journals.length, source: "macondo-csv", title: row.title },
		phase: Phase.BUILD,
		project: {
			artifactLinks: links.length > 0 ? links : undefined,
			description: sanitizeOptional(row.description),
			// The cell is free text from a sheet, so it is run through the same rule the repo field uses; an address that will not parse becomes null rather than a link nothing can open.
			githubRepo: normalizeRepo(row.repoUrl ?? "").url,
			requestedTier: row.tier ?? 1,
			title: sanitize(row.title),
			warmupPhase: Phase.BUILD,
		},
		// Journal content is Markdown, stored as typed and made safe where it is rendered.
		sessions: row.journals.map(journal => ({
			content: journal.content,
			createdAt: journal.createdAt ?? createdAt,
			hours: journal.hours,
			title: sanitizeOptional(journal.title) ?? "Devlog",
		})),
		source: { id: row.projectId, key: "macondoProjectId" },
		submittedAt: row.submittedAt ?? createdAt,
	}
}

export async function importMacondoProjects(actor: ImportActor, csv: string): Promise<CsvImportSummary> {
	const parsed = parseProjectsCsv(csv)
	if (parsed.problems.length > 0)
		throw new HttpError("VALIDATION_FAILED", "Nothing was imported. Fix these and try again.", {
			problems: parsed.problems,
		})

	const done = await importedSources(db, "macondoProjectId")
	const { programTimezone } = await getProgramSettings()

	const outcomes: CsvImportOutcome[] = []
	for (const row of parsed.rows) {
		const base = { email: row.email, projectId: row.projectId, reason: null, title: row.title }
		if (done.has(row.projectId)) {
			outcomes.push({ ...base, status: "already_imported" })
			continue
		}
		try {
			const filed = await fileWarmupProject(warmupRow(row), actor, programTimezone)
			if (filed.status === "refused") {
				outcomes.push({ ...base, reason: filed.reason, status: "failed" })
				continue
			}
			done.set(row.projectId, filed.themeProjectId)
			outcomes.push({ ...base, status: filed.status })
			if (filed.status === "imported" && row.thumbnailUrl)
				await importCover(filed.themeProjectId, filed.userId, row.thumbnailUrl)
		} catch (err) {
			outcomes.push({ ...base, reason: messageOf(err), status: "failed" })
		}
	}

	const count = (status: CsvImportOutcome["status"]) => outcomes.filter(o => o.status === status).length
	return {
		alreadyImported: count("already_imported"),
		failed: count("failed"),
		imported: count("imported"),
		outcomes,
		read: parsed.rows.length,
	}
}
