import { isUploadFolder, type UploadFolder } from "@/lib/uploads/folders"

/** The parts of a key this app mints: `<folder>/<userId>/<name>.<ext>`. */
export interface ObjectKeyParts {
	folder: UploadFolder
	name: string
	userId: string
}

/** Parse a key in the shape the app mints, or null for anything else (an external URL, a nested path, an unknown folder). */
export function parseObjectKey(key: string): ObjectKeyParts | null {
	const segments = key.split("/")
	if (segments.length !== 3) return null
	const [folder, userId, name] = segments
	if (!folder || !userId || !name || !isUploadFolder(folder)) return null
	return { folder, name, userId }
}

/** The SHA-256 a picture's key is named after, when it carries one. */
export function contentHashFromName(name: string): string | null {
	const match = /^([0-9a-f]{64})(?:\.[^.]+)?$/i.exec(name)
	return match?.[1]?.toLowerCase() ?? null
}

function escapeRegExp(text: string): string {
	return text.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
}

/**
 * The bucket key a stored reference names, or null when it names something outside our bucket.
 *
 * Most rows store a bare key; journals store full Markdown URLs and shop items store the public URL. An absolute URL on another host is somebody else's asset and is left alone.
 */
export function keyFromStoredReference(raw: string | null | undefined, origin: string): string | null {
	const value = raw?.trim() ?? ""
	if (value === "") return null
	const base = origin.replace(/\/+$/, "")
	if (/^https?:\/\//i.test(value)) {
		if (!value.startsWith(`${base}/`)) return null
		const key = value.slice(base.length + 1).split(/[?#]/, 1)[0] ?? ""
		return key === "" ? null : key
	}
	return value
}

/** Every distinct bucket key named by a URL on our public origin inside a journal's Markdown. */
export function keysInMarkdown(content: string, origin: string): string[] {
	const base = origin.replace(/\/+$/, "")
	const pattern = new RegExp(`${escapeRegExp(base)}/[^\\s)"'<>\\]]+`, "g")
	const keys = new Set<string>()
	for (const match of content.match(pattern) ?? []) {
		const key = keyFromStoredReference(match, base)
		if (key !== null) keys.add(key)
	}
	return [...keys]
}
