import type { FileSource, HurtFile } from '../../types'
import { detectEda } from '../../core/eda'
import { readDesign, type DesignFile } from '../../pcb/load'
import type { EagleDesign } from '../../pcb/formats/eagle'

const MAX_BYTES = 64 * 1024 * 1024
// Bumped when the Eagle reader changes what it makes, so cached designs are read again.
const READER = 2
const COMPANION: Record<string, string> = { brd: 'sch', sch: 'brd' }

export type { EagleDesign, EagleInfo, EaglePart } from '../../pcb/formats/eagle'

// The board beside a schematic, or the schematic beside a board, with the same name.
function companion(source: FileSource, file: HurtFile) {
  const ext = COMPANION[file.ext.toLowerCase()]
  if (!ext) return null
  const base = file.path.slice(0, file.path.length - file.ext.length)
  for (const candidate of [ext, ext.toUpperCase()]) {
    const found = source.byPath.get(base + candidate)
    if (found && found.size <= MAX_BYTES) return found
  }
  return null
}

async function readEagleFile(source: FileSource, file: HurtFile, signal?: AbortSignal): Promise<DesignFile | null> {
  const bytes = await source.read(file.path, { signal })
  if (detectEda(new Uint8Array(bytes, 0, Math.min(4096, bytes.byteLength)), file.ext) !== 'eagle') return null
  return { name: file.name, bytes }
}

export async function loadEagle(
  source: FileSource,
  file: HurtFile,
  options: { signal?: AbortSignal; onProgress?: (message: string) => void } = {},
) {
  if (file.size > MAX_BYTES) throw new Error('This Eagle file is too large to draw in the browser.')
  const other = companion(source, file)
  const key = `${READER}|${source.id}|${file.path}${other ? `|${other.path}` : ''}`
  const design = await readDesign(
    'eagle',
    key,
    async () => {
      const main = await readEagleFile(source, file, options.signal)
      if (!main) throw new Error('This is not an Eagle XML file.')
      const extra = other ? await readEagleFile(source, other, options.signal).catch(() => null) : null
      return extra ? [main, extra] : [main]
    },
    { title: file.name, signal: options.signal, onProgress: options.onProgress },
  )
  return design as EagleDesign
}
