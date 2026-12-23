import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { HurtFile, ViewerProps } from '../../types'
import { useLoad } from '../../core/useLoad'
import { Failure, Gate, TextToggle, ToolButton, ToolDivider } from '../../ui/parts'
import HurtIcon from '../../ui/HurtIcon'
import PcbViewer from '../../pcb/PcbViewer'
import type { Design } from '../../pcb/model'
import TextViewer from '../TextViewer'
import { prepareIbom, type IbomView } from './load'
import { useEscape } from '../../ui/useEscape'
import { useCopied } from '../../core/useCopied'

const SIDE_NAME = { F: 'Front', B: 'Back' }
const REF_LIMIT = 12

export default function IbomViewer(props: ViewerProps) {
  const { file, source } = props
  const [showSource, setShowSource] = useState(false)
  const state = useLoad(
    ({ progress }) => prepareIbom(source, file, (message) => progress(null, message)),
    [source.id, file.path],
  )
  const toggle = (
    <ToolButton
      icon="code"
      label={showSource ? 'Show interactive BOM' : 'Show page source'}
      active={showSource}
      onClick={() => setShowSource((v) => !v)}
    />
  )

  if (showSource) return <TextViewer {...props} tools={toggle} />
  if (state.status === 'error') {
    return (
      <Failure message={`Couldn't read the BOM data in this page. ${state.error}`}>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowSource(true)}>
          Show page source
        </button>
      </Failure>
    )
  }
  return <Gate state={state}>{(view) => <Bom view={view} file={file} tools={toggle} />}</Gate>
}

// A row picked in the table selects its parts on the board; a part clicked on the board picks its row, and the board
// keeps its own selection so what that copper connects to still shows.
interface Chosen {
  row: number
  from: 'table' | 'board'
}

function Bom({ view, file, tools }: { view: IbomView; file: HurtFile; tools: ReactNode }) {
  const [filter, setFilter] = useState('')
  const [chosen, setChosen] = useState<Chosen | null>(null)
  useEscape(chosen !== null, () => setChosen(null))
  const [list, setList] = useState(true)
  const [copied, copy] = useCopied()
  const table = useRef<HTMLDivElement>(null)
  const design = useMemo<Design>(() => ({ board: view.board, schematic: null }), [view])
  const selected = chosen?.row ?? null

  const rows = useMemo(
    () =>
      view.rows.map((row, index) => {
        const parts = row.ids.map((id) => view.parts[id])
        const refs = parts.map((p) => p.ref)
        const rowSides = new Set(parts.map((p) => p.side))
        return {
          index,
          ids: row.ids,
          refs,
          values: row.values,
          side: rowSides.size > 1 ? 'Both' : SIDE_NAME[parts[0]?.side ?? 'F'],
          search: [...refs, ...row.values].join(' ').toLowerCase(),
        }
      }),
    [view],
  )
  const visible = useMemo(() => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
    return words.length ? rows.filter((r) => words.every((w) => r.search.includes(w))) : rows
  }, [rows, filter])
  const excluded = useMemo(
    () =>
      [...new Set(view.parts.filter((p) => p.excluded && p.ref).map((p) => p.ref))].sort((a, b) =>
        a.localeCompare(b, undefined, { numeric: true }),
      ),
    [view],
  )
  const total = rows.reduce((sum, r) => sum + r.ids.length, 0)
  const selectedParts = useMemo(
    () => (chosen?.from === 'table' ? (view.rows[chosen.row]?.ids ?? null) : null),
    [chosen, view],
  )

  useEffect(() => {
    if (selected === null) return
    table.current?.querySelector(`[data-row="${selected}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  const copyCsv = async () => {
    const { unparse } = (await import('papaparse')).default
    const csv = unparse(
      [
        ['References', ...view.columns, 'Quantity'],
        ...rows.map((r) => [r.refs.join(', '), ...r.values, String(r.ids.length)]),
      ],
      { escapeFormulae: true },
    )
    await copy(csv)
  }

  const meta = [
    view.generator,
    `${rows.length} BOM ${rows.length === 1 ? 'line' : 'lines'} of ${total}`,
    excluded.length ? `${excluded.length} ${view.excludedLabel[0].toLowerCase()}${view.excludedLabel.slice(1)}` : '',
    view.metadata.title,
    view.metadata.revision ? `rev ${view.metadata.revision}` : '',
    view.metadata.date,
  ]

  return (
    <div
      className="hurt-ibom"
      tabIndex={-1}
      onKeyDown={(event) => {
        if ((event.target as HTMLElement).tagName === 'INPUT') return
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        event.preventDefault()
        const at = visible.findIndex((r) => r.index === selected)
        const next = event.key === 'ArrowDown' ? Math.min(visible.length - 1, at + 1) : Math.max(0, at - 1)
        if (visible[next]) setChosen({ row: visible[next].index, from: 'table' })
      }}
    >
      <PcbViewer
        design={design}
        title={file.name}
        meta={meta.filter(Boolean).join(' · ')}
        selectedParts={selectedParts}
        onPickPart={(part) => {
          const row = part === null ? -1 : (view.parts[part]?.row ?? -1)
          setChosen(row >= 0 ? { row, from: 'board' } : null)
        }}
        tools={
          <>
            <ToolDivider />
            <TextToggle active={list} onClick={() => setList(!list)}>
              BOM
            </TextToggle>
            <ToolButton icon={copied ? 'check' : 'copy'} label="Copy BOM as CSV" onClick={() => void copyCsv()} />
            {tools}
          </>
        }
      >
        <div className="hurt-ibom__list" hidden={!list}>
          <label className="hurt-ibom__filter">
            <HurtIcon name="search" />
            <input
              type="search"
              placeholder="Filter parts"
              aria-label="Filter parts"
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          </label>
          <div ref={table} className="hurt-ibom__scroll" tabIndex={0}>
            <table className="hurt-grid hurt-ibom__table">
              <thead>
                <tr>
                  <th className="hurt-grid__n">#</th>
                  <th>References</th>
                  <th className="hurt-grid__n">Qty</th>
                  <th>Side</th>
                  {view.columns.map((column, i) => (
                    <th key={i}>{column}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visible.map((row) => (
                  <tr
                    key={row.index}
                    data-row={row.index}
                    className={row.index === selected ? 'is-selected' : undefined}
                    onClick={() => setChosen(row.index === selected ? null : { row: row.index, from: 'table' })}
                  >
                    <td className="hurt-grid__n">{row.index + 1}</td>
                    <td
                      className="hurt-ibom__refs"
                      title={row.refs.length > REF_LIMIT ? row.refs.join(', ') : undefined}
                    >
                      {row.refs.slice(0, REF_LIMIT).join(', ')}
                      {row.refs.length > REF_LIMIT && ` +${row.refs.length - REF_LIMIT}`}
                    </td>
                    <td className="hurt-grid__n">{row.ids.length}</td>
                    <td className="hurt-ibom__side-cell">{row.side}</td>
                    {view.columns.map((_, i) => (
                      <td key={i} title={row.values[i]}>
                        {row.values[i]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {visible.length === 0 && <p className="hurt-empty">No parts match this filter.</p>}
          </div>
          {excluded.length > 0 && (
            <p className="hurt-ibom__excluded" title={excluded.join(', ')}>
              <span>{view.excludedLabel}:</span> {excluded.slice(0, 40).join(', ')}
              {excluded.length > 40 && ` +${excluded.length - 40}`}
            </p>
          )}
        </div>
      </PcbViewer>
    </div>
  )
}
