import { imageSources } from "@/lib/markdown"
import { keyFromStoredReference, parseObjectKey } from "@/lib/uploads/referenced"

const IMAGE_NAME = /\.(png|jpe?g|webp|gif)$/i

/**
 * The bucket keys of the images a journal entry names, from its Markdown body and its attached media.
 *
 * Only our own `sessions/<userId>/<name>` uploads are returned: an external picture is not ours to call missing, and a legacy-prefixed key was never served through the journal upload path in this incident.
 */
export function reviewImageKeys(content: string | null, mediaKeys: readonly string[], origin: string): string[] {
	const keys = new Set<string>()
	for (const source of imageSources(content ?? "")) {
		const key = keyFromStoredReference(source, origin)
		const parts = key === null ? null : parseObjectKey(key)
		if (key !== null && parts?.folder === "sessions") keys.add(key)
	}
	for (const key of mediaKeys) {
		const parts = parseObjectKey(key)
		if (parts?.folder === "sessions" && IMAGE_NAME.test(parts.name)) keys.add(key)
	}
	return [...keys]
}
