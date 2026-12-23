import { useMemo, useState } from 'react'
import type { ViewerProps } from '../../types'
import { useLoad } from '../../core/useLoad'
import { formatBytes } from '../../core/format'
import { Gate, Toolbar } from '../../ui/parts'
import ArchiveViewer from '../ArchiveViewer'
import PcbViewer from '../../pcb/PcbViewer'
import { readDesign, type DesignFile } from '../../pcb/load'
import type { EasyEdaDesign } from '../../pcb/formats/easyeda'
import ImageSheet from './ImageSheet'

const PROJECTS = new Set(['epro', 'epro2', 'eprj'])
const PROJECT_LIMIT = 64 * 1024 * 1024
const MAX_PROJECTS = 3

// A lone EasyEDA Pro board or sheet starts with its first record; its footprints and symbols are in the project.
function isLoneProDocument(bytes: ArrayBuffer) {
  const head = new TextDecoder()
    .decode(bytes.slice(0, 64))
    .replace(/^\uFEFF/, '')
    .trimStart()
  return head.startsWith('["')
}

async function gather({ file, source }: ViewerProps, signal: AbortSignal, progress: (share: number | null) => void) {
  const bytes = await source.read(file.path, { signal, onProgress: (l, t) => progress(t ? l / t : null) })
  const files: DesignFile[] = [{ name: file.name, bytes }]
  if (!isLoneProDocument(bytes)) return files
  const distance = (dir: string) => (dir === file.dir ? 0 : dir === '' || file.dir.startsWith(`${dir}/`) ? 1 : 2)
  const projects = source.files
    .filter((f) => PROJECTS.has(f.ext) && f.size <= PROJECT_LIMIT)
    .sort((a, b) => distance(a.dir) - distance(b.dir))
  // The reader takes footprints and symbols from the first of these that has any.
  for (const project of (projects.length === 1 ? projects : projects.filter((f) => distance(f.dir) < 2)).slice(
    0,
    MAX_PROJECTS,
  )) {
    try {
      files.push({ name: project.name, bytes: await source.read(project.path, { signal }) })
    } catch (error) {
      if (signal.aborted) throw error
    }
  }
  return files
}

type View = { kind: 'board'; index: number } | { kind: 'schematic' } | { kind: 'preview'; index: number }

function views(design: EasyEdaDesign) {
  const out: { view: View; label: string }[] = design.boards.map((b, index) => ({
    view: { kind: 'board', index },
    label: /^Footprint · /.test(b.label) ? b.label : `PCB · ${b.label}`,
  }))
  if (!out.length && design.schematic) out.push({ view: { kind: 'schematic' }, label: 'Schematic' })
  design.previews.forEach((p, index) => out.push({ view: { kind: 'preview', index }, label: p.label }))
  return out
}

export default function EasyEdaViewer(props: ViewerProps) {
  const { file, source } = props
  const state = useLoad<EasyEdaDesign>(
    ({ signal, progress }) =>
      readDesign<EasyEdaDesign>(
        'easyeda',
        `${source.id}|${file.path}`,
        () => gather(props, signal, (share) => progress(share, 'Downloading')),
        { signal, onProgress: (message) => progress(null, message) },
      ),
    [source.id, file.path],
  )

  if (state.status === 'ready' && state.value.fallback?.kind === 'archive') return <ArchiveViewer {...props} />

  if (state.status !== 'ready')
    return (
      <div className="hurt-easyeda">
        <Toolbar title={file.name} meta={formatBytes(file.size)} />
        <Gate state={state}>{() => null}</Gate>
      </div>
    )

  const design = state.value
  if (design.fallback?.kind === 'text')
    return (
      <div className="hurt-easyeda">
        <Toolbar title={file.name} meta={`${design.fallback.label} · ${formatBytes(file.size)}`} />
        <pre className="hurt-doc__raw">{design.fallback.text}</pre>
      </div>
    )
  return <DesignView design={design} title={file.name} size={file.size} schematicFirst={file.ext === 'esch'} />
}

function DesignView({
  design,
  title,
  size,
  schematicFirst,
}: {
  design: EasyEdaDesign
  title: string
  size: number
  schematicFirst: boolean
}) {
  const options = useMemo(() => views(design), [design])
  const [selected, setSelected] = useState(0)
  const current = options[Math.min(selected, options.length - 1)]?.view ?? { kind: 'schematic' }
  const meta = [design.summary, formatBytes(size)].filter(Boolean).join(' · ')
  const preview = current.kind === 'preview' ? design.previews[current.index] : null
  const image = useMemo(
    () => (preview ? new Blob([preview.bytes as BlobPart], { type: 'image/webp' }) : null),
    [preview],
  )
  const board = current.kind === 'board' ? design.boards[current.index].board : null
  const shown = useMemo(() => ({ board, schematic: design.schematic }), [board, design])
  const picker = options.length > 1 && (
    <select
      className="hurt-select"
      aria-label="Document"
      value={Math.min(selected, options.length - 1)}
      onChange={(e) => setSelected(Number(e.target.value))}
    >
      {options.map((o, i) => (
        <option key={`${o.view.kind}:${i}`} value={i}>
          {o.label}
        </option>
      ))}
    </select>
  )

  if (preview && image)
    return (
      <div className="hurt-easyeda">
        <Toolbar title={title} meta={meta}>
          {picker}
        </Toolbar>
        <ImageSheet image={image} title={preview.label} />
      </div>
    )

  return (
    <PcbViewer
      key={current.kind === 'board' ? `board:${current.index}` : 'schematic'}
      design={shown}
      title={title}
      meta={meta}
      initial={schematicFirst || !shown.board ? 'schematic' : 'board'}
      tools={picker}
    />
  )
}
