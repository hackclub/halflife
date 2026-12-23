import { expect, test } from "bun:test"
import { RepoFiles } from "@/lib/review-platform/repo-files"

/** A repository with one full page of history and a second page that fails until `up`. */
class FlakyRepo extends RepoFiles {
	up = false

	protected override fetchMetadata(): Promise<{ branch: string; private: boolean }> {
		return Promise.resolve({ branch: "main", private: false })
	}

	protected override fetchHead(): Promise<string> {
		return Promise.resolve("a".repeat(40))
	}

	protected override fetchCommits(_sha: string, page: number): Promise<unknown[] | null> {
		const commit = {
			commit: { author: { date: "2026-12-01T00:00:00Z", name: "A" }, message: "m" },
			sha: "b".repeat(40),
		}
		if (page === 1) return Promise.resolve(Array.from({ length: this.commitPage }, () => commit))
		return Promise.resolve(this.up ? [commit] : null)
	}
}

test("a history cut short by a failed page is shown but not kept", async () => {
	const repo = new FlakyRepo("maker/flaky")
	const since = new Date("2026-01-01T00:00:00Z")
	const short = await repo.commits(since)
	expect(short?.complete).toBe(false)
	expect(short?.commits).toHaveLength(100)

	repo.up = true
	const full = await repo.commits(since)
	expect(full?.complete).toBe(true)
	expect(full?.commits).toHaveLength(101)
})
