/**
 * Markdown or HTML images. Global so the README can be counted as well as tested.
 *
 * The destination and the HTML tag both allow line breaks. Makers write images by hand, and a long
 * path often ends up split from its closing bracket (`![board](assets/board.png` then `)` on the next
 * line) or an `<img>` tag is spread over several lines. GitHub still renders those, so the check has
 * to count them too rather than telling a maker their README has no photos.
 */
const README_IMAGE =
	/!\[[^\]\n]{0,1000}\]\([^)]{0,2000}\)|!\[[^\]\n]{0,1000}\]\[[^\]\n]{0,1000}\]|<img\b[^>]{0,5000}>/gi

/**
 * Longest README kept from a forge: 256 KB.
 *
 * Bounds the snapshot cache against a pathological repo. Checks only scan the first 64 KB (see README_SCAN_LIMIT), so nothing they can pass on is lost.
 */
const README_KEEP_LIMIT = 256 * 1024

export function capReadme(readme: string): string {
	return readme.length > README_KEEP_LIMIT ? readme.slice(0, README_KEEP_LIMIT) : readme
}

/**
 * Longest README slice any check runs a regex over: 64 KB.
 *
 * The image regex takes quadratic time on inputs like `![![![…`, and a participant can point their project at any repo – so one /preflight call with such a README would stop that server for minutes. A 64 KB prefix still answers every check (200 chars, 3 lines, 2 images), and anything longer is already a pass on length.
 */
const README_SCAN_LIMIT = 64 * 1024

export function scannableReadme(readme: string): string {
	return readme.length > README_SCAN_LIMIT ? readme.slice(0, README_SCAN_LIMIT) : readme
}

/** How many images the README embeds. */
export function readmeImageCount(readme: string): number {
	return [...scannableReadme(readme).matchAll(README_IMAGE)].length
}

/** A schematic named in an image's alt text or path. `sch` on its own is the usual file name. */
const SCHEMATIC_WORD = /schem|\bsch\b/i

/**
 * Whether any image the README embeds names a schematic in its alt text or its path.
 *
 * A word match, not a picture check: it reads what the image is called, so a schematic under a file name like `board.png` with no caption is not seen. The check says exactly that when it fails, rather than claiming there is no schematic.
 */
export function readmeSchematicImage(readme: string): boolean {
	const text = scannableReadme(readme)
	const images = [...text.matchAll(README_IMAGE)].map(match => match[0])
	if (images.some(image => SCHEMATIC_WORD.test(image))) return true
	// A reference-style image keeps its path in a definition elsewhere, so the definition it points at is read too.
	const referenced = new Set(
		images.flatMap(image => {
			const label = /\]\[([^\]\n]+)\]$/.exec(image)?.[1]
			return label ? [label.toLowerCase()] : []
		}),
	)
	return [...text.matchAll(/^\s{0,3}\[([^\]\n]+)\]:\s*(\S+)/gm)].some(definition => {
		const [, label = "", url = ""] = definition
		return referenced.has(label.toLowerCase()) && SCHEMATIC_WORD.test(`${label} ${url}`)
	})
}

/** The README's prose, with images and the whitespace they leave behind removed. */
export function readmeText(readme: string): string {
	return scannableReadme(readme).replaceAll(README_IMAGE, " ").replaceAll(/\s+/g, " ").trim()
}

/**
 * How many lines of writing the README has.
 *
 * Counted from the text that is left once images come out, so a line holding only a picture is not a line of writing. Blank lines do not count either; the floor is about how the README reads, not how it is spaced.
 */
export function readmeLineCount(readme: string): number {
	return scannableReadme(readme)
		.replaceAll(README_IMAGE, "")
		.split(/\r?\n/)
		.filter(line => line.trim().length > 0).length
}

/** Badges and other vector art, which are never a photo of the project. */
const NOT_A_PHOTO = /\.svg(?:$|[?#])|shields\.io|badgen\.net|badge/i

/**
 * Where each image the README embeds points, in order, as written: inline Markdown, `<img src>`, and reference-style images through their definitions. Badges are left out.
 */
export function readmeImageSources(readme: string): string[] {
	const text = scannableReadme(readme)
	const definitions = new Map(
		[...text.matchAll(/^\s{0,3}\[([^\]\n]+)\]:\s*<?([^\s>]+)>?/gm)].map(([, label = "", url = ""]) => [
			label.toLowerCase(),
			url,
		]),
	)
	const sources = [...text.matchAll(README_IMAGE)].flatMap(([image]) => {
		const inline = /\]\(\s*<?([^\s)>]+)/.exec(image)?.[1]
		if (inline) return [inline]
		const html = /\bsrc\s*=\s*["']?([^"'\s>]+)/i.exec(image)?.[1]
		if (html) return [html]
		const label = /\]\[([^\]\n]+)\]$/.exec(image)?.[1]
		const referenced = label ? definitions.get(label.toLowerCase()) : undefined
		return referenced ? [referenced] : []
	})
	return sources.filter(source => !NOT_A_PHOTO.test(source))
}
