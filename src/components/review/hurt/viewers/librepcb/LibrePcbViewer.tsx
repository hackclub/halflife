import { useMemo, useState } from 'react'
import type { ViewerProps } from '../../types'
import { useLoad } from '../../core/useLoad'
import { formatBytes } from '../../core/format'
import { Gate, TextToggle, ToolDivider, Toolbar } from '../../ui/parts'
import PcbViewer from '../../pcb/PcbViewer'
import type { Design } from '../../pcb/model'
import PartsTable from '../altium/PartsTable'
import TextViewer from '../TextViewer'
import { loadLibrePcb, type LibrePcbOpened } from './load'
import { useEscape } from '../../ui/useEscape'

function partRows(design: Design) {
  if (design.board?.parts.length)
    return {
      columns: ['Name', 'Value', 'Package'],
      rows: design.board.parts
        .map((p) => [p.ref, p.value ?? '', p.footprint ?? ''])
        .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })),
    }
  const seen = new Set<string>()
  const rows: string[][] = []
  for (const sheet of design.schematic?.sheets ?? [])
    for (const s of sheet.symbols) {
      if (!s.ref || seen.has(s.ref)) continue
      seen.add(s.ref)
      const prop = (key: string) => s.props?.find(([k]) => k === key)?.[1] ?? ''
      rows.push([s.ref, s.value ?? '', prop('Device'), prop('Package')])
    }
  rows.sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }))
  return { columns: ['Name', 'Value', 'Device', 'Package'], rows }
}

export default function LibrePcbViewer(props: ViewerProps) {
  const { file, source } = props
  const [board, setBoard] = useState<string | null>(null)
  const state = useLoad(
    ({ signal, progress }) => loadLibrePcb(source, file, { signal, onProgress: progress, board }),
    [source.id, file.path, board],
  )

  if (state.status === 'ready' && !state.value) return <TextViewer {...props} />
  if (state.status !== 'ready' || !state.value)
    return (
      <div className="hurt-pcb">
        <Toolbar title={file.name} meta={formatBytes(file.size)} />
        <Gate state={state}>{() => null}</Gate>
      </div>
    )
  return (
    <Opened
      key={state.value.board ?? ''}
      opened={state.value}
      title={file.name}
      size={file.size}
      onBoard={(path) => setBoard(path)}
      chose={board !== null}
    />
  )
}

function Opened({
  opened,
  title,
  size,
  onBoard,
  chose,
}: {
  opened: LibrePcbOpened
  title: string
  size: number
  onBoard: (path: string) => void
  chose: boolean
}) {
  const { design, kind, boards, board, entry } = opened
  const [parts, setParts] = useState(false)
  useEscape(parts, () => setParts(false))
  const table = useMemo(() => partRows(design), [design])
  const sheet = entry ? (design.schematic?.sheets.findIndex((s) => s.path === entry) ?? -1) : -1
  const label = kind === 'project' ? 'LibrePCB project' : `LibrePCB ${kind}`
  return (
    <PcbViewer
      design={design}
      title={title}
      meta={`${label} · ${formatBytes(size)}`}
      initial={sheet >= 0 && !chose ? 'schematic' : 'board'}
      initialSheet={Math.max(0, sheet)}
      tools={
        <>
          {boards.length > 1 && (
            <select
              className="hurt-select"
              aria-label="Board"
              value={board ?? ''}
              onChange={(event) => onBoard(event.target.value)}
            >
              {boards.map((path) => (
                <option key={path} value={path}>
                  {path.split('/')[1]}
                </option>
              ))}
            </select>
          )}
          {kind === 'project' && table.rows.length > 0 && (
            <>
              <ToolDivider />
              <TextToggle active={parts} onClick={() => setParts(!parts)}>
                Parts
              </TextToggle>
            </>
          )}
        </>
      }
    >
      {parts && (
        <aside className="hurt-pcb__panel" aria-label="Parts">
          <PartsTable columns={table.columns} rows={table.rows} />
        </aside>
      )}
    </PcbViewer>
  )
}
