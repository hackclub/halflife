/**
 * Text shaping shared by the surfaces that show an excerpt.
 */

/**
 * A stable key from a display name: lowercased, accents folded away, runs of anything else as one hyphen.
 *
 * `fallback` is the key when nothing usable remains (a name of pure punctuation), spelled per caller:
 * a merchant with no slug is still a "merchant", a vendor a "vendor".
 */
export function slugify(name: string, fallback: string): string {
	const slug = name
		.normalize("NFKD")
		.replaceAll(/[̀-ͯ]/g, "")
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-+|-+$/g, "")
	return slug || fallback
}

/** One line, cut to `max` characters with an ellipsis. */
export function preview(text: string, max = 90): string {
	const flat = text.replaceAll(/\s+/g, " ").trim()
	return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat
}

/**
 * Escape a literal so it matches itself inside a SQL `LIKE` pattern.
 *
 * Backslash is PostgreSQL's default LIKE escape.
 */
export function escapeLikePattern(value: string): string {
	return value.replaceAll(/[\\%_]/g, String.raw`\$&`)
}

/**
 * A Prisma 7 `contains` filter as a Prisma 8 `ilike` pattern.
 *
 * Prisma 7 escaped the LIKE wildcards in the search text; Prisma 8 takes the pattern as written, so a `%` or `_` in a name would otherwise match anything.
 */
export function containsPattern(value: string): string {
	return `%${escapeLikePattern(value)}%`
}
