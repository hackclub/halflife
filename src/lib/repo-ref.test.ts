import { describe, expect, test } from "bun:test"
import { FORGES } from "@/lib/forge"
import { parseRepoRef, repoRefFromLink, repoRefToUrl } from "@/lib/repo-ref"

describe("parseRepoRef", () => {
	test("a full GitHub URL, with or without scheme, www or a .git suffix", () => {
		const expected = { forge: FORGES.github, fullName: "owner/repo", ownerPath: "owner", repo: "repo" }
		expect(parseRepoRef("https://github.com/owner/repo")).toEqual(expected)
		expect(parseRepoRef("github.com/owner/repo")).toEqual(expected)
		expect(parseRepoRef("www.github.com/owner/repo")).toEqual(expected)
		expect(parseRepoRef("https://github.com/owner/repo.git")).toEqual(expected)
		expect(parseRepoRef("https://github.com/owner/repo/")).toEqual(expected)
		expect(parseRepoRef("  https://github.com/owner/repo  ")).toEqual(expected)
	})

	test("GitLab keeps nested groups whole, GitHub refuses the extra segment", () => {
		expect(parseRepoRef("https://gitlab.com/group/sub/repo")).toEqual({
			forge: FORGES.gitlab,
			fullName: "group/sub/repo",
			ownerPath: "group/sub",
			repo: "repo",
		})
		expect(parseRepoRef("https://gitlab.com/group/repo")).toEqual({
			forge: FORGES.gitlab,
			fullName: "group/repo",
			ownerPath: "group",
			repo: "repo",
		})
		expect(parseRepoRef("https://github.com/group/sub/repo")).toBeNull()
	})

	test("a bare slug needs the caller to name its forge", () => {
		expect(parseRepoRef("owner/repo")).toBeNull()
		expect(parseRepoRef("owner/repo", { forge: FORGES.github })).toEqual({
			forge: FORGES.github,
			fullName: "owner/repo",
			ownerPath: "owner",
			repo: "repo",
		})
		expect(parseRepoRef("group/sub/repo", { forge: FORGES.gitlab })?.ownerPath).toBe("group/sub")
		expect(parseRepoRef("group/sub/repo", { forge: FORGES.github })).toBeNull()
	})

	test("hosts outside the configured forges, short paths and blanks refuse", () => {
		expect(parseRepoRef("https://codeberg.org/owner/repo")).toBeNull()
		expect(parseRepoRef("https://github.com/owner")).toBeNull()
		expect(parseRepoRef("https://github.com/owner/.git")).toBeNull()
		expect(parseRepoRef("")).toBeNull()
		expect(parseRepoRef("   ")).toBeNull()
	})

	test("path traversal cannot smuggle segments into a repo path", () => {
		// Encoded slashes stay encoded in the segment, where the segment check refuses them.
		expect(parseRepoRef("https://github.com/a/..%2f..%2fadmin")).toBeNull()
		// A bare slug carries its dots literally, and `.` / `..` are path steps, not names.
		expect(parseRepoRef("owner/..", { forge: FORGES.github })).toBeNull()
		expect(parseRepoRef("a/./repo", { forge: FORGES.gitlab })).toBeNull()
		// Anything outside the segment alphabet refuses too.
		expect(parseRepoRef("ow ner/repo", { forge: FORGES.github })).toBeNull()
	})
})

describe("repoRefToUrl / repoRefFromLink", () => {
	test("a ref renders back to its canonical forge URL", () => {
		expect(repoRefToUrl({ forge: FORGES.github, fullName: "owner/repo", ownerPath: "owner", repo: "repo" })).toBe(
			"https://github.com/owner/repo",
		)
		expect(
			repoRefToUrl({ forge: FORGES.gitlab, fullName: "group/sub/repo", ownerPath: "group/sub", repo: "repo" }),
		).toBe("https://gitlab.com/group/sub/repo")
	})

	test("a stored link resolves only when it is a forge we can act on", () => {
		expect(repoRefFromLink(null)).toBeNull()
		expect(repoRefFromLink(undefined)).toBeNull()
		expect(repoRefFromLink("")).toBeNull()
		expect(repoRefFromLink("https://codeberg.org/owner/repo")).toBeNull()
		expect(repoRefFromLink("https://github.com/owner/repo")?.fullName).toBe("owner/repo")
	})
})
