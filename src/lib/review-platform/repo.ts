/**
 * `owner/name` for a GitHub repository link, or null for anything else.
 *
 * Shared by the server (which decides what the viewer may open) and the client (which labels the link), so it stays free of server-only imports. The review file viewer also opens GitLab.com and Codeberg: see `reviewRepoFrom`.
 */
const REPO = /^[A-Za-z0-9-]+\/(?!\.\.?$)[A-Za-z0-9._-]+$/

export const isGithubRepo = (repo: string): boolean => REPO.test(repo)

export function githubRepoFrom(link: string | null | undefined): string | null {
	const raw = link?.trim()
	if (!raw) return null
	let url: URL
	try {
		url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
	} catch {
		return null
	}
	if (!/^(www\.)?github\.com$/i.test(url.hostname)) return null
	const [owner, name] = url.pathname.split("/").filter(Boolean)
	if (!owner || !name) return null
	const repo = `${owner}/${name.replace(/\.git$/i, "")}`
	return isGithubRepo(repo) ? repo : null
}

const GITLAB = "gitlab.com"
const CODEBERG = "codeberg.org"
const GITLAB_SEGMENT = /^(?!\.\.?$)[A-Za-z0-9_.][A-Za-z0-9_.-]*$/
const GITLAB_MAX_DEPTH = 21
const CODEBERG_NAME = /^(?!\.\.?$)(?!-$)[A-Za-z0-9_.-]+$/

/**
 * A repository the review file viewer can open, the way Fabricate names it: `owner/name` on GitHub, and any other host leading with its domain – `gitlab.com/group/subgroup/project` or `codeberg.org/owner/name`.
 */
export function isReviewRepo(repo: string): boolean {
	const [host, ...path] = repo.split("/")
	if (host === GITLAB)
		return path.length >= 2 && path.length <= GITLAB_MAX_DEPTH && path.every(part => GITLAB_SEGMENT.test(part))
	if (host === CODEBERG) return path.length === 2 && path.every(part => CODEBERG_NAME.test(part))
	return isGithubRepo(repo)
}

/** The repository a project's link points at, for the review file viewer: GitHub, GitLab.com or Codeberg, or null for anything else. */
export function reviewRepoFrom(link: string | null | undefined): string | null {
	const github = githubRepoFrom(link)
	if (github) return github
	const raw = link?.trim()
	if (!raw) return null
	let url: URL
	try {
		url = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`)
	} catch {
		return null
	}
	if (url.port || url.username || url.password) return null
	const host = url.hostname.toLowerCase().replace(/^www\./, "")
	let parts: string[]
	try {
		parts = url.pathname.split("/").filter(Boolean).map(decodeURIComponent)
	} catch {
		return null
	}
	if (host === GITLAB) {
		const dash = parts.indexOf("-")
		const path = dash === -1 ? parts : parts.slice(0, dash)
		const last = path.at(-1)
		if (last) path[path.length - 1] = last.replace(/\.git$/i, "")
		const repo = `${GITLAB}/${path.join("/")}`
		return isReviewRepo(repo) ? repo : null
	}
	if (host === CODEBERG) {
		const [owner, name] = parts
		if (!owner || !name) return null
		const repo = `${CODEBERG}/${owner}/${name.replace(/\.git$/i, "")}`
		return isReviewRepo(repo) ? repo : null
	}
	return null
}

/** The site a review repository lives on, for messages. */
export function repoSite(repo: string): "GitHub" | "GitLab" | "Codeberg" {
	const [host] = repo.split("/")
	return host === GITLAB ? "GitLab" : host === CODEBERG ? "Codeberg" : "GitHub"
}

const encodePath = (path: string): string => path.split("/").map(encodeURIComponent).join("/")

/** Where the browser reads a file's bytes at a commit – `lfs` for a Git LFS object – matching the file viewer's own hurt/core/hosts.ts, so offline packs keep each file under the address the viewer asks for. */
export function repoFileUrl(repo: string, sha: string, path: string, lfs = false): string {
	const [host, ...rest] = repo.split("/")
	const project = rest.join("/")
	if (host === GITLAB) {
		const raw = `https://${GITLAB}/api/v4/projects/${encodeURIComponent(project)}/repository/files/${encodeURIComponent(path)}/raw?ref=${encodeURIComponent(sha)}`
		return lfs ? `${raw}&lfs=true` : raw
	}
	if (host === CODEBERG)
		return `https://${CODEBERG}/api/v1/repos/${project}/${lfs ? "media" : "raw"}/${sha}/${encodePath(path)}`
	return lfs
		? `https://media.githubusercontent.com/media/${repo}/${sha}/${encodePath(path)}`
		: `https://raw.githubusercontent.com/${repo}/${sha}/${encodePath(path)}`
}
