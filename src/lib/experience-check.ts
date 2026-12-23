import "server-only"
import { createHash } from "node:crypto"
import Anthropic from "@anthropic-ai/sdk"
import { z } from "zod"
import { otherProgramProjects, type UnifiedProgramProject, unifiedUrlKey } from "@/lib/airtable/unified-duplicates"
import { projectDisplayTitle, themeLabel } from "@/lib/config/program"
import { Phase, ReviewPass, ReviewResult, type Theme } from "@/lib/enums"
import {
	type Account,
	AccountSchema,
	currentRepoName,
	FILE_SIGNALS,
	FIRMWARE_SIGNALS,
	gh,
	hardware,
	hardwareSince,
	profileLinks,
	type Repo,
	RepoSchema,
	readmeStart,
	readTree,
} from "@/lib/experience-check-github"
import {
	ClaudeResult,
	EXPERIENCED_REPOS,
	LEVELS,
	PROJECT_LIMIT,
	PROMPT_VERSION,
	SCHEMA,
	SYSTEM,
} from "@/lib/experience-check-prompt"
import { ForgeUnavailableError } from "@/lib/github"
import db from "@/lib/prisma8"
import { repoRefFromLink } from "@/lib/repo-ref"
import { preview } from "@/lib/text"
import { parseDbTimestamp } from "@/lib/time"

/**
 * Fabricate's `ExperienceCheckService`, on Half Life's data: reads the maker's other public GitHub repos, picks the ones that look like hardware from cheap signals, dates each by when its hardware files were first committed, and asks Claude for a short overview of their hardware work from before this project, together with their other Half Life projects and what Hack Club approved of theirs in other programs. Evidence for a reviewer, never a decision.
 *
 * Fetched by the review screen from `/api/reviews/[id]/experience` once it has loaded, never as part of rendering the page, so a slow GitHub or Claude never holds up the page or a `router.refresh()`. Uses the same Anthropic key as Fabricate (ANTHROPIC_API_KEY). A result is kept in `sync_run_log` under `experience_check:<project id>` and reused for as long as the maker's repos, projects and the prompt are unchanged, so opening a ship again does not ask Claude again.
 */

const MODEL = "claude-opus-5-5"
const EFFORT = "medium"
const OWNER_LIMIT = 3
const REPO_PAGES = 5
const TREE_LIMIT = 25
const EVIDENCE_LIMIT = 12
const OTHER_REPO_LIMIT = 60
const PROFILE_README_BYTES = 4096
const PATH_SAMPLE = 10
const CAD_ONLY_KB = 100
const KEYWORDS =
	/\b(pcb|kicad|easyeda|eagle|schematic|gerbers?|keyboard|keeb|macropad|qmk|zmk|esp32|esp8266|arduino|rp2040|rp2350|stm32|atmega|attiny|microcontroller|firmware|soldering|breadboard|perfboard|electronics|circuit|hardware|robot|robotics|drone|3d print(ed|ing|er)?|cad|fusion ?360|openscad|freecad|onshape|enclosure|sensor|iot|synth|eurorack)\b/i
const STRONG_LANGUAGES = new Set([
	"KiCad Layout",
	"KiCad Schematic",
	"KiCad Legacy Layout",
	"Eagle",
	"OpenSCAD",
	"G-code",
	"Gerber Image",
])
const WEAK_LANGUAGES = new Set(["C", "C++", "Assembly", "Verilog", "VHDL", "SystemVerilog"])

/** A repo, another program's project or another Half Life project that Claude pointed at, as the card names and links it. */
const Item = z.object({
	evidence: z.string(),
	hours: z.number().nullable(),
	name: z.string(),
	on: z.string().nullable(),
	program: z.string().nullable(),
	source: z.enum(["github", "ysws", "halflife"]),
	url: z.string().nullable(),
})
export type ExperienceItem = z.infer<typeof Item>

/** What is stored and shown: the evidence that was gathered, and Claude's reading of it unless the check was skipped. */
const ExperienceDataSchema = z.object({
	accountCreatedAt: z.string().nullable(),
	concerns: z.array(Item.extend({ concern: z.string() })).optional(),
	/** When the reviewed repo's own hardware files were first committed. */
	currentSince: z.string().nullable(),
	forkCount: z.number(),
	halfLife: z.array(
		z.object({
			deleted: z.boolean(),
			name: z.string(),
			ships: z.array(
				z.object({
					hours: z.number().nullable(),
					kind: z.enum(["design", "build"]),
					on: z.string(),
					status: z.string(),
					tier: z.number().nullable(),
				}),
			),
			url: z.string().nullable(),
		}),
	),
	level: z.enum(LEVELS).optional(),
	levelEvidence: z.string().optional(),
	links: z.array(z.object({ label: z.string(), url: z.string() })),
	login: z.string().nullable(),
	loginSource: z.enum(["owner", "committer"]).nullable(),
	projects: z.array(Item.extend({ what: z.string() })).optional(),
	repoCount: z.number(),
	repos: z.array(
		z.object({
			createdAt: z.string(),
			files: z.array(z.tuple([z.string(), z.number()])),
			fullName: z.string(),
			hardwareSince: z.string().nullable(),
			pushedAt: z.string(),
			url: z.string(),
		}),
	),
	scannedCount: z.number(),
	skipped: z.enum(["no_account", "no_hardware"]).optional(),
	/** When the maker started on the project, so the card can mark work from after it. */
	startedOn: z.string(),
	summary: z.string().optional(),
	tools: z.array(z.string()).optional(),
	ysws: z.array(
		z.object({
			approvedOn: z.string().nullable(),
			hours: z.number().nullable(),
			program: z.string(),
			url: z.string().nullable(),
		}),
	),
})
export type ExperienceData = z.infer<typeof ExperienceDataSchema>

const Stored = z.object({ check: ExperienceDataSchema, digest: z.string() })

export type ExperienceCheck =
	| { kind: "off" }
	| { kind: "no-repo" }
	| { kind: "error"; message: string }
	| { check: ExperienceData; checkedAt: string; kind: "done" }

interface Evidence {
	files: [string, number][]
	paths: string[]
	repo: Repo
	/** When its hardware files were first committed, or null when GitHub couldn't say. */
	since: string | null
}

interface Submission {
	createdAt: string
	id: string
	phase: Phase
	resolvedResult: ReviewResult | null
	reviews: {
		frozenApprovedHours: number | null
		frozenTier: number | null
		hoursOverride: number | null
		tierOverride: number | null
	}[]
}

interface Project {
	createdAt: string
	deletedAt: string | null
	description: string | null
	githubRepo: string | null
	id: string
	namedAt: string | null
	submissions: Submission[]
	theme: Theme
	title: string
}

/** Another program's project, with the id Claude knows it by. */
interface ProgramItem extends UnifiedProgramProject {
	key: string | null
	name: string
	ref: string
}

/** One of the maker's other Half Life projects that was handed in, with the id Claude knows it by. */
interface HistoryItem {
	project: Project
	ref: string
	ships: ExperienceData["halfLife"][number]["ships"]
}

const same = (a: string | null | undefined, b: string | null | undefined): boolean =>
	(a ?? "").toLowerCase() === (b ?? "").toLowerCase()
const date = (value: string | null | undefined): string => value?.slice(0, 10) || "unknown"
const githubName = (link: string | null): string | null => {
	const ref = repoRefFromLink(link)
	return ref?.forge.id === "github" ? ref.fullName : null
}
/** When the maker started on the project: the first time they touched it, else when it was made, or their first journal entry if that is earlier. */
const startedOn = (project: Project, firstEntryOn: string | null): string => {
	const today = new Date().toISOString().slice(0, 10)
	const touched = (project.namedAt ?? project.createdAt).slice(0, 10)
	return [touched, firstEntryOn ?? today, today].toSorted()[0] ?? today
}

const inFlight = new Map<string, Promise<ExperienceCheck>>()

/** The experience check for a ship's project, from the last stored one when nothing has changed since. */
export function experienceCheck(makerId: string, projectId: string): Promise<ExperienceCheck> {
	const running = inFlight.get(projectId)
	if (running) return running
	const next = (async () => {
		try {
			return await run(makerId, projectId)
		} finally {
			inFlight.delete(projectId)
		}
	})()
	inFlight.set(projectId, next)
	return next
}

/** Fabricate's Claude proxy (bin/claude-proxy, at CLAUDE_PROXY_URL) first, answering with a Claude Code login, then the API key as a fallback. */
function claudeClients(): Anthropic[] {
	const clients: Anthropic[] = []
	const proxyUrl = process.env.CLAUDE_PROXY_URL
	if (proxyUrl)
		clients.push(
			new Anthropic({
				apiKey: process.env.CLAUDE_PROXY_PASSWORD || "claude-proxy",
				baseURL: proxyUrl,
				maxRetries: 0,
				timeout: 600_000,
			}),
		)
	const apiKey = process.env.ANTHROPIC_API_KEY
	if (apiKey) clients.push(new Anthropic({ apiKey, maxRetries: 2, timeout: 90_000 }))
	return clients
}

async function run(makerId: string, projectId: string): Promise<ExperienceCheck> {
	const clients = claudeClients()
	if (clients.length === 0) return { kind: "off" }
	const [maker, projects, sessions] = await Promise.all([
		db.orm.public.User.whereUnique({ id: makerId }).select("email").first(),
		// Deleted projects are read too: the same device handed in again as a new project is something to look at.
		db.orm.public.ThemeProject.where({ userId: makerId })
			.orderBy(row => row.createdAt.asc())
			.select("createdAt", "deletedAt", "description", "githubRepo", "id", "namedAt", "theme", "title")
			.include("submissions", submissions =>
				submissions
					.orderBy(row => row.createdAt.asc())
					.select("createdAt", "id", "phase", "resolvedResult")
					.include("reviews", reviews =>
						reviews
							.where({ invalidated: false, pass: ReviewPass.FINAL, result: ReviewResult.APPROVED })
							.orderBy(review => review.createdAt.desc())
							.select("frozenApprovedHours", "frozenTier", "hoursOverride", "tierOverride"),
					),
			)
			.all(),
		db.orm.public.WorkSession.where({ deletedAt: null, themeProjectId: projectId }).select("effectiveDate").all(),
	])
	const project = projects.find(p => p.id === projectId)
	const savedName = githubName(project?.githubRepo ?? null)
	if (!project || !savedName) return { kind: "no-repo" }
	const others = projects.filter(p => p.id !== projectId)
	const firstEntryOn = sessions.flatMap(s => (s.effectiveDate ? [s.effectiveDate] : [])).toSorted()[0] ?? null

	try {
		const repoName = (await currentRepoName(savedName)) ?? savedName
		const [found, programs] = await Promise.all([
			findAccount(repoName, others),
			otherProgramProjects(maker?.email ?? ""),
		])
		if (!programs) return { kind: "error", message: "The unified database couldn't be read." }
		if (!found) return { kind: "error", message: "GitHub couldn't be read for this maker." }
		const check = new Check({ ...found, firstEntryOn, others, programs, project, repoName })
		const digest = check.digest()
		const syncKey = `experience_check:${projectId}`
		const last = await db.orm.public.SyncRunLog.where({ syncKey })
			.orderBy(row => row.createdAt.desc())
			.select("createdAt", "result")
			.first()
		const stored = Stored.safeParse(last?.result)
		if (last && stored.success && stored.data.digest === digest)
			return { check: stored.data.check, checkedAt: parseDbTimestamp(last.createdAt).toISOString(), kind: "done" }

		const result = await check.run(clients)
		await db.orm.public.SyncRunLog.create({ actorId: null, result: { check: result, digest }, syncKey })
		return { check: result, checkedAt: new Date().toISOString(), kind: "done" }
	} catch (err) {
		if (err instanceof ForgeUnavailableError) return { kind: "error", message: err.message }
		if (err instanceof Anthropic.RateLimitError) return { kind: "error", message: "Claude is rate limited." }
		if (err instanceof Anthropic.APIError)
			return { kind: "error", message: `Claude failed: ${err.status ?? ""} ${preview(err.message, 300)}` }
		console.error("[experience-check]", err)
		return { kind: "error", message: err instanceof Error ? preview(err.message, 300) : "Something went wrong." }
	}
}

/**
 * The first personal account among the owners of the maker's repos, this project's first; when they're all organisations, this repo's top committer. Null when GitHub can't be read, so nothing is stored until it can.
 */
async function findAccount(
	repoName: string,
	others: Project[],
): Promise<{ account: Account | null; repos: Repo[]; source: "owner" | "committer" } | null> {
	const owners: string[] = []
	for (const name of [repoName, ...others.map(p => githubName(p.githubRepo))]) {
		const owner = name?.split("/")[0]
		if (owner && !owners.some(o => same(o, owner))) owners.push(owner)
	}
	let account: Account | null = null
	for (const login of owners.slice(0, OWNER_LIMIT)) {
		const data = await gh(`users/${login}`, AccountSchema)
		if (!data) return null
		if (data.type === "User") {
			account = data
			break
		}
	}
	let source: "owner" | "committer" = "owner"
	if (!account) {
		source = "committer"
		const top = (
			await gh(`repos/${repoName}/contributors?per_page=1`, z.array(AccountSchema.partial({ created_at: true })))
		)?.[0]
		if (top?.type === "User") {
			const data = await gh(`users/${top.login}`, AccountSchema)
			if (data?.type === "User") account = data
		}
	}
	if (!account) return { account: null, repos: [], source }
	const repos: Repo[] = []
	for (let page = 1; page <= REPO_PAGES; page++) {
		const data = await gh(
			`users/${account.login}/repos?type=owner&sort=pushed&per_page=100&page=${page}`,
			z.array(RepoSchema),
		)
		if (!data) return null
		repos.push(...data)
		if (data.length < 100) break
	}
	return { account, repos, source }
}

interface CheckInput {
	account: Account | null
	firstEntryOn: string | null
	others: Project[]
	programs: UnifiedProgramProject[]
	project: Project
	repoName: string
	repos: Repo[]
	source: "owner" | "committer"
}

/** Everything read before Claude is asked. */
interface Gathered {
	currentPaths: string[]
	currentRepo: Repo | null
	currentSince: string | null
	evidence: Evidence[]
	links: ExperienceData["links"]
}

class Check {
	private readonly trees = new Map<string, Promise<string[]>>()
	private readonly ownRepos: Repo[]
	private readonly candidates: Repo[]
	private readonly started: string
	private readonly programs: ProgramItem[]
	private readonly history: HistoryItem[]

	constructor(private readonly input: CheckInput) {
		this.ownRepos = input.repos.filter(r => !r.fork && !same(r.full_name, input.repoName))
		// The likeliest repos by name, description, topics and language, then the most recently pushed, so a hardware repo with a plain name can still turn up through its files. One tree call each.
		this.candidates = this.ownRepos
			.filter(r => (r.size ?? 0) > 0)
			.toSorted((a, b) => metadataScore(b) - metadataScore(a) || (b.pushed_at ?? "").localeCompare(a.pushed_at ?? ""))
			.slice(0, TREE_LIMIT)
		this.started = startedOn(input.project, input.firstEntryOn)
		this.programs = input.programs.map((row, n) => ({
			...row,
			key: unifiedUrlKey(row.url),
			name: preview(
				(row.url ?? "").replace(/^https?:\/\/(www\.)?(github\.com\/)?/i, "").replace(/(\.git)?\/?$/, "") || row.program,
				60,
			),
			ref: `ysws-${n + 1}`,
		}))
		this.history = input.others
			.filter(p => p.submissions.length > 0)
			.map((project, n) => ({ project, ref: `halflife-${n + 1}`, ships: shipsOf(project) }))
	}

	digest(): string {
		const { account, repoName } = this.input
		const listed = this.ownRepos.map(r => `${r.full_name} ${r.pushed_at ?? ""}`).toSorted()
		const programs = this.programs.map(p => `${p.program} ${p.approvedOn ?? ""} ${p.url ?? ""}`)
		const history = this.history.map(h => `${h.project.id} ${h.project.deletedAt ?? ""} ${JSON.stringify(h.ships)}`)
		const profile = [account?.login ?? "", account?.bio ?? "", account?.blog ?? ""]
		return createHash("sha256")
			.update([PROMPT_VERSION, ...profile, repoName, this.started, ...listed, ...programs, ...history].join("\n"))
			.digest("hex")
	}

	async run(clients: Anthropic[]): Promise<ExperienceData> {
		const found = await this.gather()
		if (found.evidence.length === 0 && this.programs.length === 0 && this.history.length === 0)
			return { ...this.meta(found), skipped: this.input.account ? "no_hardware" : "no_account" }

		const content = await this.prompt(found)
		for (const [i, client] of clients.entries())
			try {
				const result = await Check.ask(client, content)
				return { ...this.meta(found), ...this.cited(result, found.evidence) }
			} catch (err) {
				if (i === clients.length - 1) throw err
				console.warn("[experience-check] Claude proxy failed, using ANTHROPIC_API_KEY:", err)
			}
		throw new Error("No Claude client")
	}

	private static async ask(client: Anthropic, content: string): Promise<z.infer<typeof ClaudeResult>> {
		const message = await client.beta.messages.create({
			betas: ["server-side-fallback-2026-07-01"],
			fallbacks: "default",
			max_tokens: 8000,
			messages: [{ content, role: "user" }],
			model: MODEL,
			output_config: { effort: EFFORT, format: { schema: SCHEMA, type: "json_schema" } },
			system: [{ cache_control: { type: "ephemeral" }, text: SYSTEM, type: "text" }],
		})
		if (message.stop_reason !== "end_turn") throw new Error(`Claude stopped early (${message.stop_reason})`)
		const text = message.content.find(block => block.type === "text")?.text
		if (!text) throw new Error("Claude returned no text")
		return ClaudeResult.parse(JSON.parse(text))
	}

	/** A repo's file list, read once per check however many times it is asked for. */
	private treePaths(fullName: string): Promise<string[]> {
		let paths = this.trees.get(fullName)
		if (!paths) {
			paths = readTree(fullName)
			this.trees.set(fullName, paths)
		}
		return paths
	}

	private async gather(): Promise<Gathered> {
		const { account, repoName, repos } = this.input
		const listed = repos.find(r => same(r.full_name, repoName))
		const [evidence, currentRepo, currentPaths, links] = await Promise.all([
			this.evidence(),
			listed ?? gh(`repos/${repoName}`, RepoSchema),
			this.treePaths(repoName),
			account ? profileLinks(account) : [],
		])
		const currentSince = currentRepo ? await hardwareSince(currentRepo, currentPaths) : null
		return { currentPaths, currentRepo, currentSince, evidence, links }
	}

	private async evidence(): Promise<Evidence[]> {
		const all = await Promise.all(
			this.candidates.map(async repo => {
				const paths = await this.treePaths(repo.full_name)
				const files = Object.entries(FILE_SIGNALS)
					.map(([label, pattern]): [string, number] => [label, paths.filter(p => pattern.test(p)).length])
					.filter(([, n]) => n > 0)
				if (files.length === 0 && metadataScore(repo) < 2) return null
				return { files, paths, repo, score: metadataScore(repo) + files.length * 2 }
			}),
		)
		const likeliest = all
			.filter(e => e !== null)
			.toSorted((a, b) => b.score - a.score)
			.slice(0, EVIDENCE_LIMIT)
		return Promise.all(
			likeliest.map(async ({ files, paths, repo }) => ({
				files,
				paths,
				repo,
				since: await hardwareSince(repo, paths),
			})),
		)
	}

	private earlier(on: string | null): boolean {
		return on !== null && on < this.started
	}

	private when(on: string | null): string {
		return this.earlier(on) ? "before" : "after"
	}

	/** When each project with the maker's own PCB or CAD files, not just firmware, was made, for those from before this one: repos and approved Half Life designs, one per repo. The level counts these itself, since Claude's own counting of dates against the rubric wasn't reliable. */
	private earlierDesigns(evidence: Evidence[]): string[] {
		const found = new Map<string, string>()
		for (const e of evidence) {
			const on = dated(e)
			if (this.earlier(on) && e.files.some(([label]) => !FIRMWARE_SIGNALS.has(label)))
				found.set(e.repo.full_name.toLowerCase(), on)
		}
		for (const { project, ref, ships } of this.history) {
			const on = ships.find(s => s.kind === "design" && s.status === "approved")?.on ?? null
			const key = githubName(project.githubRepo)?.toLowerCase() ?? ref
			if (on !== null && this.earlier(on) && !found.has(key)) found.set(key, on)
		}
		return [...found.values()].toSorted()
	}

	private meta({ currentSince, evidence, links }: Gathered): ExperienceData {
		const { account, repos, source } = this.input
		return {
			accountCreatedAt: account?.created_at ?? null,
			currentSince,
			forkCount: repos.filter(r => r.fork).length,
			halfLife: this.history.map(({ project, ships }) => ({
				deleted: project.deletedAt !== null,
				name: projectDisplayTitle(project),
				ships,
				url: reviewUrl(project),
			})),
			links,
			login: account?.login ?? null,
			loginSource: account ? source : null,
			repoCount: this.ownRepos.length,
			repos: evidence.map(e => ({
				createdAt: date(e.repo.created_at),
				files: e.files,
				fullName: e.repo.full_name,
				hardwareSince: e.since,
				pushedAt: date(e.repo.pushed_at),
				url: e.repo.html_url,
			})),
			scannedCount: this.candidates.length,
			startedOn: this.started,
			ysws: this.programs.map(({ approvedOn, hours, program, url }) => ({ approvedOn, hours, program, url })),
		}
	}

	/** Keeps only items from the evidence, so a repo or project Claude names that isn't the maker's never reaches the reviewer, keeps only concerns about the same device, and holds experienced to the counts. */
	private cited(result: z.infer<typeof ClaudeResult>, evidence: Evidence[]): Partial<ExperienceData> {
		const experienced = this.earlierDesigns(evidence).length >= EXPERIENCED_REPOS
		const level = result.level === "experienced" && !experienced ? "intermediate" : result.level
		const listed = new Set<string>()
		return {
			concerns: result.concerns
				.filter(c => c.same_device)
				.flatMap(({ concern, evidence: seen, ref }) => {
					const found = this.resolve(
						ref,
						this.input.repos.filter(r => !r.fork),
						evidence,
					)
					return found ? [{ ...found.item, concern, evidence: seen }] : []
				}),
			level,
			levelEvidence: result.level_evidence,
			projects: result.projects
				.flatMap(({ evidence: seen, ref, what }) => {
					const found = this.resolve(ref, this.ownRepos, evidence)
					if (!found || listed.has(found.key)) return []
					listed.add(found.key)
					return [{ ...found.item, evidence: seen, what }]
				})
				.slice(0, PROJECT_LIMIT),
			summary: result.summary,
			tools: result.tools,
		}
	}

	/** The item behind a repo name, ysws-N or halflife-N, with its link, date and where it was approved. A project from another program whose repo is listed becomes that repo. */
	private resolve(
		named: string,
		known: Repo[],
		evidence: Evidence[],
	): { item: Omit<ExperienceItem, "evidence">; key: string } | null {
		const ref = named.trim()
		const program = this.programs.find(p => same(p.ref, ref))
		const repo = known.find(r =>
			program ? program.key !== null && unifiedUrlKey(r.html_url) === program.key : same(r.full_name, ref),
		)
		if (repo) {
			const key = unifiedUrlKey(repo.html_url)
			const seen = evidence.find(e => e.repo.full_name === repo.full_name)
			return {
				item: {
					hours: null,
					name: repo.full_name,
					on: seen ? dated(seen) : (repo.created_at?.slice(0, 10) ?? null),
					program: this.programs.find(p => p.key !== null && p.key === key)?.program ?? null,
					source: "github",
					url: repo.html_url,
				},
				key: key ?? ref,
			}
		}
		if (program)
			return {
				item: {
					hours: program.hours,
					name: program.name,
					on: program.approvedOn,
					program: program.program,
					source: "ysws",
					url: program.url,
				},
				key: program.key ?? program.ref,
			}
		const past = this.history.find(h => same(h.ref, ref))
		if (!past) return null
		const name = githubName(past.project.githubRepo)
		return {
			item: {
				hours: null,
				name: projectDisplayTitle(past.project),
				on: past.ships[0]?.on ?? null,
				program: null,
				source: "halflife",
				url: reviewUrl(past.project),
			},
			key: (name && unifiedUrlKey(`https://github.com/${name}`)) ?? past.ref,
		}
	}

	private async prompt(found: Gathered): Promise<string> {
		const [profile, current, evidence] = await Promise.all([
			this.profileText(),
			this.currentText(found),
			this.evidenceText(found.evidence),
		])
		return [
			this.accountText(found.links),
			profile,
			current,
			this.historyText(),
			this.programsText(),
			evidence,
			this.otherReposText(found.evidence),
		]
			.filter(Boolean)
			.join("\n\n")
	}

	private accountText(links: ExperienceData["links"]): string | null {
		const { account, repos, source } = this.input
		if (!account) return null
		const committer =
			source === "committer" ? " (the top committer of the repo being reviewed, which an organisation owns)" : ""
		return [
			`Maker's GitHub account: ${account.login}${committer}, created ${date(account.created_at)}, ${this.ownRepos.length} other repos of their own (${repos.filter(r => r.fork).length} forks left out).`,
			account.bio ? `Bio: ${preview(account.bio, 300)}` : null,
			links.length > 0
				? `Links on the profile (not opened): ${links.map(l => `${l.label} ${l.url}`).join(", ")}`
				: null,
		]
			.filter(Boolean)
			.join("\n")
	}

	private async profileText(): Promise<string | null> {
		const { account } = this.input
		const repo = account && this.ownRepos.find(r => same(r.name, account.login))
		const readme = repo && (await readmeStart(repo.full_name, PROFILE_README_BYTES))
		return readme
			? `Profile README (${repo.full_name}, last pushed ${date(repo.pushed_at)}):\n<readme>\n${readme}\n</readme>`
			: null
	}

	private async currentText({ currentPaths, currentRepo, currentSince }: Gathered): Promise<string> {
		const { firstEntryOn, project, repoName } = this.input
		const readme = await readmeStart(repoName)
		const files = currentPaths.filter(hardware)
		const more = files.length > PATH_SAMPLE ? ` (${files.length - PATH_SAMPLE} more)` : ""
		const created = currentRepo ? `, created ${date(currentRepo.created_at)}` : ""
		const since = currentSince ? `, hardware files first committed ${currentSince}` : ""
		return [
			`The Half Life project being reviewed (it started ${this.started}):`,
			`- Name: ${projectDisplayTitle(project)} (${themeLabel(project.theme)} week)`,
			`- Description: ${preview(project.description ?? "", 600) || "(none)"}`,
			`- Repo: ${repoName}${created}${since}${currentRepo?.fork ? ", a fork" : ""}`,
			firstEntryOn ? `- First journal entry ${firstEntryOn}` : null,
			files.length > 0 ? `- Hardware files in its repo: ${files.slice(0, PATH_SAMPLE).join(", ")}${more}` : null,
			readme ? `Start of its README:\n<readme>\n${readme}\n</readme>` : null,
		]
			.filter(Boolean)
			.join("\n")
	}

	private historyText(): string | null {
		if (this.history.length === 0) return null
		const lines = this.history.map(({ project, ref, ships }) => {
			const name = githubName(project.githubRepo)
			const handIns = ships.map(s => {
				const tier = s.tier === null ? "" : `, tier ${s.tier}`
				const hours = s.hours === null ? "" : `, ${round1(s.hours)} h approved`
				return `${s.kind} ${s.status} (submitted ${s.on}, ${this.when(s.on)}${tier}${hours})`
			})
			const about = project.description ? `. ${preview(project.description, 200)}` : ""
			return `- [${ref}] ${projectDisplayTitle(project)} (${themeLabel(project.theme)} week)${name ? ` (${name})` : ""}${project.deletedAt ? ", deleted by the maker" : ""}: ${handIns.join("; ")}${about}`
		})
		return `The maker's other Half Life projects:\n${lines.join("\n")}`
	}

	private programsText(): string | null {
		if (this.programs.length === 0) return null
		const lines = this.programs.map(p => {
			const hours = p.hours === null ? "" : `, ${round1(p.hours)} h`
			const about = p.description ? `: ${preview(p.description, 500)}` : ""
			return `- [${p.ref}] ${p.program}, approved ${p.approvedOn ?? "on an unknown date"} (${this.when(p.approvedOn)})${hours}${p.url ? `, ${p.url}` : ""}${about}`
		})
		return `Projects Hack Club approved of theirs in other programs:\n${lines.join("\n")}`
	}

	private async evidenceText(evidence: Evidence[]): Promise<string> {
		if (evidence.length === 0)
			return `None of their other repos looks like hardware (${this.candidates.length} likeliest had their files listed).`
		const blocks = await Promise.all(
			evidence.map(async e => {
				const r = e.repo
				const matching = e.paths.filter(hardware)
				const readme = await readmeStart(r.full_name)
				const key = unifiedUrlKey(r.html_url)
				const program = this.programs.find(p => p.key !== null && p.key === key)
				return [
					`<repo name="${r.full_name}">`,
					`${this.earlier(dated(e)) ? "Before" : "After"} the project started. Created ${date(r.created_at)}, hardware files first committed ${e.since ?? "unknown"}, last pushed ${date(r.pushed_at)}${r.archived ? ", archived" : ""}. Language: ${r.language ?? "none"}. Topics: ${(r.topics ?? []).join(", ") || "none"}.`,
					program ? `Approved in ${program.program} as ${program.ref}.` : null,
					`Description: ${preview(r.description ?? "", 300) || "(none)"}`,
					`Hardware files: ${e.files.map(([label, n]) => `${label} (${n})`).join(", ") || "none found"}`,
					matching.length > 0 ? `Some of them: ${matching.slice(0, PATH_SAMPLE).join(", ")}` : null,
					readme ? `Start of the README:\n<readme>\n${readme}\n</readme>` : null,
					"</repo>",
				]
					.filter(Boolean)
					.join("\n")
			}),
		)
		const dates = this.earlierDesigns(evidence)
		const span = dates.length > 0 ? `: the first on ${dates[0]}, the last on ${dates.at(-1)}` : ""
		const counted = `Counting these and approved Half Life designs, ${dates.length} earlier projects have the maker's PCB or CAD files${span}.`
		return `Repos that look like hardware (${evidence.length}, of the ${this.candidates.length} likeliest whose files were listed). ${counted}\n\n${blocks.join("\n\n")}`
	}

	private otherReposText(evidence: Evidence[]): string | null {
		const shown = new Set(evidence.map(e => e.repo.full_name))
		const rest = this.ownRepos.filter(r => !shown.has(r.full_name))
		if (rest.length === 0) return null
		const lines = rest.slice(0, OTHER_REPO_LIMIT).map(r => {
			const about = r.description ? `: ${preview(r.description, 80)}` : ""
			return `- ${r.full_name} (${r.language ?? "no language"}, created ${date(r.created_at)})${about}`
		})
		if (rest.length > OTHER_REPO_LIMIT) lines.push(`- (${rest.length - OTHER_REPO_LIMIT} more)`)
		return `Their other repos (only the name, language, date and description were read):\n${lines.join("\n")}`
	}
}

const round1 = (hours: number): number => Math.round(hours * 10) / 10

/** When a repo's hardware files were first committed, or failing that when the repo was created. */
const dated = (e: Evidence): string => e.since ?? date(e.repo.created_at)

/** The review screen of a project's latest hand-in. A deleted project has none. */
function reviewUrl(project: Project): string | null {
	const last = project.submissions.at(-1)
	return last && project.deletedAt === null ? `/reviews/${last.id}` : null
}

function shipsOf(project: Project): HistoryItem["ships"] {
	return project.submissions.map(s => {
		const review = s.resolvedResult === ReviewResult.APPROVED ? s.reviews[0] : undefined
		return {
			hours: review?.hoursOverride ?? review?.frozenApprovedHours ?? null,
			kind: s.phase === Phase.DESIGN ? "design" : "build",
			on: s.createdAt.slice(0, 10),
			status: s.resolvedResult?.toLowerCase() ?? "pending",
			tier: review?.tierOverride ?? review?.frozenTier ?? null,
		}
	})
}

const metadataScores = new WeakMap<Repo, number>()
function metadataScore(repo: Repo): number {
	const known = metadataScores.get(repo)
	if (known !== undefined) return known
	const text = [repo.name, repo.description, ...(repo.topics ?? [])].join(" ").replaceAll(/[-_]/g, " ")
	let score = KEYWORDS.test(text) ? 2 : 0
	if (repo.language && STRONG_LANGUAGES.has(repo.language)) score += 2
	if ((repo.language && WEAK_LANGUAGES.has(repo.language)) || (!repo.language && (repo.size ?? 0) >= CAD_ONLY_KB))
		score += 1
	metadataScores.set(repo, score)
	return score
}
