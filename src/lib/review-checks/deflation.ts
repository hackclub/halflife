import "server-only"
import { or } from "@prisma/orm-postgres/orm-client"
import { z } from "zod"
import { projectDisplayTitle } from "@/lib/config/program"
import { Phase, ReviewResult } from "@/lib/enums"
import { experienceCheck } from "@/lib/experience-check"
import db from "@/lib/prisma8"
import { type Approval, type ApprovalEntry, lengthOf, plainBody, recordingsOf } from "@/lib/review-checks/approval"
import { askClaude, type ContentBlock, textBlock } from "@/lib/review-checks/claude"
import { DEFLATION_SCHEMA, DEFLATION_SYSTEM } from "@/lib/review-checks/deflation-prompt"
import { DesignRepo, type RepoCommit } from "@/lib/review-checks/design-repo"
import { uploadedImage } from "@/lib/review-checks/images"
import { watchLines } from "@/lib/review-checks/recording-lines"
import type { DeflationResult, FeaturesResult, WatchResult } from "@/lib/review-checks/results"
import { containsPattern, preview } from "@/lib/text"
import { contentHashFromName } from "@/lib/uploads/referenced"

/**
 * Fabricate's `DeflationCheckService`: drafts a deflation of an approved design's journal for the T2 page – approved minutes and a note per entry, judged the way reviewers do from the entries and their pictures, the repo's commits, reused pictures, the maker's experience and every Lapse recording, each watched in full first. Research and art are each capped at 30% of the project's time here, from Claude's per-entry estimates. It never changes anything on its own: an admin swaps it in (see `applyAiDeflation`).
 */

const CAP = 0.3
const IMAGES_PER_ENTRY = 6
const IMAGE_LIMIT = 120
const BODY_CHARS = 3500
const DESCRIPTION_CHARS = 1200
const COMMITS_PER_ENTRY = 10
/** A picture in more projects than this is a logo or a template, not copied work. */
const COMMON_PICTURE = 3
const DESIGN_FILE =
	/\.(kicad_(pcb|sch|pro|sym|mod)|step|stp|f3d|f3z|fcstd|sldprt|sldasm|scad|brd|sch|epro|ino|c|cpp|h|py|rs|keymap|json|toml|ya?ml)$/i

const LEVELS: { [_: string]: string } = Object.freeze({
	beginner: "beginner (one or two small earlier hardware projects)",
	experienced: "experienced (several earlier PCB or CAD projects)",
	intermediate: "intermediate (earlier projects with their own PCB or CAD files)",
	none: "no earlier hardware work found on their GitHub",
})

const AnswerSchema = z.object({
	entries: z.array(
		z.object({
			approved_minutes: z.number(),
			art_minutes: z.number(),
			id: z.string(),
			note: z.string(),
			research_minutes: z.number(),
		}),
	),
	flags: z.array(
		z.object({ entry_id: z.string(), kind: z.enum(["under_reported", "undocumented_work"]), note: z.string() }),
	),
	summary: z.string(),
})
type Answer = z.infer<typeof AnswerSchema>

const clamp = (value: number, low: number, high: number): number => Math.min(Math.max(value, low), high)
const hashOf = (key: string): string | null => contentHashFromName(key.split("/").at(-1) ?? "")

/** The maker's experience, from the check the review screen already shows, which reads their GitHub again when it has changed. */
async function experienceOf({ makerId, projectId }: Approval): Promise<string> {
	const found = await experienceCheck(makerId, projectId)
	const level = found.kind === "done" && found.check.level ? LEVELS[found.check.level] : undefined
	if (!level || found.kind !== "done") return "unknown (no GitHub history check)"
	return found.check.levelEvidence ? `${level}: ${found.check.levelEvidence}` : level
}

async function earlierDesigns({ makerId, projectId, submittedAt }: Approval): Promise<number> {
	const approved = await db.orm.public.PhaseSubmission.where({
		phase: Phase.DESIGN,
		resolvedResult: ReviewResult.APPROVED,
	})
		.where(submission => submission.createdAt.lt(submittedAt))
		.where(submission => submission.themeProject.some(project => project.userId.eq(makerId)))
		.select("themeProjectId")
		.all()
	return new Set(approved.map(row => row.themeProjectId).filter(id => id !== projectId)).size
}

async function otherProjects({ makerId, projectId }: Approval): Promise<string> {
	const projects = await db.orm.public.ThemeProject.where({ deletedAt: null, userId: makerId })
		.select("id", "theme", "title")
		.include("workSessions", sessions => sessions.where({ deletedAt: null }).select("createdAt", "effectiveDate"))
		.all()
	const lines = projects
		.filter(project => project.id !== projectId)
		.map(project => {
			const dates = project.workSessions.map(row => row.effectiveDate ?? row.createdAt.slice(0, 10)).toSorted()
			const span = dates.length > 0 ? `entries ${dates[0]} to ${dates.at(-1)}, ${dates.length}` : "no entries"
			return `${projectDisplayTitle(project)} (${span})`
		})
	return lines.join("; ") || "none"
}

async function hackatimeText({ projectId }: Approval): Promise<string> {
	const links = await db.orm.public.HackatimeLink.where({ phase: Phase.DESIGN, themeProjectId: projectId })
		.select("cachedSeconds", "hackatimeProject")
		.all()
	return links.map(link => `${link.hackatimeProject} (${lengthOf(link.cachedSeconds ?? 0)})`).join(", ") || "none"
}

/** Lines for each entry whose picture is an exact copy of an earlier entry's, or also in another project's journal. */
async function reusedPictures({ entries, makerId, projectId }: Approval): Promise<Map<string, string[]>> {
	const lines = new Map<string, string[]>()
	const add = (entry: ApprovalEntry, line: string): void => {
		const known = lines.get(entry.id) ?? []
		if (!known.includes(line)) lines.set(entry.id, [...known, line])
	}
	const first = new Map<string, ApprovalEntry>()
	for (const entry of entries)
		for (const key of entry.imageKeys) {
			const hash = hashOf(key)
			if (!hash) continue
			const earlier = first.get(hash)
			if (!earlier) first.set(hash, entry)
			else if (earlier.id !== entry.id)
				add(
					entry,
					`Image check: an image here is an exact copy of one in the earlier entry of ${earlier.date}${earlier.title ? `, "${preview(earlier.title, 60)}"` : ""}`,
				)
		}
	if (first.size === 0) return lines

	const others = await db.orm.public.WorkSession.where({ deletedAt: null })
		.where(session => session.themeProjectId.neq(projectId))
		.where(session => or(...[...first.keys()].map(hash => session.content.ilike(containsPattern(hash)))))
		.select("content", "themeProjectId")
		.include("themeProject", project => project.select("theme", "title", "userId"))
		.all()
	for (const [hash, entry] of first) {
		const found = others.filter(session => session.content?.toLowerCase().includes(hash))
		const projects = new Map(found.map(session => [session.themeProjectId, session.themeProject]))
		if (projects.size > COMMON_PICTURE) continue
		for (const project of projects.values())
			if (project)
				add(
					entry,
					`Image check: an image here also appears in ${project.userId === makerId ? "another of this maker's projects" : "another maker's project"}, "${projectDisplayTitle(project)}"`,
				)
	}
	return lines
}

function commitLines(commits: readonly RepoCommit[], entry: ApprovalEntry, previous: ApprovalEntry | null): string[] {
	const sameDay = previous?.date === entry.date
	const window = commits.filter(
		commit =>
			commit.date <= entry.date && (!previous || (sameDay ? commit.date === entry.date : commit.date > previous.date)),
	)
	const span = previous
		? sameDay
			? `on ${entry.date}`
			: `after ${previous.date} to ${entry.date}`
		: `up to ${entry.date}`
	if (window.length === 0) return [`Commits ${span}: none`]
	return [
		`Commits ${span}: ${window.length}`,
		...window.slice(0, COMMITS_PER_ENTRY).map(commit => {
			const design = commit.files.filter(file => DESIGN_FILE.test(file))
			const files = design.length > 0 ? design : commit.files
			const listed = files.length > 0 ? ` incl. ${files.slice(0, 5).join(", ")}${files.length > 5 ? " …" : ""}` : ""
			return `  ${commit.at} "${commit.message}": ${commit.files.length} file(s)${listed}`
		}),
		...(window.length > COMMITS_PER_ENTRY ? [`  … ${window.length - COMMITS_PER_ENTRY} more`] : []),
	]
}

/** What each of an entry's recordings shows. `seen` holds the recordings of earlier entries, by the entry that linked them first. */
function recordingLines(
	entry: ApprovalEntry,
	watched: ReadonlyMap<string, WatchResult>,
	seen: Map<string, ApprovalEntry>,
): string[] {
	const lines: string[] = []
	let recorded = 0
	for (const [n, { id, seconds }] of entry.recordings.entries()) {
		const label = `Recording ${n + 1}`
		const earlier = seen.get(id)
		if (earlier) {
			lines.push(`Timelapse reuse: ${label} was already linked in the entry of ${earlier.date} (id ${earlier.id})`)
			continue
		}
		seen.set(id, entry)
		const watch = watched.get(id)
		const length = watch?.duration ?? seconds
		if (length <= 0) {
			lines.push(`${label}: no recorded time available`)
			continue
		}
		recorded += length
		lines.push(...(watch ? watchLines(label, watch) : [`${label}: ${lengthOf(length)} recorded, not watched`]))
	}
	if (recorded > 0) lines.unshift(`Timelapse: ${entry.recordings.length} recording(s), ${lengthOf(recorded)} recorded`)
	return lines
}

/** The features draft as background, so the hours are weighed against what was designed. */
function featuresText(features: FeaturesResult | null): string | null {
	if (!features?.line) return null
	const items = features.items.map(item => `- ${item.feature} (${item.basis}: ${item.evidence})`).join("\n")
	return `What another check found in the finished design:\n${features.line}\n${items}`.slice(0, 4000)
}

async function questionFor(
	approval: Approval,
	{
		commits,
		features,
		watched,
	}: {
		commits: readonly RepoCommit[] | null
		features: FeaturesResult | null
		watched: ReadonlyMap<string, WatchResult>
	},
): Promise<ContentBlock[]> {
	const [experience, earlier, others, hackatime, reused] = await Promise.all([
		experienceOf(approval),
		earlierDesigns(approval),
		otherProjects(approval),
		hackatimeText(approval),
		reusedPictures(approval),
	])
	const blocks = [
		textBlock(
			[
				`Project: ${approval.title}`,
				`Description: ${preview(approval.description, DESCRIPTION_CHARS)}`,
				`Maker experience: ${experience}; ${earlier} earlier approved Half Life design(s).`,
				`Maker's other projects: ${others}`,
				`Linked Hackatime projects, counted separately from the entries: ${hackatime}`,
				featuresText(features),
				`${approval.entries.length} entries follow, oldest first.`,
			]
				.filter(Boolean)
				.join("\n"),
		),
	]
	const seen = new Map<string, ApprovalEntry>()
	let shown = 0
	let previous: ApprovalEntry | null = null
	for (const entry of approval.entries) {
		const keys = entry.imageKeys.slice(0, Math.min(IMAGES_PER_ENTRY, IMAGE_LIMIT - shown))
		const pictures = (await Promise.all(keys.map(uploadedImage))).filter(picture => picture !== null)
		shown += pictures.length
		const total = entry.imageKeys.length
		blocks.push(
			textBlock(
				[
					`--- Entry id ${entry.id} · ${entry.date} · claimed ${lengthOf(entry.claimedSeconds)}`,
					`Title: ${entry.title || "(none)"}`,
					...recordingLines(entry, watched, seen),
					...(reused.get(entry.id) ?? []),
					...(commits ? commitLines(commits, entry, previous) : []),
					`Images: ${total}${pictures.length < total ? ` (${pictures.length} shown)` : ""}`,
					plainBody(entry.body, BODY_CHARS) || "(empty)",
				].join("\n"),
			),
			...pictures,
		)
		previous = entry
	}
	return blocks
}

interface Row {
	approvedSeconds: number
	artSeconds: number
	claimedSeconds: number
	id: string
	note: string
	researchSeconds: number
}

/** Take `cut` seconds off the entries with the most of one kind of work first, in whole minutes. */
function takeFrom(rows: readonly Row[], key: "artSeconds" | "researchSeconds", cut: number): Map<string, number> {
	const taken = new Map<string, number>()
	let left = Math.round(cut / 60) * 60
	for (const row of rows.toSorted((a, b) => b[key] - a[key])) {
		const part = Math.min(row[key], left)
		if (part <= 0) break
		taken.set(row.id, part)
		left -= part
	}
	return taken
}

const sumOf = (taken: Map<string, number>): number => [...taken.values()].reduce((sum, part) => sum + part, 0)

/** Hold research and art to 30% each of what the project is left with, so the cut itself lowers the ceiling. */
function capped(rows: readonly Row[]): { caps: DeflationResult["caps"]; rows: Row[] } {
	const research = rows.reduce((sum, row) => sum + row.researchSeconds, 0)
	const art = rows.reduce((sum, row) => sum + row.artSeconds, 0)
	const other = rows.reduce((sum, row) => sum + row.approvedSeconds, 0) - research - art
	let keptResearch = research
	let keptArt = art
	for (let pass = 0; pass < 20; pass++) {
		const total = other + keptResearch + keptArt
		keptResearch = Math.min(research, CAP * total)
		keptArt = Math.min(art, CAP * total)
	}
	const researchTaken = takeFrom(rows, "researchSeconds", research - keptResearch)
	const artTaken = takeFrom(rows, "artSeconds", art - keptArt)
	const cuts = [
		{ kind: "research", taken: researchTaken },
		{ kind: "art", taken: artTaken },
	]
	return {
		caps: { artCutSeconds: sumOf(artTaken), researchCutSeconds: sumOf(researchTaken) },
		rows: rows.map(row => {
			const parts = cuts.flatMap(({ kind, taken }) => {
				const seconds = taken.get(row.id)
				return seconds ? [{ kind, seconds }] : []
			})
			if (parts.length === 0) return row
			const what = parts.map(({ kind, seconds }) => `${lengthOf(seconds)} of ${kind}`).join(" and ")
			const over = `eflating ${what} over the project's 30% cap.`
			return {
				...row,
				approvedSeconds: row.approvedSeconds - parts.reduce((sum, part) => sum + part.seconds, 0),
				note: row.note ? `${row.note.replace(/\.$/, "")}; also d${over}` : `D${over}`,
			}
		}),
	}
}

/** Claude's answer held to each entry's claim, with an entry it left out kept whole. */
function finish(approval: Approval, answer: Answer, watchedCount: number): DeflationResult {
	const answers = new Map(answer.entries.map(row => [row.id, row]))
	const { caps, rows } = capped(
		approval.entries.map(({ claimedSeconds, id }): Row => {
			const row = answers.get(id)
			const approvedSeconds = row ? clamp(row.approved_minutes * 60, 0, claimedSeconds) : claimedSeconds
			const researchSeconds = clamp((row?.research_minutes ?? 0) * 60, 0, approvedSeconds)
			return {
				approvedSeconds,
				artSeconds: clamp((row?.art_minutes ?? 0) * 60, 0, approvedSeconds - researchSeconds),
				claimedSeconds,
				id,
				note: row?.note.replaceAll(/\s+/g, " ").trim() ?? "",
				researchSeconds,
			}
		}),
	)
	const ids = new Set(approval.entries.map(entry => entry.id))
	return {
		caps,
		entries: rows.map(({ approvedSeconds, claimedSeconds, id, note }) => ({
			// Minutes round the claim's odd seconds away, which is not a cut.
			approvedSeconds: claimedSeconds - approvedSeconds < 60 ? claimedSeconds : approvedSeconds,
			claimedSeconds,
			id,
			note,
		})),
		flags: answer.flags.map(({ entry_id, kind, note }) => ({
			entryId: ids.has(entry_id) ? entry_id : null,
			kind,
			note,
		})),
		recordings: { total: recordingsOf(approval).length, watched: watchedCount },
		summary: answer.summary.replaceAll(/\s+/g, " ").trim(),
	}
}

/** Draft the deflation of an approval's journal, working in `dir`. `watched` holds what each recording shows, by its id. */
export async function draftDeflation(
	approval: Approval,
	context: { features: FeaturesResult | null; watched: ReadonlyMap<string, WatchResult> },
	dir: string,
): Promise<DeflationResult> {
	// Commits only ever back an entry up, so a repo that can't be read leaves them out rather than stopping the draft.
	const repo = await DesignRepo.open(approval.githubRepo, approval.approvedAt, dir).catch(() => null)
	const commits = repo instanceof DesignRepo ? await repo.commits().catch(() => null) : null
	const answer = await askClaude({
		answer: AnswerSchema,
		content: await questionFor(approval, { ...context, commits }),
		effort: "high",
		maxTokens: 32_000,
		schema: DEFLATION_SCHEMA,
		system: DEFLATION_SYSTEM,
	})
	return finish(approval, answer, context.watched.size)
}
