export interface JournalImageReplacement {
	content: string
	replaced: number
}

/**
 * Swap one Markdown image destination for its replacement, leaving every other word and image untouched.
 *
 * Both sources are matched against the raw `[alt](destination)` token, so a replacement can only ever rewrite the exact broken image the caller named; a URL that appears in prose or as a link is not touched.
 */
export function replaceJournalImageUrl(content: string, oldSrc: string, newSrc: string): JournalImageReplacement {
	let replaced = 0
	const needle = oldSrc.trim()
	const next = content.replaceAll(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (whole, alt: string, destination: string) => {
		if (destination.trim() !== needle) return whole
		replaced += 1
		return `![${alt}](${newSrc})`
	})
	return { content: next, replaced }
}
