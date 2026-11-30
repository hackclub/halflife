import "server-only"
import { z } from "zod"
import { DESIGN_JSON } from "@/lib/config/repo-checks"
import type { Forge } from "@/lib/forge"
import { ForgeUnavailableError, forgeGet, MAX_FORGE_FILE_BYTES } from "@/lib/github"
import { capReadme } from "@/lib/repo-readme"
import type { RepoRef } from "@/lib/repo-ref"
import { isRecord } from "@/lib/unknown"

/** The forge listings and file bodies this file reads. Parsed, not asserted, so a moved field fails here rather than as an empty file list. */
const TreeBody = z.object({
	tree: z.array(z.object({ path: z.string(), type: z.string() })).optional(),
	truncated: z.boolean().optional(),
})
const TreeEntryList = z.array(z.object({ path: z.string(), type: z.string() }))

/** What a forge said about a repo – everything the checks are built from. */
type Snapshot =
	| {
			kind: "ok"
			/** Lowercased, for matching. */
			paths: string[]
			/** The same files as the forge spells them, index for index – for links. */
			files: string[]
			readme: string | null
			/**
			 * The file list was cut short (GitHub stops at about 100,000 entries), so a file missing from `paths` may still be in the repo.
			 */
			truncated: boolean
			/**
			 * Which of the repo's `.json` files are a board or a schematic, by reading them (see DESIGN_JSON).
			 *
			 * A function rather than a list, because reading costs a request per file and only a kind that has found nothing by name ever asks – most repos never do, and a repo that does asks once and the answer is held for as long as the snapshot is.
			 */
			designs(): Promise<string[]>
	  }
	| { kind: "not-found" }
	| { kind: "unavailable"; why: string }

/** A snapshot the forge answered for, which is the only one the checks are built from. */
export type RepoSnapshot = Extract<Snapshot, { kind: "ok" }>

/**
 * How long one answer from a forge is reused for a repo.
 *
 * One hand-in asks several times: the project page, the submit sheet, and the submit itself, which re-checks rather than trusting the sheet. A minute is short enough that a maker who has just pushed waits at most that long to see it, and long enough to fold one hand-in into one fetch.
 */
const SNAPSHOT_TTL_MS = 60_000

/**
 * How long "could not check" is reused. Short, because it is usually a blip – the proxy failing for a second – and holding it for the full minute told makers GitHub was down long after it was back. A rate limit is not what this protects against: lib/github already refuses to call while one lasts.
 */
const UNAVAILABLE_TTL_MS = 10_000

/** A bound on memory for a burst of distinct repos; expired entries go first. */
const SNAPSHOT_CACHE_MAX = 500

/**
 * Per server process, keyed by `forge/completename` lowercased – forge names are case-insensitive, and two spellings of one repo should share one fetch. The value is the promise, not the result, so concurrent checks of the same repo (React's double mount in dev, a page and a sheet opening together) wait on one request instead of each starting their own.
 */
const snapshots = new Map<string, { at: number; ttl: number; value: Promise<Snapshot> }>()

export function snapshot(ref: RepoRef): Promise<Snapshot> {
	const key = `${ref.forge.id}/${ref.fullName}`.toLowerCase()
	const now = Date.now()
	const hit = snapshots.get(key)
	if (hit && now - hit.at < hit.ttl) return hit.value

	if (snapshots.size >= SNAPSHOT_CACHE_MAX) {
		for (const [k, v] of snapshots) if (now - v.at >= v.ttl) snapshots.delete(k)
		// Still full of live entries: drop the oldest. Map keeps insertion order.
		const oldest = snapshots.keys().next()
		if (snapshots.size >= SNAPSHOT_CACHE_MAX && !oldest.done) snapshots.delete(oldest.value)
	}

	// Never rejects. The promise is what the cache holds, so a rejected one would be handed to every check of this repo for the next minute – each of them a 500 – instead of the short-lived "could not check" it should be.
	const value = (async (): Promise<Snapshot> => {
		try {
			return await fetchSnapshot(ref)
		} catch (err) {
			// A forge error that says what went wrong (a listing cut short, say) is shown as it is. Only an unexpected one is reported as the forge not answering.
			if (err instanceof ForgeUnavailableError) return { kind: "unavailable", why: err.message }
			console.warn(`[repo-checks] ${ref.forge.id}/${ref.fullName} failed unexpectedly:`, err)
			return { kind: "unavailable", why: `${ref.forge.label} did not answer.` }
		}
	})()
	const entry = { at: now, ttl: SNAPSHOT_TTL_MS, value }
	snapshots.set(key, entry)
	// Settled, a failure is only kept briefly. Checked against the entry itself, so a newer fetch that has replaced it is left alone.
	void (async () => {
		const snap = await value
		if (snap.kind === "unavailable" && snapshots.get(key) === entry) entry.ttl = UNAVAILABLE_TTL_MS
	})()
	return value
}

/** Read the file list and README from whichever forge the repo lives on. */
function fetchSnapshot(ref: RepoRef): Promise<Snapshot> {
	return ref.forge.id === "gitlab" ? fetchGitLabSnapshot(ref) : fetchGitHubSnapshot(ref)
}

/**
 * Whether the forge reports this repo as public.
 *
 * A repo the server token can see but the world cannot must read as not-found: otherwise anyone can point a project at someone else's private repo and have the server read its file list and BOM contents back to them (the GitLab token is the likeliest one with such access). True means public, false means private or gone, null means the forge could not be asked.
 */
async function isPublicRepo(ref: RepoRef): Promise<boolean | null> {
	try {
		if (ref.forge.id === "gitlab") {
			const res = await forgeGet(ref.forge, `projects/${encodeURIComponent(ref.fullName)}`)
			if (res.status === 404) return false
			if (!res.ok) return null
			const body: unknown = await res.json()
			return isRecord(body) && body.visibility === "public"
		}
		const res = await forgeGet(ref.forge, `repos/${ref.fullName}`)
		if (res.status === 404) return false
		if (!res.ok) return null
		const body: unknown = await res.json()
		return isRecord(body) && body.private === false
	} catch (err) {
		if (err instanceof ForgeUnavailableError) return null
		console.warn(`[repo-checks] visibility check for ${ref.forge.id}/${ref.fullName} failed:`, err)
		return null
	}
}

/**
 * How many `.json` files one repo may have opened to find a design in them.
 *
 * Every one is a request, and a firmware repo carries its share of JSON, so only the plausible candidates are opened and only up to this many – shallowest first, which is where a design usually lands. Missing one is the mild end of this deal: the kind reads as not found and a reviewer opens the repo, rather than a design being wrongly credited.
 */
const DESIGN_JSON_MAX = 5

/** Directories no design is exported into, and the usual suspects in a JavaScript repo. Case-blind, like every other path test here. */
const DESIGN_JSON_SKIP =
	/(^|\/)(node_modules|dist|build|out|coverage|vendor|\.next|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)/i

/**
 * Which of the repo's `.json` files are a board or a schematic, by reading the plausible ones.
 *
 * Asked at most once per snapshot, whatever asks: a hand-in checks the same repo three times over, and the answer for all three is the same answer.
 */
function designFinder(ref: RepoRef, files: readonly string[]): () => Promise<string[]> {
	let answer: Promise<string[]> | null = null
	return () => (answer ??= findDesignJson(ref, files))
}

async function findDesignJson(ref: RepoRef, files: readonly string[]): Promise<string[]> {
	const candidates = files
		.filter(p => p.toLowerCase().endsWith(DESIGN_JSON.extension) && !DESIGN_JSON_SKIP.test(p))
		.toSorted((a, b) => a.split("/").length - b.split("/").length || a.length - b.length)
		.slice(0, DESIGN_JSON_MAX)
	if (candidates.length === 0) return []

	const texts = await Promise.all(
		candidates.map(path =>
			// A forge that will not serve one file is the same as that file being unreadable: the kind goes on not being found, which a reviewer looks at by hand rather than a blocked hand-in.
			readRepoFileAt(ref, path).catch(err => {
				console.warn(`[repo-checks] could not read ${ref.forge.id}/${ref.fullName}/${path}:`, err)
				return null
			}),
		),
	)

	const designs: string[] = []
	for (const [i, text] of texts.entries()) {
		const path = candidates[i]
		if (path && text && isDesignJson(text)) designs.push(path.toLowerCase())
	}
	return designs
}

/**
 * Whether a `.json` file says, in its opening, that it is a design.
 *
 * Only the opening is read: EasyEDA Standard puts the document type in `head`, Pro in the first record of the log, and either can be several megabytes of shape data after that. A file whose type is a number rather than a name is only believed when something else from the same editor is there too, since `"docType": "3"` on its own is a coincidence waiting to happen.
 */
function isDesignJson(text: string): boolean {
	const opening = text.slice(0, DESIGN_JSON.headerChars)
	const found = DESIGN_JSON.docType.exec(opening)
	if (!found?.[1]) return false
	const docType = found[1].toLowerCase()
	if (DESIGN_JSON.named.has(docType)) return true
	return DESIGN_JSON.numeric.has(docType) && DESIGN_JSON.fingerprint.test(opening)
}

/**
 * Two requests, side by side. The file list is read at HEAD – the default branch, whatever it is called – so there is no need to ask for the repo first just to learn the branch name, which is what used to make this three. The file list also answers whether the repo exists: 404 there means it does not, or is private, which to a reviewer is the same thing.
 */
async function fetchGitHubSnapshot(ref: RepoRef): Promise<Snapshot> {
	const { forge } = ref
	const base = `repos/${ref.fullName}`
	let treeRes: Response
	let readmeRes: Response
	try {
		;[treeRes, readmeRes] = await Promise.all([
			forgeGet(forge, `${base}/git/trees/HEAD?recursive=1`),
			forgeGet(forge, `${base}/readme`),
		])
	} catch (err) {
		return {
			kind: "unavailable",
			why: err instanceof ForgeUnavailableError ? err.message : `${forge.label} did not answer.`,
		}
	}

	if (treeRes.status === 404) return { kind: "not-found" }
	// 409 is an empty repo: no commits, so no tree. That is a real finding.
	if (!treeRes.ok && treeRes.status !== 409)
		return { kind: "unavailable", why: `${forge.label} returned an error (${treeRes.status}).` }

	// 404 is the only answer that means there is no README. Anything else is the forge failing to say, and blocking on that would tell the maker to add a README they already have.
	if (!readmeRes.ok && readmeRes.status !== 404)
		return { kind: "unavailable", why: `${forge.label} returned an error (${readmeRes.status}).` }

	// A repo the server token can see but the world cannot reads as not-found (see isPublicRepo): the file list and the BOM import below must never return a private repo's contents to whoever linked it.
	const visible = await isPublicRepo(ref)
	if (visible === false) return { kind: "not-found" }
	if (visible === null) return { kind: "unavailable", why: `${forge.label} did not answer.` }

	const body = TreeBody.parse(treeRes.ok ? await treeRes.json() : { tree: [], truncated: false })
	const files = (body.tree ?? []).filter(f => f.type === "blob").map(f => f.path)
	const paths = files.map(p => p.toLowerCase())

	let readme: string | null = null
	if (readmeRes.ok) {
		const r: unknown = await readmeRes.json()
		if (isRecord(r) && typeof r.content === "string" && r.encoding === "base64")
			readme = capReadme(Buffer.from(r.content, "base64").toString("utf8"))
	}

	return { designs: designFinder(ref, files), files, kind: "ok", paths, readme, truncated: body.truncated === true }
}

/**
 * GitLab's tree API, walked page by page.
 *
 * GitLab has no `truncated` flag and no README endpoint that finds the README for you, so this asks for the tree and then reads the README by the name it actually found. Both lists are paginated at 100, and a project with more files than one page would silently look emptier than it is – which, for a required-file check, means failing a maker who did the work. So the tree is walked until GitLab stops offering a next page.
 */
async function fetchGitLabSnapshot(ref: RepoRef): Promise<Snapshot> {
	const { forge } = ref
	const project = encodeURIComponent(ref.fullName)

	let first: Response
	try {
		first = await forgeGet(forge, `projects/${project}/repository/tree?ref=HEAD&recursive=true&per_page=100`)
	} catch (err) {
		return {
			kind: "unavailable",
			why: err instanceof ForgeUnavailableError ? err.message : `${forge.label} did not answer.`,
		}
	}
	if (first.status === 404) return { kind: "not-found" }
	if (!first.ok) return { kind: "unavailable", why: `${forge.label} returned an error (${first.status}).` }

	// As on GitHub above: a private repo the server token can see reads as not-found, so its file list is never returned to whoever linked it.
	const visible = await isPublicRepo(ref)
	if (visible === false) return { kind: "not-found" }
	if (visible === null) return { kind: "unavailable", why: `${forge.label} did not answer.` }

	const files: string[] = []
	// A generous ceiling: 100 pages of 100 is 10,000 files, which no hardware project is, and it stops a pathological repo looping here forever.
	const MAX_PAGES = 100
	let page = 1
	let res = first
	while (page <= MAX_PAGES) {
		const entries = TreeEntryList.parse(await res.json())
		for (const entry of entries) if (entry.type === "blob") files.push(entry.path)
		const next = res.headers.get("x-next-page")
		if (!next) break
		page = Number(next)
		if (!Number.isFinite(page) || page <= 0) break
		const more = await forgeGet(
			forge,
			`projects/${project}/repository/tree?ref=HEAD&recursive=true&per_page=100&page=${page}`,
		)
		// A later page that fails must not pass for the end of the tree: the walk would then look shorter than it is, and the file checks would act on a partial list.
		if (!more.ok) throw new ForgeUnavailableError("The repository's file list could not be read in full. Try again.")
		res = more
	}

	const paths = files.map(p => p.toLowerCase())
	const readme = await fetchGitLabReadme(forge, project, files)
	// GitLab lists the whole tree when asked to recurse, so a file absent from `paths` is genuinely absent – there is no "cut short" state to carry.
	return { designs: designFinder(ref, files), files, kind: "ok", paths, readme, truncated: false }
}

/**
 * The README's text, by the name the tree actually uses.
 *
 * GitHub has a `/readme` endpoint that finds it whatever it is called; GitLab does not, so the name is taken from the file list. A repo with several spellings (`README.md`, `readme.rst`) is read from the first that sorts, and only the common names are tried – this is a "has a README" check, not a search for any file that might be prose.
 */
const README_NAMES = new Set(["readme.md", "readme.markdown", "readme.rst", "readme.txt", "readme"])

async function fetchGitLabReadme(forge: Forge, project: string, files: readonly string[]): Promise<string | null> {
	// Root-level names first, then anything nested, so a docs/README does not shadow the project's own.
	const candidates = files
		.filter(f => README_NAMES.has((f.split("/").pop() ?? "").toLowerCase()))
		.toSorted((a, b) => a.split("/").length - b.split("/").length)
	const [name] = candidates
	if (!name) return null

	const res = await forgeGet(forge, `projects/${project}/repository/files/${encodeURIComponent(name)}/raw?ref=HEAD`, {
		maxBytes: MAX_FORGE_FILE_BYTES,
	})
	if (!res.ok) return null
	return capReadme(await res.text())
}

/** The same read, for a repo already resolved to a forge – so a caller holding a `RepoRef` does not resolve it twice. */
export async function readRepoFileAt(ref: RepoRef, path: string): Promise<string | null> {
	// GitLab takes the file path as one encoded value, slashes included, the way the README read above does; GitHub's contents API takes it as path segments, so each is encoded on its own. Both stop at MAX_FORGE_FILE_BYTES: GitHub's contents API omits `content` past a megabyte, and GitLab's raw endpoint would otherwise serve any size into memory.
	if (ref.forge.id === "gitlab") {
		const res = await forgeGet(
			ref.forge,
			`projects/${encodeURIComponent(ref.fullName)}/repository/files/${encodeURIComponent(path)}/raw?ref=HEAD`,
			{ maxBytes: MAX_FORGE_FILE_BYTES },
		)
		if (!res.ok) return null
		return res.text()
	}

	const encoded = path.split("/").map(encodeURIComponent).join("/")
	const res = await forgeGet(ref.forge, `repos/${ref.fullName}/contents/${encoded}?ref=HEAD`, {
		maxBytes: MAX_FORGE_FILE_BYTES * 2,
	})
	if (!res.ok) return null
	const body: unknown = await res.json().catch(() => null)
	// GitHub omits `content` for files over a megabyte and sets `encoding` to `none`; a BOM CSV is never one, so that is just unreadable.
	if (!isRecord(body) || typeof body.content !== "string" || body.encoding !== "base64") return null
	return Buffer.from(body.content, "base64").toString("utf8")
}
