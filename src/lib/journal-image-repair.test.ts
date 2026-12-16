import { describe, expect, test } from "bun:test"
import { replaceJournalImageUrl } from "@/lib/journal-image-repair"

describe("replaceJournalImageUrl", () => {
	const oldSrc = "https://assets.test/sessions/user-1/old.png"
	const newSrc = "https://assets.test/sessions/user-1/new.png"

	test("replaces only the named Markdown image and keeps its alt text", () => {
		const content = [
			"![Before](https://assets.test/sessions/user-1/other.png)",
			"![Front of the board](https://assets.test/sessions/user-1/old.png)",
			`[a plain link](${oldSrc})`,
		].join("\n")
		expect(replaceJournalImageUrl(content, oldSrc, newSrc)).toEqual({
			content: [
				"![Before](https://assets.test/sessions/user-1/other.png)",
				`![Front of the board](${newSrc})`,
				`[a plain link](${oldSrc})`,
			].join("\n"),
			replaced: 1,
		})
	})

	test("replaces the same missing image everywhere it appears and reports when it is absent", () => {
		const content = `![a](${oldSrc})\n\n![b](${oldSrc})`
		expect(replaceJournalImageUrl(content, oldSrc, newSrc)).toEqual({
			content: `![a](${newSrc})\n\n![b](${newSrc})`,
			replaced: 2,
		})
		expect(replaceJournalImageUrl("nothing here", oldSrc, newSrc)).toEqual({ content: "nothing here", replaced: 0 })
	})
})
