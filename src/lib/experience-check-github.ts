import "server-only"
import { z } from "zod"
import { createSlot } from "@/lib/concurrency"
import { FORGES } from "@/lib/forge"
import { forgeGet } from "@/lib/github"
import { isSafeUrl } from "@/lib/safe-url"
import { jsonOrNull } from "@/lib/unknown"

/** What the experience check reads from GitHub (see lib/experience-check). */

const README_BYTES = 3072
const DATE_PATHS = 3
/** GitHub reads one server makes at once for these checks. Under `forgeGet`'s own cap, so a check's hundred-odd reads never hold up a maker's hand-in. */
const slot = createSlot(4)

export const FIRMWARE_SIGNALS = new Set(["Arduino", "PlatformIO", "Keyboard firmware", "G-code"])

export const FILE_SIGNALS: { [_: string]: RegExp } = {
	"3MF": /\.3mf$/i,
	Arduino: /\.ino$/i,
	"EAGLE or old KiCad": /\.(brd|sch)$/i,
	EasyEDA: /\.(epro|eprj)$|easyeda[^/]*\.json$/i,
	FreeCAD: /\.fcstd$/i,
	"Fusion 360": /\.(f3d|f3z)$/i,
	"G-code": /\.gcode$/i,
	Gerbers: /\.(gbr|gtl|gbl|gto|gbo|gts|gbs|gko|gm1)$|(^|\/)gerbers?(\/|[^/]*\.zip$)/i,
	"Keyboard firmware": /(^|\/)keymap\.(c|json)$|\.keymap$/i,
	KiCad: /\.kicad_(pcb|sch|pro|mod|sym)$/i,
	OpenSCAD: /\.scad$/i,
	PlatformIO: /(^|\/)platformio\.ini$/i,
	SolidWorks: /\.(sldprt|sldasm)$/i,
	STEP: /\.(step|stp)$/i,
	STL: /\.stl$/i,
}

export const AccountSchema = z.object({
	bio: z.string().nullish(),
	blog: z.string().nullish(),
	created_at: z.string().nullish(),
	login: z.string(),
	twitter_username: z.string().nullish(),
	type: z.string(),
})
export type Account = z.infer<typeof AccountSchema>
export const RepoSchema = z.object({
	archived: z.boolean().nullish(),
	created_at: z.string().nullish(),
	description: z.string().nullish(),
	fork: z.boolean().nullish(),
	full_name: z.string(),
	html_url: z.string(),
	language: z.string().nullish(),
	name: z.string(),
	pushed_at: z.string().nullish(),
	size: z.number().nullish(),
	topics: z.array(z.string()).nullish(),
})
export type Repo = z.infer<typeof RepoSchema>
const Tree = z.object({ tree: z.array(z.object({ path: z.string(), type: z.string() })).optional() })
const Readme = z.object({ content: z.string() })
const Social = z.array(z.object({ provider: z.string(), url: z.string() }))
const Commits = z.array(z.object({ commit: z.object({ author: z.object({ date: z.string() }).nullish() }) }))

/** One GitHub read, a few at a time. */
async function read(path: string): Promise<Response> {
	const release = await slot()
	try {
		return await forgeGet(FORGES.github, path)
	} finally {
		release()
	}
}

/** One GitHub read, parsed. Null for any answer GitHub gave that is not the shape asked for, 404 included. */
export async function gh<T>(path: string, schema: z.ZodType<T>): Promise<T | null> {
	const res = await read(path)
	if (!res.ok) return null
	const parsed = schema.safeParse(await jsonOrNull(res))
	return parsed.success ? parsed.data : null
}

/**
 * The repo's name now. A maker who renames their account or moves the repo leaves the old name on the project, and GitHub answers it with a redirect to the repo's id, while `users/<old login>` is a 404. Null when GitHub didn't answer with the repo.
 */
export async function currentRepoName(name: string): Promise<string | null> {
	const res = await read(`repos/${name}`)
	const body: unknown = await jsonOrNull(res)
	// A route that follows redirects answers with the repo itself; one that doesn't passes on the 301, whose body names the repo's id.
	const moved = res.status === 301 ? z.object({ url: z.string() }).safeParse(body) : null
	if (moved?.success) {
		const id = /\/repositories\/(\d+)$/.exec(moved.data.url)?.[1]
		return id ? ((await gh(`repositories/${id}`, RepoSchema))?.full_name ?? null) : null
	}
	if (!res.ok) return null
	const repo = RepoSchema.pick({ full_name: true }).safeParse(body)
	return repo.success ? repo.data.full_name : null
}

export const hardware = (path: string): boolean => Object.values(FILE_SIGNALS).some(pattern => pattern.test(path))
const design = (path: string): boolean =>
	Object.entries(FILE_SIGNALS).some(([label, pattern]) => !FIRMWARE_SIGNALS.has(label) && pattern.test(path))

export async function readTree(fullName: string): Promise<string[]> {
	const tree = await gh(`repos/${fullName}/git/trees/HEAD?recursive=1`, Tree)
	return (tree?.tree ?? []).filter(t => t.type === "blob").map(t => t.path)
}

/** The start of a repo's README, whatever it is called. */
export async function readmeStart(fullName: string, bytes = README_BYTES): Promise<string | null> {
	const data = await gh(`repos/${fullName}/readme`, Readme)
	if (!data) return null
	const text = Buffer.from(data.content, "base64").subarray(0, bytes).toString("utf8")
	return text.replaceAll(/\n{3,}/g, "\n\n").trim() || null
}

const firstCommits = new Map<string, string>()

/** The day of the oldest commit on the default branch that touches a path, read from the last page of a one-commit-a-page listing. Kept until the repo is pushed to again. */
async function firstCommitOn(repo: Repo, path: string): Promise<string | null> {
	const key = [repo.full_name, path, repo.pushed_at].join("\n")
	const known = firstCommits.get(key)
	if (known) return known
	const res = await read(`repos/${repo.full_name}/commits?per_page=1&path=${encodeURIComponent(path)}`)
	if (!res.ok) return null
	const last = /<https:\/\/api\.github\.com\/([^>]+)>;\s*rel="last"/.exec(res.headers.get("link") ?? "")?.[1]
	const commits = last ? await gh(last, Commits) : Commits.safeParse(await jsonOrNull(res)).data
	const on = commits?.[0]?.commit.author?.date.slice(0, 10)
	if (!on) return null
	if (firstCommits.size >= 5000) firstCommits.clear()
	firstCommits.set(key, on)
	return on
}

/** The first commit to touch the folders (or root files) holding most of a repo's design files, or its firmware when it has no design files. */
export async function hardwareSince(repo: Repo, paths: string[]): Promise<string | null> {
	const designs = paths.filter(design)
	const roots = new Map<string, number>()
	for (const path of designs.length > 0 ? designs : paths.filter(hardware)) {
		const root = path.split("/")[0] ?? path
		roots.set(root, (roots.get(root) ?? 0) + 1)
	}
	const top = [...roots].toSorted((a, b) => b[1] - a[1]).slice(0, DATE_PATHS)
	const dates = await Promise.all(top.map(([root]) => firstCommitOn(repo, root)))
	return dates.filter(on => on !== null).toSorted()[0] ?? null
}

const linkKey = (url: string): string => url.toLowerCase().replace(/\/$/, "")

const LINK_LABELS: { [_: string]: string } = { linkedin: "LinkedIn", npm: "npm", youtube: "YouTube" }

/** The links on the maker's GitHub profile. Shown, never opened. */
export async function profileLinks(account: Account): Promise<{ label: string; url: string }[]> {
	const social = (await gh(`users/${account.login}/social_accounts`, Social)) ?? []
	const blog = account.blog?.trim()
	const links = [
		...(blog ? [{ label: "Website", url: /^https?:\/\//i.test(blog) ? blog : `https://${blog}` }] : []),
		...(account.twitter_username ? [{ label: "X", url: `https://x.com/${account.twitter_username}` }] : []),
		...social.map(({ provider, url }) => ({
			label:
				provider === "generic"
					? (URL.parse(url)?.hostname.replace(/^www\./, "") ?? "Link")
					: (LINK_LABELS[provider] ?? provider.charAt(0).toUpperCase() + provider.slice(1)),
			url,
		})),
	].filter(link => isSafeUrl(link.url))
	return links.filter((link, i) => links.findIndex(other => linkKey(other.url) === linkKey(link.url)) === i)
}
