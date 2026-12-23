// oxlint-disable eslint/max-classes-per-file -- one reader per host, overriding the GitHub one's host calls: the services Fabricate keeps beside each other.
// biome-ignore-all lint/style/noExcessiveClassesPerFile: the same reason as the oxlint directive above. One reader per host, overriding the GitHub one's host calls: the services Fabricate keeps beside each other.
import "server-only"
import { readBoundedBody } from "@/lib/bounded-body"
import { FORGES } from "@/lib/forge"
import { ForgeUnavailableError, forgeGet } from "@/lib/github"
import { fartAvailable, fartJson } from "@/lib/review-platform/fart"
import { isGithubRepo, isReviewRepo, repoSite } from "@/lib/review-platform/repo"
import { DAY_MS, HOUR_MS, MINUTE_MS } from "@/lib/time"
import { isRecordObject as isRecord } from "@/lib/unknown"

/**
 * The repository reads behind the review file viewer – Fabricate's `RepoFilesService`, on Half Life's GitHub client, with its GitLab.com and Codeberg services (`repoFilesFor` picks one).
 *
 * Every GitHub call goes through `forgeGet`, so it shares gh-proxy's token pool, its retries and its backoff with the repo checks rather than spending a budget of its own. GitLab and Codeberg are asked directly, with `GITLAB_TOKEN` / `CODEBERG_TOKEN` when they are set. The viewer fetches file bodies straight from each host in the browser; this side only answers what needs the API: the tree, the commits and a compare.
 *
 * Fabricate caches in Rails.cache; here it is a small per-instance map. Snapshots and compares are keyed by commit sha, so they never go stale – only the head lookup is short-lived.
 */

const BRANCH_TTL_MS = HOUR_MS
const HEAD_TTL_MS = MINUTE_MS
const SNAPSHOT_TTL_MS = DAY_MS
const COMPARE_FILE_LIMIT = 300
const PATCH_LIMIT = 100 * 1024
const COMMIT_PAGE = 100
const COMMIT_PAGES = 10
const CACHE_LIMIT = 500
const SHA = /^[0-9a-f]{7,40}$/i
const GITLAB = "gitlab.com"
const GITLAB_API = `https://${GITLAB}/api/v4`
const GITLAB_TREE_PAGES = 50
// GitLab refuses GraphQL queries over 200 complexity points, and each path costs about two.
const GITLAB_SIZE_BATCH = 80
const GITLAB_SIZES = `query($project: ID!, $ref: String!, $paths: [String!]!) {
  project(fullPath: $project) { repository { blobs(ref: $ref, paths: $paths) { nodes { path size } } } }
}`
const CODEBERG = "codeberg.org"
const CODEBERG_TREE_PAGE = 1000
const CODEBERG_TREE_PAGES = 20
// Codeberg sends at most 50 commits a page.
const CODEBERG_COMMIT_PAGE = 50
const HOST_TIMEOUT_MS = 15_000
const BODY_LIMIT = 1024 * 1024
const TREE_LIMIT = 64 * 1024 * 1024
const LARGE_LIMIT = 16 * 1024 * 1024
const ATTACHMENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

interface Entry {
	at: number
	ttl: number
	value: unknown
}

const cache = new Map<string, Entry>()

async function cached<T>(key: string, ttl: number, load: () => Promise<T | null>): Promise<T | null> {
	const hit = cache.get(key)
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- each key is only ever written by the one loader that reads it back
	if (hit && Date.now() - hit.at < hit.ttl) return hit.value as T
	const value = await load()
	// Misses are not kept, so a repository that was briefly unreachable is asked again next time.
	if (value === null) return null
	if (cache.size >= CACHE_LIMIT) {
		const oldest = cache.keys().next().value
		if (oldest !== undefined) cache.delete(oldest)
	}
	cache.set(key, { at: Date.now(), ttl, value })
	return value
}

const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/")

/** GitHub's JSON, unparsed: every caller checks the fields it reads (`isRecord`, `typeof`) before use, and a shape change there must read as "not found" below rather than throw. */
async function apiJson(path: string): Promise<unknown> {
	try {
		const res = await forgeGet(FORGES.github, path)
		if (!res.ok) return null
		return await res.json()
	} catch (err) {
		if (err instanceof ForgeUnavailableError) return null
		throw err
	}
}

export interface SnapshotFile {
	path: string
	size: number
	submodule?: true
}

export interface Snapshot {
	branch: string
	files: SnapshotFile[]
	repo: string
	sha: string
	truncated: boolean
}

export interface CommitEntry {
	author: string | null
	date: string | null
	message: string
	sha: string
}

export interface CompareFile {
	additions: number
	deletions: number
	filename: string
	patch: string | null
	patch_truncated: boolean
	previous_filename: string | null
	status: string
}

interface Tree {
	files: SnapshotFile[]
	truncated: boolean
}

interface CompareData {
	files: { [_: string]: unknown }[]
	total_commits: number
	truncated?: boolean
}

/** The viewer's reads for a GitHub repository; the GitLab and Codeberg services below override the host calls. */
export class RepoFiles {
	readonly repo: string

	protected readonly commitPage: number = COMMIT_PAGE

	protected readonly parseCommit: (raw: unknown) => CommitEntry

	constructor(repo: string, parseCommit: (raw: unknown) => CommitEntry = commitEntry) {
		if (!isReviewRepo(repo)) throw new Error(`not a repository the file viewer reads: ${repo}`)
		this.repo = repo
		this.parseCommit = parseCommit
	}

	get site(): string {
		return repoSite(this.repo)
	}

	private metadata(): Promise<{ branch: string; private: boolean } | null> {
		return cached(`meta:${this.repo}`, BRANCH_TTL_MS, () => this.fetchMetadata())
	}

	/**
	 * Only a public repository is opened – the same rule Fabricate's viewer keeps, and the only kind gh-proxy can read anyway. Null when the host didn't answer, so a refusal or rate limit isn't mistaken for a private repository.
	 */
	async isPublic(): Promise<boolean | null> {
		const meta = await this.metadata()
		return meta ? !meta.private : null
	}

	private async head(): Promise<{ branch: string; sha: string } | null> {
		const meta = await this.metadata()
		if (!meta) return null
		const sha = await cached(`head:${this.repo}:${meta.branch}`, HEAD_TTL_MS, () => this.fetchHead(meta.branch))
		return sha ? { branch: meta.branch, sha } : null
	}

	async snapshot(): Promise<Snapshot | null> {
		const head = await this.head()
		if (!head) return null
		return cached(`snapshot:${this.repo}:${head.sha}`, SNAPSHOT_TTL_MS, async () => {
			const tree = await this.fileTree(head.sha)
			return tree
				? { branch: head.branch, files: tree.files, repo: this.repo, sha: head.sha, truncated: tree.truncated }
				: null
		})
	}

	async commits(since: Date | null): Promise<{ commits: CommitEntry[]; complete: boolean } | null> {
		const head = await this.head()
		if (!head) return null
		const day = since ? since.toISOString().slice(0, 10) : "all"
		const size = this.commitPage
		const commits: CommitEntry[] = []
		const history = await cached(`commits:${this.repo}:${head.sha}:${day}`, SNAPSHOT_TTL_MS, async () => {
			for (let page = 1; page <= COMMIT_PAGES; page++) {
				const batch = await this.fetchCommits(head.sha, page)
				if (!batch) return null
				for (const raw of batch) commits.push(this.parseCommit(raw))
				if (batch.length < size) return { commits, complete: true }
				const last = commits.at(-1)?.date
				if (since === null || (last && new Date(last) < since)) break
			}
			return { commits, complete: false }
		})
		// A page that failed to load leaves a short list: shown this time, but not kept for the day.
		return history ?? (commits.length > 0 ? { commits, complete: false } : null)
	}

	/** When each file and folder directly inside `dir` was last committed to, by name, from FART. */
	async commitDates(dir: string): Promise<{ [_: string]: string } | null> {
		const head = await this.head()
		if (!head || !fartAvailable()) return null
		return cached(`dates:${this.repo}:${head.sha}:${dir}`, SNAPSHOT_TTL_MS, async () => {
			const answer = await fartJson(this.repo, "dates", { dir })
			if (answer?.status !== 200 || !isRecord(answer.body) || !isRecord(answer.body.dates)) return null
			const dates = Object.entries(answer.body.dates).filter(
				(entry): entry is [string, string] => typeof entry[1] === "string",
			)
			return dates.length > 0 ? Object.fromEntries(dates) : null
		})
	}

	compare(
		base: string,
		head: string,
	): Promise<{ files: CompareFile[]; total_commits: number; truncated: boolean } | null> {
		if (!SHA.test(base) || !SHA.test(head)) return Promise.resolve(null)
		return cached(`compare:${this.repo}:${base}:${head}`, SNAPSHOT_TTL_MS, async () => {
			const data = await this.compareData(base, head)
			if (!data) return null
			return {
				files: data.files.slice(0, COMPARE_FILE_LIMIT).map(compareEntry),
				total_commits: data.total_commits,
				truncated: data.truncated ?? data.files.length >= COMPARE_FILE_LIMIT,
			}
		})
	}

	protected async fetchMetadata(): Promise<{ branch: string; private: boolean } | null> {
		const data = await apiJson(`repos/${this.repo}`)
		if (!isRecord(data) || typeof data.default_branch !== "string") return null
		return { branch: data.default_branch, private: data.private !== false }
	}

	protected async fetchHead(branch: string): Promise<string | null> {
		const data = await apiJson(`repos/${this.repo}/git/ref/heads/${encodePath(branch)}`)
		const object = isRecord(data) ? data.object : null
		return isRecord(object) && typeof object.sha === "string" ? object.sha : null
	}

	protected async fileTree(sha: string): Promise<Tree | null> {
		const tree = await apiJson(`repos/${this.repo}/git/trees/${encodePath(sha)}?recursive=1`)
		if (!isRecord(tree) || !Array.isArray(tree.tree)) return null
		return { files: tree.tree.flatMap(fileEntry), truncated: tree.truncated === true }
	}

	protected async fetchCommits(sha: string, page: number): Promise<unknown[] | null> {
		const batch = await apiJson(
			`repos/${this.repo}/commits?sha=${encodeURIComponent(sha)}&per_page=${COMMIT_PAGE}&page=${page}`,
		)
		return Array.isArray(batch) ? batch : null
	}

	protected async compareData(base: string, head: string): Promise<CompareData | null> {
		const data = await apiJson(`repos/${this.repo}/compare/${encodePath(base)}...${encodePath(head)}`)
		if (!isRecord(data)) return null
		return {
			files: Array.isArray(data.files) ? data.files.filter(isRecord) : [],
			total_commits: Number(data.total_commits) || 0,
		}
	}

	/**
	 * A README's restricted `user-attachments` image. GitHub signs those only inside its own rendering of the file, so the rendered HTML is fetched and the one signed URL picked out of it. Direct rather than through the proxy, because the proxy only speaks the JSON media type.
	 */
	async attachmentUrl(path: string, id: string): Promise<string | null> {
		if (!isGithubRepo(this.repo)) return null
		const data = await this.snapshot()
		if (!ATTACHMENT_ID.test(id) || !data?.files.some(file => file.path === path)) return null
		const token = process.env.GITHUB_TOKEN
		let html: string
		try {
			const res = await fetch(
				`https://api.github.com/repos/${this.repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(data.sha)}`,
				{
					cache: "no-store",
					headers: {
						Accept: "application/vnd.github.html+json",
						...(token ? { Authorization: `Bearer ${token}` } : {}),
					},
					signal: AbortSignal.timeout(10_000),
				},
			)
			if (!res.ok) return null
			// The forge cap rather than BODY_LIMIT: rendered markup over a near-1MiB README runs past 1MiB.
			const read = await readBoundedBody(res, 16 * 1024 * 1024)
			if (read.reason !== undefined) return null
			html = new TextDecoder().decode(read.body)
		} catch {
			return null
		}
		const pattern = new RegExp(
			String.raw`https://private-user-images\.githubusercontent\.com/\d+/\d+-${id}\.\w+\?jwt=[\w.-]+`,
		)
		return pattern.exec(html)?.[0] ?? null
	}
}

/**
 * GitLab.com projects, named `gitlab.com/group/project`. Its tree API has no sizes, so they come from GraphQL in batches.
 */
class GitlabRepoFiles extends RepoFiles {
	constructor(repo: string) {
		super(repo, gitlabCommitEntry)
	}

	private get projectPath(): string {
		return this.repo.slice(`${GITLAB}/`.length)
	}

	private get projectUrl(): string {
		return `${GITLAB_API}/projects/${encodeURIComponent(this.projectPath)}`
	}

	protected override async fetchMetadata(): Promise<{ branch: string; private: boolean } | null> {
		const data = await hostJson(this.projectUrl, gitlabHeaders())
		if (!isRecord(data) || typeof data.default_branch !== "string") return null
		return { branch: data.default_branch, private: data.visibility !== "public" }
	}

	protected override async fetchHead(branch: string): Promise<string | null> {
		const data = await hostJson(`${this.projectUrl}/repository/branches/${encodeURIComponent(branch)}`, gitlabHeaders())
		const commit = isRecord(data) ? data.commit : null
		return isRecord(commit) && typeof commit.id === "string" ? commit.id : null
	}

	protected override async fileTree(sha: string): Promise<Tree | null> {
		const entries: { [_: string]: unknown }[] = []
		let url: string | null =
			`${this.projectUrl}/repository/tree?recursive=true&pagination=keyset&per_page=100&ref=${encodeURIComponent(sha)}`
		for (let page = 0; url && page < GITLAB_TREE_PAGES; page++) {
			const response = await hostGet(url, gitlabHeaders())
			const batch = response ? parseJson(response.text) : null
			if (!Array.isArray(batch)) return null
			entries.push(...batch.filter(isRecord))
			url = nextLink(response?.headers.get("link") ?? null)
		}
		const blobs = entries.filter(e => e.type === "blob" && typeof e.path === "string").map(e => String(e.path))
		const sizes = await this.blobSizes(sha, blobs)
		if (!sizes) return null
		const files = entries.flatMap(entry =>
			entry.type === "blob" && typeof entry.path === "string"
				? [{ path: entry.path, size: sizes.get(entry.path) ?? 0 }]
				: fileEntry(entry),
		)
		return { files, truncated: url !== null }
	}

	private async blobSizes(sha: string, paths: string[]): Promise<Map<string, number> | null> {
		const sizes = new Map<string, number>()
		for (let i = 0; i < paths.length; i += GITLAB_SIZE_BATCH) {
			const body = JSON.stringify({
				query: GITLAB_SIZES,
				variables: { paths: paths.slice(i, i + GITLAB_SIZE_BATCH), project: this.projectPath, ref: sha },
			})
			const data = await hostJson(
				`https://${GITLAB}/api/graphql`,
				{
					...gitlabHeaders(),
					"Content-Type": "application/json",
				},
				{ body },
			)
			const project = isRecord(data) && isRecord(data.data) ? data.data.project : null
			const repository = isRecord(project) ? project.repository : null
			const blobs = isRecord(repository) ? repository.blobs : null
			const nodes = isRecord(blobs) ? blobs.nodes : null
			if (!Array.isArray(nodes)) return null
			for (const node of nodes)
				if (isRecord(node) && typeof node.path === "string") sizes.set(node.path, Number(node.size) || 0)
		}
		return sizes
	}

	protected override async fetchCommits(sha: string, page: number): Promise<unknown[] | null> {
		const data = await hostJson(
			`${this.projectUrl}/repository/commits?ref_name=${encodeURIComponent(sha)}&per_page=${COMMIT_PAGE}&page=${page}`,
			gitlabHeaders(),
		)
		return Array.isArray(data) ? data : null
	}

	protected override async compareData(base: string, head: string): Promise<CompareData | null> {
		const query = new URLSearchParams({ from: base, straight: "false", to: head })
		const data = await hostJson(`${this.projectUrl}/repository/compare?${query}`, gitlabHeaders(), {
			limit: LARGE_LIMIT,
		})
		if (!isRecord(data)) return null
		const diffs = Array.isArray(data.diffs) ? data.diffs.filter(isRecord) : []
		return {
			files: diffs.map(diff => ({
				filename: diff.new_path,
				patch: typeof diff.diff === "string" && diff.diff ? diff.diff : null,
				previous_filename: diff.renamed_file ? diff.old_path : null,
				status: diff.new_file ? "added" : diff.deleted_file ? "removed" : diff.renamed_file ? "renamed" : "modified",
			})),
			total_commits: Array.isArray(data.commits) ? data.commits.length : 0,
			truncated: diffs.length > COMPARE_FILE_LIMIT || data.compare_timeout === true,
		}
	}
}

/**
 * Codeberg (Forgejo) repositories, named `codeberg.org/owner/name`. Its compare API lists files without patches, so the patches come from the web compare's `.diff`.
 */
class CodebergRepoFiles extends RepoFiles {
	private get apiUrl(): string {
		return `https://${CODEBERG}/api/v1/repos/${this.repo.slice(`${CODEBERG}/`.length)}`
	}

	protected override readonly commitPage: number = CODEBERG_COMMIT_PAGE

	protected override async fetchMetadata(): Promise<{ branch: string; private: boolean } | null> {
		const data = await hostJson(this.apiUrl, codebergHeaders())
		if (!isRecord(data) || typeof data.default_branch !== "string") return null
		return { branch: data.default_branch, private: data.private !== false || data.internal === true }
	}

	protected override async fetchHead(branch: string): Promise<string | null> {
		const data = await hostJson(`${this.apiUrl}/branches/${encodePath(branch)}`, codebergHeaders())
		const commit = isRecord(data) ? data.commit : null
		return isRecord(commit) && typeof commit.id === "string" ? commit.id : null
	}

	protected override async fileTree(sha: string): Promise<Tree | null> {
		const files: SnapshotFile[] = []
		let seen = 0
		let more = true
		for (let page = 1; more && page <= CODEBERG_TREE_PAGES; page++) {
			const data = await hostJson(
				`${this.apiUrl}/git/trees/${encodeURIComponent(sha)}?recursive=true&per_page=${CODEBERG_TREE_PAGE}&page=${page}`,
				codebergHeaders(),
				{ limit: TREE_LIMIT },
			)
			if (!isRecord(data)) return null
			const entries = Array.isArray(data.tree) ? data.tree : []
			files.push(...entries.flatMap(fileEntry))
			seen += entries.length
			more = entries.length === CODEBERG_TREE_PAGE && seen < (Number(data.total_count) || 0)
		}
		return { files, truncated: more }
	}

	protected override async fetchCommits(sha: string, page: number): Promise<unknown[] | null> {
		const data = await hostJson(
			`${this.apiUrl}/commits?sha=${encodeURIComponent(sha)}&limit=${CODEBERG_COMMIT_PAGE}&page=${page}&stat=false&verification=false&files=false`,
			codebergHeaders(),
		)
		return Array.isArray(data) ? data : null
	}

	protected override async compareData(base: string, head: string): Promise<CompareData | null> {
		const range = `${encodeURIComponent(base)}...${encodeURIComponent(head)}`
		const data = await hostJson(`${this.apiUrl}/compare/${range}`, codebergHeaders(), { limit: LARGE_LIMIT })
		if (!isRecord(data)) return null
		const diff = await hostGet(
			`https://${CODEBERG}/${this.repo.slice(`${CODEBERG}/`.length)}/compare/${range}.diff`,
			codebergHeaders(),
			{ limit: LARGE_LIMIT },
		)
		const listed = Array.isArray(data.files) ? data.files.filter(isRecord) : []
		const files = diff
			? parseDiff(diff.text)
			: listed.map(file => ({
					additions: 0,
					deletions: 0,
					filename: file.filename,
					status: file.status === "deleted" ? "removed" : file.status,
				}))
		return { files, total_commits: Number(data.total_commits) || 0, truncated: files.length > COMPARE_FILE_LIMIT }
	}
}

/** The reads for a review repository on whichever host it lives on. */
export function repoFilesFor(repo: string): RepoFiles {
	const [host] = repo.split("/")
	if (host === GITLAB) return new GitlabRepoFiles(repo)
	if (host === CODEBERG) return new CodebergRepoFiles(repo)
	return new RepoFiles(repo)
}

/** Splits `git diff` output into one patch per file, each starting at its first hunk. */
function parseDiff(text: string): { [_: string]: unknown }[] {
	const files: { filename: string; lines: string[]; previous_filename: string | null; status: string }[] = []
	for (const line of text.split("\n")) {
		const header = /^diff --git "?a\/(.*?)"? "?b\/(.*?)"?$/.exec(line)
		if (header) {
			files.push({ filename: header[2] ?? "", lines: [], previous_filename: null, status: "modified" })
			continue
		}
		const file = files.at(-1)
		if (!file) continue
		const from = /^(rename|copy) from (.*)$/.exec(line)
		const to = /^(?:rename|copy) to (.*)$/.exec(line)
		if (file.lines.length > 0 || line.startsWith("@@")) file.lines.push(line)
		else if (line.startsWith("new file mode")) file.status = "added"
		else if (line.startsWith("deleted file mode")) file.status = "removed"
		else if (from) {
			file.status = from[1] === "rename" ? "renamed" : "copied"
			file.previous_filename = from[2] ?? null
		} else if (to) file.filename = to[1] ?? file.filename
	}
	return files.map(({ lines, ...file }) => ({ ...file, patch: lines.join("\n").replace(/\n+$/, "") || null }))
}

function fileEntry(entry: unknown): SnapshotFile[] {
	if (!isRecord(entry) || typeof entry.path !== "string") return []
	if (entry.type === "blob") return [{ path: entry.path, size: Number(entry.size) || 0 }]
	if (entry.type === "commit") return [{ path: entry.path, size: 0, submodule: true }]
	return []
}

function nextLink(header: string | null): string | null {
	const url = header ? /<([^>]+)>;\s*rel="next"/.exec(header)?.[1] : undefined
	return url?.startsWith(`${GITLAB_API}/`) ? url : null
}

const gitlabHeaders = (): { [_: string]: string } => {
	const token = process.env.GITLAB_TOKEN?.trim()
	return { Accept: "application/json", ...(token ? { "PRIVATE-TOKEN": token } : {}) }
}

const codebergHeaders = (): { [_: string]: string } => {
	const token = process.env.CODEBERG_TOKEN?.trim()
	return { Accept: "application/json", ...(token ? { Authorization: `token ${token}` } : {}) }
}

function parseJson(text: string): unknown {
	try {
		return JSON.parse(text)
	} catch {
		return null
	}
}

/** A GitLab or Codeberg API read with a cap on the body; null on any failure, logged unless it was a 404. */
async function hostGet(
	url: string,
	headers: { [_: string]: string },
	options: { body?: string; limit?: number } = {},
): Promise<{ headers: Headers; text: string } | null> {
	const limit = options.limit ?? BODY_LIMIT
	try {
		const res = await fetch(url, {
			body: options.body,
			cache: "no-store",
			headers: { "User-Agent": "halflife.hackclub.com", ...headers },
			method: options.body ? "POST" : "GET",
			signal: AbortSignal.timeout(HOST_TIMEOUT_MS),
		})
		if (!res.ok || !res.body) {
			if (res.status !== 404) console.warn(`[repo-files] ${url} answered ${res.status}`)
			await res.body?.cancel()
			return null
		}
		const read = await readBoundedBody(res, limit)
		if (read.reason === "too-large") {
			console.warn(`[repo-files] ${url} sent over ${limit} bytes`)
			return null
		}
		if (read.reason === "unreadable") {
			console.warn(`[repo-files] ${url}: body could not be read`)
			return null
		}
		return { headers: res.headers, text: new TextDecoder().decode(read.body) }
	} catch (err) {
		console.warn(`[repo-files] ${url}:`, err instanceof Error ? err.message : err)
		return null
	}
}

/** A host's JSON, unparsed for the same reason as `apiJson`: callers validate what they read (`isRecord`, zod) before trusting it. */
async function hostJson(
	url: string,
	headers: { [_: string]: string },
	options: { body?: string; limit?: number } = {},
): Promise<unknown> {
	const response = await hostGet(url, headers, options)
	return response ? parseJson(response.text) : null
}

function commitEntry(raw: unknown): CommitEntry {
	const commit = isRecord(raw) && isRecord(raw.commit) ? raw.commit : {}
	const author = isRecord(commit.author) ? commit.author : {}
	const committer = isRecord(commit.committer) ? commit.committer : {}
	const login = isRecord(raw) && isRecord(raw.author) && typeof raw.author.login === "string" ? raw.author.login : null
	const message = typeof commit.message === "string" ? (commit.message.split("\n")[0] ?? "").trim() : ""
	return {
		author: typeof author.name === "string" ? author.name : login,
		date: typeof committer.date === "string" ? committer.date : typeof author.date === "string" ? author.date : null,
		message,
		sha: isRecord(raw) && typeof raw.sha === "string" ? raw.sha : "",
	}
}

function gitlabCommitEntry(raw: unknown): CommitEntry {
	const commit = isRecord(raw) ? raw : {}
	const date = commit.committed_date ?? commit.authored_date
	return {
		author: typeof commit.author_name === "string" ? commit.author_name : null,
		date: typeof date === "string" ? date : null,
		message: typeof commit.title === "string" ? commit.title.trim() : "",
		sha: typeof commit.id === "string" ? commit.id : "",
	}
}

function compareEntry(file: { [_: string]: unknown }): CompareFile {
	const patch = typeof file.patch === "string" ? file.patch : ""
	const bytes = Buffer.byteLength(patch)
	// GitLab and Codeberg patches carry no counts, so they are counted from the patch.
	const lines = file.additions === undefined ? patch.split("\n") : null
	return {
		additions: lines ? lines.filter(line => line.startsWith("+")).length : Number(file.additions) || 0,
		deletions: lines ? lines.filter(line => line.startsWith("-")).length : Number(file.deletions) || 0,
		filename: typeof file.filename === "string" ? file.filename : "",
		patch: patch ? Buffer.from(patch).subarray(0, PATCH_LIMIT).toString("utf8") : null,
		patch_truncated: bytes > PATCH_LIMIT,
		previous_filename: typeof file.previous_filename === "string" ? file.previous_filename : null,
		status: typeof file.status === "string" ? file.status : "",
	}
}
