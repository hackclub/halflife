import { decodeText } from './text'
import type { FileSource } from '../types'

export interface OnshapeLink {
  url: string
  label: string | null
}

const LINK =
  /(?:\[([^\]\n]*)\]\(\s*<?)?(https?:\/\/(?:[a-z0-9-]+\.)*onshape\.com\/documents\/([0-9a-f]{24})(?:\/[wvm]\/[0-9a-f]{24})?(?:\/e\/([0-9a-f]{24}))?[^\s)\]>"'<`]*)/gi
const MAX_README_BYTES = 1024 * 1024

export function onshapeLinks(markdown: string): OnshapeLink[] {
  const links = new Map<string, OnshapeLink>()
  for (const [, text, raw, document, element] of markdown.matchAll(LINK)) {
    const key = `${document}/${element ?? ''}`
    const name = text?.replace(/[*_`]/g, '').trim()
    const label = name && !/^https?:\/\//i.test(name) ? name : null
    if (links.get(key)?.label || (links.has(key) && !label)) continue
    const url = new URL(raw.replace(/[.,;:!?]+$/, ''))
    url.protocol = 'https:'
    links.set(key, { url: url.href, label })
  }
  return [...links.values()]
}

export async function readmeOnshapeLinks(source: FileSource, paths: string[], signal: AbortSignal) {
  const texts = await Promise.all(
    paths
      .filter((path) => (source.byPath.get(path)?.size ?? 0) <= MAX_README_BYTES)
      .map((path) =>
        source.read(path, { signal }).then(
          (bytes) => decodeText(bytes).text,
          () => '',
        ),
      ),
  )
  const seen = new Set<string>()
  return texts.flatMap(onshapeLinks).filter((link) => !seen.has(link.url) && seen.add(link.url))
}
