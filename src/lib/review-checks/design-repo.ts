import "server-only"
import { join } from "node:path"
import { command } from "@/lib/review-checks/command"
import { repoFileUrl, reviewRepoFrom } from "@/lib/review-platform/repo"
import { repoFilesFor } from "@/lib/review-platform/repo-files"
import { preview } from "@/lib/text"

const CLONE_TIMEOUT_MS = 120_000
const GIT_TIMEOUT_MS = 30_000
const FETCH_TIMEOUT_MS = 30_000
const GIT_ENV = Object.freeze({
	GIT_ALLOW_PROTOCOL: "https",
	GIT_CONFIG_GLOBAL: "/dev/null",
	GIT_CONFIG_NOSYSTEM: "1",
	GIT_TERMINAL_PROMPT: "0",
})

export interface RepoCommit {
	/** The author's own time, `YYYY-MM-DD HH:MM`. */
	at: string
	date: string
	files: string[]
	message: string
}

/** Read a body until `bytes` have arrived, then hang up. */
async function readStart(res: Response, bytes: number): Promise<Buffer> {
	const chunks: Uint8Array[] = []
	let total = 0
	const reader = res.body?.getReader()
	if (!reader) return Buffer.alloc(0)
	while (total < bytes) {
		const { done, value } = await reader.read()
		if (done) break
		chunks.push(value)
		total += value.byteLength
	}
	await reader.cancel().catch(() => undefined)
	return Buffer.concat(chunks).subarray(0, bytes)
}

/**
 * A maker's public repository as it stood at the approval: its files, their contents and its history.
 *
 * Cloned without file contents and without any of our credentials, so a private repository can't be read into a prompt; a file's bytes are fetched one at a time from the forge.
 */
export class DesignRepo {
	private constructor(
		readonly repo: string,
		readonly sha: string,
		readonly paths: readonly string[],
		private readonly dir: string,
	) {}

	/** `private` when it isn't public, and null when the link isn't a repository. Throws when it can't be read at all. */
	static async open(link: string | null, at: Date, dir: string): Promise<DesignRepo | "private" | null> {
		const repo = reviewRepoFrom(link)
		if (!repo) return null
		const clone = join(dir, "repo.git")
		const url = `https://${repo.split("/")[0]?.includes(".") ? "" : "github.com/"}${repo}.git`
		try {
			await command(
				"git",
				["-c", "credential.helper=", "clone", "--bare", "--quiet", "--filter=blob:none", "--", url, clone],
				{ env: GIT_ENV, timeoutMs: CLONE_TIMEOUT_MS },
			)
		} catch (err) {
			if ((await repoFilesFor(repo).isPublic()) === false) return "private"
			throw new Error("The repo couldn't be read. It may be private, deleted or empty", { cause: err })
		}
		const git = (...args: string[]): Promise<string> =>
			command("git", ["-C", clone, "-c", "core.quotepath=off", ...args], { env: GIT_ENV, timeoutMs: GIT_TIMEOUT_MS })
		const before = (await git("rev-list", "-1", `--before=${at.toISOString()}`, "HEAD")).trim()
		// History rewritten since the approval has no commit from before it, so the oldest reading left is the current one.
		const sha = before || (await git("rev-parse", "HEAD")).trim()
		const paths = (await git("ls-tree", "-r", "-z", "--name-only", sha)).split("\0").filter(Boolean)
		return new DesignRepo(repo, sha, paths, clone)
	}

	/** The first `bytes` of a file and its whole size, or null when the forge has none to give. */
	async read(path: string, bytes: number): Promise<{ size: number; text: string } | null> {
		const res = await fetch(repoFileUrl(this.repo, this.sha, path), {
			// Unencoded, so the range is of the file itself.
			headers: { "Accept-Encoding": "identity", Range: `bytes=0-${bytes - 1}` },
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
		})
		if (!res.ok) {
			await res.body?.cancel()
			return null
		}
		const start = await readStart(res, bytes)
		const whole = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "")?.[1] ?? res.headers.get("content-length")
		return { size: Math.max(Number(whole) || 0, start.byteLength), text: start.toString("utf8") }
	}

	/** Every commit on any branch with the files it touched, oldest first. */
	async commits(): Promise<RepoCommit[]> {
		const log = await command(
			"git",
			[
				"-C",
				this.dir,
				"-c",
				"core.quotepath=off",
				"log",
				"--all",
				"--no-merges",
				"--format=%x1e%aI%x1f%s",
				"--name-only",
				"--no-renames",
			],
			{ env: GIT_ENV, timeoutMs: GIT_TIMEOUT_MS },
		)
		return log
			.split("\u001E")
			.slice(1)
			.flatMap(chunk => {
				const [head = "", ...files] = chunk.trim().split("\n")
				const [at = "", message = ""] = head.split("\u001F")
				if (!/^\d{4}-\d{2}-\d{2}T/.test(at)) return []
				return [
					{
						at: at.slice(0, 16).replace("T", " "),
						date: at.slice(0, 10),
						files: files.filter(Boolean),
						message: preview(message, 80),
					},
				]
			})
			.toSorted((a, b) => a.at.localeCompare(b.at))
	}
}
