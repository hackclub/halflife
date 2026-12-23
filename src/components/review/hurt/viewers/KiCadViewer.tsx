import { useState } from 'react'
import type { FileSource, HurtFile, ViewerProps } from '../types'
import { useLoad } from '../core/useLoad'
import { formatBytes } from '../core/format'
import { resolvePath } from '../core/source'
import { decodeText } from '../core/text'
import { Failure, Gate, TextToggle, Toolbar } from '../ui/parts'
import TextViewer from './TextViewer'
import KiCadChecks from './KiCadChecks'
import PcbViewer, { type DesignFocus, type DesignMarkers } from '../pcb/PcbViewer'
import { readDesign } from '../pcb/load'
import { useEscape } from '../ui/useEscape'

const SHEET_FILE = /\(property\s+"Sheet\s?file"\s+"([^"]+)"/g
const LEGACY_SHEET_FILE = /^F1\s+"([^"]+)"/gm
const LEGACY_SCHEMATIC = /^\s*EESchema Schematic File/
const BOARD_CONTENT = /\((footprint|module|segment|arc|via|zone|gr_\w+)\s/

interface Bundle {
  sources: { name: string; text: string }[]
  missing: boolean
}

function isDesign(name: string, text: string) {
  if (name.endsWith('.sch')) return LEGACY_SCHEMATIC.test(text)
  return /\.kicad_(sch|pcb)$/.test(name) ? text.trimStart().startsWith('(') : isJson(text)
}

function isJson(text: string) {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

async function collect(source: FileSource, file: HurtFile, signal: AbortSignal): Promise<Bundle> {
  const read = async (path: string) => decodeText(await source.read(path, { signal })).text
  const root = await read(file.path)
  if (!root.trim()) throw new Error('This file is empty.')
  if (!isDesign(file.name, root)) throw new Error('This is not a KiCad file the viewer can read.')
  if (file.ext === 'kicad_pcb' && !BOARD_CONTENT.test(root)) throw new Error('This board has nothing drawn on it yet.')

  const base = file.path.replace(/\.[^./]+$/, '')
  const sources = new Map<string, string>([[file.name, root]])
  const queue: string[] = []
  const enqueue = (text: string) => {
    queue.push(text)
    for (const [, sheet] of text.matchAll(SHEET_FILE)) {
      const path = resolvePath(file.dir, sheet)
      if (!sources.has(sheet) && source.byPath.has(path)) void source.read(path).catch(() => undefined)
    }
  }
  if (file.ext === 'kicad_sch') enqueue(root)
  // A KiCad 4 or 5 schematic: its sheets, each its own .sch, and the -cache.lib its symbols are drawn from.
  const legacySheets = async (path: string) => {
    const pending = [path]
    while (pending.length) {
      const next = pending.shift()!
      const name = next.slice(file.dir ? file.dir.length + 1 : 0)
      if (sources.has(name) && next !== file.path) continue
      const text = next === file.path ? root : await read(next).catch(() => '')
      if (!LEGACY_SCHEMATIC.test(text)) continue
      sources.set(name, text)
      for (const [, sheet] of text.matchAll(LEGACY_SHEET_FILE)) {
        const child = resolvePath(file.dir, sheet)
        if (source.byPath.has(child) && !sources.has(sheet)) pending.push(child)
      }
    }
    const stem = path.replace(/\.sch$/, '')
    const cache =
      source.byPath.get(`${stem}-cache.lib`) ??
      source.files.find((f) => f.dir === file.dir && f.name.endsWith('-cache.lib'))
    if (cache) sources.set(cache.name, await read(cache.path))
  }
  if (file.ext === 'sch') {
    sources.delete(file.name)
    await legacySheets(file.path)
  }
  const companions = ['kicad_pcb', 'kicad_sch', 'kicad_pro']
    .filter((ext) => ext !== file.ext)
    .flatMap((ext) => {
      const alone = source.files.filter((f) => f.dir === file.dir && f.ext === ext)
      const companion = source.byPath.get(`${base}.${ext}`) ?? (alone.length === 1 ? alone[0] : undefined)
      return companion ? [{ ext, companion }] : []
    })
  const texts = await Promise.all(companions.map(({ companion }) => read(companion.path)))
  companions.forEach(({ ext, companion }, i) => {
    const text = texts[i]
    if (!text.trim() || !isDesign(companion.name, text)) return
    if (ext === 'kicad_pcb' && !BOARD_CONTENT.test(text)) return
    sources.set(companion.name, text)
    if (ext === 'kicad_sch') enqueue(text)
  })

  const schematic = [...sources.keys()].some((name) => /\.(kicad_)?sch$/.test(name))
  if (!schematic && file.ext !== 'sch' && source.byPath.has(`${base}.sch`)) await legacySheets(`${base}.sch`)

  while (queue.length > 0) {
    const text = queue.shift()!
    for (const [, sheet] of text.matchAll(SHEET_FILE)) {
      if (sources.has(sheet)) continue
      const path = resolvePath(file.dir, sheet)
      if (!source.byPath.has(path)) continue
      const child = await read(path)
      if (!child.trim() || !isDesign(sheet, child)) continue
      sources.set(sheet, child)
      enqueue(child)
    }
  }

  const missing = ![...sources.keys()].some((name) => /\.(kicad_sch|kicad_pcb|sch)$/.test(name))
  return { sources: [...sources].map(([name, text]) => ({ name, text })), missing }
}

export default function KiCadViewer(props: ViewerProps) {
  const { file, source } = props
  const [checks, setChecks] = useState<'closed' | 'open' | 'hidden'>('closed')
  useEscape(checks === 'open', () => setChecks('hidden'))
  const [markers, setMarkers] = useState<DesignMarkers | undefined>(undefined)
  const [focus, setFocus] = useState<DesignFocus | null>(null)
  const state = useLoad(
    async ({ signal, progress }) => {
      progress(null, 'Reading KiCad files')
      const bundle = await collect(source, file, signal)
      if (bundle.missing) return { bundle, design: null }
      const design = await readDesign('kicad', `${source.id}|${file.path}`, async () => bundle.sources, {
        signal,
        onProgress: (message) => progress(null, message),
      })
      return { bundle, design }
    },
    [source.id, file.path],
  )

  if (state.status === 'ready' && !state.value.design) {
    return (
      <div className="hurt-kicad">
        <Failure message="There is no schematic or board next to this project, so here is its source." />
        <TextViewer {...props} />
      </div>
    )
  }

  if (state.status !== 'ready' || !state.value.design)
    return (
      <div className="hurt-kicad">
        <Toolbar title={file.name} meta={formatBytes(file.size)} />
        <Gate state={state}>{() => null}</Gate>
      </div>
    )

  const { bundle, design } = state.value
  return (
    <PcbViewer
      design={design}
      title={file.name}
      meta={formatBytes(file.size)}
      initial={file.ext === 'kicad_sch' || file.ext === 'sch' ? 'schematic' : 'board'}
      markers={markers}
      focus={focus}
      tools={
        source.check && (
          <TextToggle active={checks === 'open'} onClick={() => setChecks(checks === 'open' ? 'hidden' : 'open')}>
            Checks
          </TextToggle>
        )
      }
    >
      {checks !== 'closed' && (
        <KiCadChecks
          source={source}
          file={file}
          sources={bundle.sources}
          design={design}
          hidden={checks === 'hidden'}
          onMarkers={setMarkers}
          onFocus={setFocus}
        />
      )}
    </PcbViewer>
  )
}
