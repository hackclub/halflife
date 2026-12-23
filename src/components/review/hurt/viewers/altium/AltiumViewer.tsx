import { useMemo, useState } from 'react'
import type { FileSource, HurtFile, ViewerProps } from '../../types'
import { useLoad } from '../../core/useLoad'
import { formatBytes, plural } from '../../core/format'
import { Gate, TextToggle, Toolbar } from '../../ui/parts'
import HurtIcon from '../../ui/HurtIcon'
import { kindIcon } from '../../explorer/icons'
import PcbViewer from '../../pcb/PcbViewer'
import type { Design } from '../../pcb/model'
import PartsTable from './PartsTable'
import { loadAltiumDesign, type AltiumDesign } from './load'
import type { AltiumProject } from './project'
import { useEscape } from '../../ui/useEscape'

const MPN = /^(manufacturer[ _]?part([ _]?(number|no\.?))?|mpn|part[ _]?number)$/i
const SUPPLIER = /^(supplier[ _]?part|lcsc([ _]?part)?|digi-?key([ _]?part)?|mouser([ _]?part)?)$/i
const BY_REF = (a: string[], b: string[]) => a[0].localeCompare(b[0], undefined, { numeric: true })

function pick(props: [string, string][], pattern: RegExp) {
  return props.find(([k]) => pattern.test(k.trim()))?.[1] ?? ''
}

// Every part in the design: from the schematics when there are any, since they carry descriptions and part numbers,
// otherwise from the board.
function partRows(design: Design): { columns: string[]; rows: string[][] } {
  const symbols = design.schematic?.sheets.flatMap((s) => s.symbols).filter((s) => s.ref) ?? []
  if (symbols.length) {
    const seen = new Set<string>()
    const rows = symbols.flatMap((s) => {
      const props = s.props ?? []
      const row = [
        s.ref,
        s.value ?? '',
        pick(props, /^footprint$/i),
        pick(props, /^description$/i),
        pick(props, MPN),
        pick(props, SUPPLIER),
      ]
      const key = row.join('\u0000')
      if (seen.has(key)) return []
      seen.add(key)
      return [row]
    })
    return {
      columns: ['Designator', 'Value', 'Footprint', 'Description', 'Manufacturer part', 'Supplier part'],
      rows: rows.sort(BY_REF),
    }
  }
  return {
    columns: ['Designator', 'Comment', 'Footprint', 'Side'],
    rows: (design.board?.parts ?? [])
      .map((p) => [p.ref, p.value ?? '', p.footprint ?? '', p.side === 'bottom' ? 'Bottom' : 'Top'])
      .sort(BY_REF),
  }
}

function withMissing(design: Design, missing: string[]): Design {
  if (!missing.length) return design
  const note = `Not in this repository: ${missing.join(', ')}.`
  if (design.schematic)
    return { ...design, schematic: { ...design.schematic, notes: [...design.schematic.notes, note] } }
  if (design.board) return { ...design, board: { ...design.board, notes: [...design.board.notes, note] } }
  return design
}

export default function AltiumViewer({ file, source, onOpen }: ViewerProps) {
  const [parts, setParts] = useState(false)
  useEscape(parts, () => setParts(false))
  const state = useLoad<AltiumDesign>(
    ({ signal, progress }) =>
      loadAltiumDesign(source, file, { signal, onProgress: (message) => progress(null, message) }),
    [source.id, file.path],
  )
  const loaded = state.status === 'ready' ? state.value : null
  const design = useMemo(() => loaded && withMissing(loaded.design, loaded.missing), [loaded])
  const table = useMemo(() => (design ? partRows(design) : null), [design])

  if (!loaded || !design || !table)
    return (
      <div className="hurt-altium">
        <Toolbar title={file.name} meta={formatBytes(file.size)} />
        <Gate state={state}>{() => null}</Gate>
      </div>
    )

  if (!design.board && !design.schematic)
    return loaded.project ? (
      <ProjectDocuments file={file} source={source} documents={loaded.project.documents} onOpen={onOpen} />
    ) : (
      <div className="hurt-altium">
        <Toolbar title={file.name} meta={formatBytes(file.size)} />
        <p className="hurt-empty">This file has nothing the viewer can draw.</p>
      </div>
    )

  const meta = [loaded.project && file.ext !== 'prjpcb' ? `in ${loaded.project.file.name}` : '', formatBytes(file.size)]
    .filter(Boolean)
    .join(' · ')
  return (
    <PcbViewer
      design={design}
      title={file.name}
      meta={meta}
      initial={file.ext === 'schdoc' ? 'schematic' : 'board'}
      initialSheet={loaded.sheet}
      tools={
        table.rows.length > 0 && (
          <TextToggle active={parts} onClick={() => setParts(!parts)}>
            Components
          </TextToggle>
        )
      }
    >
      {parts && (
        <aside className="hurt-altium__parts" aria-label="Components">
          <PartsTable columns={table.columns} rows={table.rows} />
        </aside>
      )}
    </PcbViewer>
  )
}

// A project whose schematics and board aren't in the repository: its document list, as before.
function ProjectDocuments({
  file,
  source,
  documents,
  onOpen,
}: {
  file: HurtFile
  source: FileSource
  documents: AltiumProject['documents']
  onOpen: ViewerProps['onOpen']
}) {
  const byPath = useMemo(() => new Map(source.files.map((f) => [f.path.toLowerCase(), f])), [source])
  return (
    <div className="hurt-altium">
      <Toolbar
        title={file.name}
        meta={`Altium project · ${plural(documents.length, 'document')} · ${formatBytes(file.size)}`}
      />
      {documents.length === 0 ? (
        <p className="hurt-empty">This project lists no documents.</p>
      ) : (
        <ul className="hurt-archive__list">
          {documents.map((d) => {
            const target = byPath.get(d.path.toLowerCase())
            return (
              <li key={d.path}>
                <button
                  type="button"
                  className="hurt-archive__entry"
                  disabled={!target}
                  onClick={() => target && onOpen(target.path, source)}
                >
                  <HurtIcon name={target ? kindIcon(target) : 'warning'} />
                  <span className="hurt-archive__path">{d.name.replace(/\\/g, '/')}</span>
                  <span className="hurt-archive__size">
                    {target ? formatBytes(target.size) : 'Not in this repository'}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
