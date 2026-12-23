import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { compileSheet } from './compile'
import { emptyBounds, hasArea, shapeBounds, type Bounds, type Marker, type Schematic } from './model'
import type { FocusPoint } from './BoardPane'
import { SCHEMATIC_BACKGROUND, SCHEMATIC_SURROUND } from './palette'
import { pickSheet, pickSheetNet } from './pick'
import { SheetCanvas } from './render'
import { useStage } from './useStage'
import { MeasureReadout, addMeasurePoint, type MeasurePoint } from '../ui/Measure'
import { useEscape } from '../ui/useEscape'

const NO_MARKERS: Marker[] = []

function depth(schematic: Schematic, index: number) {
  let d = 0
  for (let i = schematic.sheets[index].parent; i >= 0 && d < 32; i = schematic.sheets[i].parent) d++
  return d
}

// Sheets in hierarchy order: each sheet followed by the sheets placed in it.
function treeOrder(schematic: Schematic) {
  const children = new Map<number, number[]>()
  schematic.sheets.forEach((s, i) => children.set(s.parent, [...(children.get(s.parent) ?? []), i]))
  const out: number[] = []
  const seen = new Set<number>()
  const walk = (parent: number) => {
    for (const i of children.get(parent) ?? []) {
      if (seen.has(i)) continue
      seen.add(i)
      out.push(i)
      walk(i)
    }
  }
  walk(-1)
  schematic.sheets.forEach((_, i) => !seen.has(i) && out.push(i))
  return out
}

export default function SheetPane({
  schematic,
  sheet,
  onSheet,
  markers = NO_MARKERS,
  focus,
  measuring = false,
  views,
}: {
  schematic: Schematic
  sheet: number
  onSheet: (index: number) => void
  markers?: Marker[]
  focus?: FocusPoint | null
  measuring?: boolean
  views?: ReactNode
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const current = schematic.sheets[sheet]
  const chunks = useMemo(() => compileSheet(current), [current])
  const [surface, setSurface] = useState<SheetCanvas | null>(null)
  const [symbol, setSymbol] = useState<number | null>(null)
  const [net, setNet] = useState<number | null>(null)
  useEscape(symbol !== null || net !== null, () => {
    setSymbol(null)
    setNet(null)
  })
  const [side, setSide] = useState<'sheets' | 'symbols' | 'nets'>(schematic.sheets.length > 1 ? 'sheets' : 'symbols')
  const [filter, setFilter] = useState('')
  const [points, setPoints] = useState<MeasurePoint[]>([])
  // A symbol chosen from the list on another sheet, selected once that sheet is drawn.
  const pending = useRef<number | null>(null)
  const zoomTarget = useRef<number | null>(null)

  useEffect(() => {
    if (!canvas.current) return
    const paper = current.paper ? { minX: 0, minY: 0, maxX: current.paper.width, maxY: current.paper.height } : null
    setSurface(
      new SheetCanvas(
        canvas.current,
        chunks,
        paper,
        current.links.map((l) => l.bbox),
      ),
    )
    zoomTarget.current = pending.current
    if (pending.current !== null) {
      setSymbol(pending.current)
      setNet(null)
    } else setSymbol(null)
    pending.current = null
    setPoints([])
  }, [chunks])

  useEffect(() => {
    if (!measuring) setPoints([])
  }, [measuring])

  const bounds = useMemo<Bounds>(() => {
    if (current.paper) return { minX: 0, minY: 0, maxX: current.paper.width, maxY: current.paper.height }
    if (hasArea(current.bounds)) return current.bounds
    const b = emptyBounds()
    for (const s of current.shapes) shapeBounds(s.shape, b)
    return hasArea(b) ? b : { minX: 0, minY: 0, maxX: 100, maxY: 100 }
  }, [current])

  const selected = symbol !== null ? current.symbols[symbol] : null
  const highlight = useMemo(() => {
    if (net === null) return null
    const only = new Set<number>()
    current.shapes.forEach((s, i) => s.net === net && only.add(i))
    return only.size ? compileSheet(current, only) : null
  }, [current, net])
  // Every pin on the selected net, on every sheet, and the sheets it reaches.
  const netPins = useMemo(() => {
    if (net === null) return null
    const pins: { ref: string; number: string; name?: string; sheet: number; part: number }[] = []
    const sheets = new Set<number>()
    schematic.sheets.forEach((s, sheetIndex) => {
      if (s.shapes.some((x) => x.net === net)) sheets.add(sheetIndex)
      for (const pin of s.pins)
        if (pin.net === net) {
          sheets.add(sheetIndex)
          const ref = s.symbols[pin.part]?.ref ?? '?'
          pins.push({ ref, number: pin.number, name: pin.name, sheet: sheetIndex, part: pin.part })
        }
    })
    pins.sort(
      (a, b) =>
        a.ref.localeCompare(b.ref, undefined, { numeric: true }) ||
        a.number.localeCompare(b.number, undefined, { numeric: true }),
    )
    return { pins, sheets: [...sheets] }
  }, [schematic, net])
  const symbolPins = useMemo(
    () =>
      symbol === null
        ? []
        : current.pins
            .filter((p) => p.part === symbol)
            .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })),
    [current, symbol],
  )
  const choose = (next: { symbol: number } | { net: number } | null) => {
    setSymbol(next && 'symbol' in next ? next.symbol : null)
    setNet(next && 'net' in next ? next.net : null)
  }

  const stage = useStage(canvas, {
    surface,
    bounds,
    flipped: false,
    background: current.paper ? SCHEMATIC_SURROUND : SCHEMATIC_BACKGROUND,
    draw: (view) =>
      surface?.render({ view, highlight, boxes: selected ? [selected.bbox] : [], markers, measure: points }),
    onClick: (sx, sy, view) => {
      const p = stage.world(sx, sy)
      if (!p) return
      if (measuring) {
        setPoints((current) => addMeasurePoint(current, p))
        return
      }
      const tolerance = Math.max(0.3, 4 / view.zoom)
      const onNet = pickSheetNet(current, p.x, p.y, tolerance)
      if (onNet !== null) return choose({ net: onNet })
      const hit = pickSheet(current, p.x, p.y, 2 / view.zoom)
      if (hit.link && hit.symbol === null) return onSheet(hit.link.sheet)
      choose(hit.symbol !== null ? { symbol: hit.symbol } : null)
    },
  })

  useEffect(() => {
    if (!surface) return
    const chosen = zoomTarget.current !== null ? current.symbols[zoomTarget.current] : null
    zoomTarget.current = null
    if (focus) stage.zoomTo({ minX: focus.x - 10, minY: focus.y - 10, maxX: focus.x + 10, maxY: focus.y + 10 })
    else if (chosen && hasArea(chosen.bbox)) stage.zoomTo(chosen.bbox, 0.35)
    else stage.fit()
  }, [stage, surface, focus])
  useEffect(() => stage.request(), [stage, selected, highlight, markers, points])

  const order = useMemo(() => treeOrder(schematic), [schematic])
  const query = filter.trim().toLowerCase()
  const symbolRows = useMemo(
    () =>
      schematic.sheets
        .flatMap((s, sheetIndex) => s.symbols.map((sym, index) => ({ sym, index, sheetIndex })))
        .filter(({ sym }) => sym.ref && !sym.ref.startsWith('#'))
        .sort((a, b) => a.sym.ref.localeCompare(b.sym.ref, undefined, { numeric: true })),
    [schematic],
  )
  const netRows = useMemo(() => {
    const counts = new Map<number, number>()
    for (const s of schematic.sheets)
      for (const pin of s.pins) if (pin.net !== undefined) counts.set(pin.net, (counts.get(pin.net) ?? 0) + 1)
    return schematic.nets
      .map((name, index) => ({ name, index, pins: counts.get(index) ?? 0 }))
      .filter((row) => !row.name.startsWith('unconnected-') && (row.pins > 0 || !row.name.startsWith('Unnamed net')))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  }, [schematic])
  const chooseNet = (index: number) => {
    choose({ net: index })
    if (!current.shapes.some((s) => s.net === index) && !current.pins.some((p) => p.net === index)) {
      const other = schematic.sheets.findIndex(
        (s) => s.pins.some((p) => p.net === index) || s.shapes.some((x) => x.net === index),
      )
      if (other >= 0) onSheet(other)
    }
  }
  const chooseSymbol = (sheetIndex: number, index: number) => {
    if (sheetIndex === sheet) {
      choose({ symbol: index })
      const b = current.symbols[index]?.bbox
      if (b && hasArea(b)) stage.zoomTo(b, 0.35)
      return
    }
    pending.current = index
    onSheet(sheetIndex)
  }

  return (
    <div className="hurt-pcb__body">
      <aside className="hurt-pcb__side" aria-label="Schematic">
        <div className="hurt-pcb__view">
          {views}
          <button type="button" className="hurt-pcb__btn" onClick={() => stage.fit(true)}>
            Fit sheet
          </button>
        </div>
        <div className="hurt-pcb__tabs" role="tablist">
          {schematic.sheets.length > 1 && (
            <button type="button" role="tab" aria-selected={side === 'sheets'} onClick={() => setSide('sheets')}>
              Sheets <span>{schematic.sheets.length}</span>
            </button>
          )}
          <button type="button" role="tab" aria-selected={side === 'symbols'} onClick={() => setSide('symbols')}>
            Symbols <span>{symbolRows.length}</span>
          </button>
          {netRows.length > 0 && (
            <button type="button" role="tab" aria-selected={side === 'nets'} onClick={() => setSide('nets')}>
              Nets <span>{netRows.length}</span>
            </button>
          )}
        </div>
        {side === 'sheets' && schematic.sheets.length > 1 ? (
          order.map((i) => (
            <button
              key={i}
              type="button"
              className={i === sheet ? 'hurt-pcb__sheet is-active' : 'hurt-pcb__sheet'}
              style={{ paddingLeft: `${0.6 + depth(schematic, i) * 0.9}rem` }}
              onClick={() => onSheet(i)}
            >
              {schematic.sheets[i].name}
            </button>
          ))
        ) : side === 'nets' && netRows.length > 0 ? (
          <>
            <input
              className="hurt-pcb__filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter nets"
              aria-label="Filter nets"
            />
            <ul className="hurt-pcb__list">
              {netRows
                .filter((row) => !query || row.name.toLowerCase().includes(query))
                .map((row) => (
                  <li key={row.index}>
                    <button type="button" aria-pressed={net === row.index} onClick={() => chooseNet(row.index)}>
                      <span>{row.name}</span>
                      <span>{row.pins}</span>
                    </button>
                  </li>
                ))}
            </ul>
          </>
        ) : (
          <>
            <input
              className="hurt-pcb__filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder="Filter symbols"
              aria-label="Filter symbols"
            />
            <ul className="hurt-pcb__list is-parts">
              {symbolRows
                .filter(({ sym }) => !query || [sym.ref, sym.value].some((t) => t?.toLowerCase().includes(query)))
                .map(({ sym, index, sheetIndex }) => (
                  <li key={`${sheetIndex}-${index}`}>
                    <button
                      type="button"
                      aria-pressed={sheetIndex === sheet && symbol === index}
                      onClick={() => chooseSymbol(sheetIndex, index)}
                    >
                      <span>{sym.ref}</span>
                      <span>
                        {sym.value}
                        {schematic.sheets.length > 1 ? ` · ${schematic.sheets[sheetIndex].name}` : ''}
                      </span>
                    </button>
                  </li>
                ))}
            </ul>
          </>
        )}
      </aside>
      <div className="hurt-pcb__stage">
        <canvas ref={canvas} className="hurt-pcb__canvas" />
        {current.parent >= 0 && (
          <div className="hurt-pcb__corner">
            <button type="button" className="hurt-pcb__chip" onClick={() => onSheet(current.parent)}>
              Up to {schematic.sheets[current.parent].name}
            </button>
          </div>
        )}
        {measuring && (
          <div className="hurt-pcb__readout">
            <MeasureReadout points={points} pxPerMm={1} subject="sheet" />
          </div>
        )}
        {!selected && net === null && !measuring && (current.links.length > 0 || schematic.nets.length > 0) && (
          <p className="hurt-pcb__hint is-dark">
            {[
              schematic.nets.length > 0 ? 'Click a wire or pin to follow its net.' : '',
              current.links.length > 0 ? 'Click a sheet box to open it.' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          </p>
        )}
        {net !== null && netPins && (
          <div className="hurt-pcb__info" role="region" aria-label="Selection">
            <div className="hurt-pcb__info-head">
              <div>
                <strong>Net {schematic.nets[net]}</strong>
                <span>
                  {[
                    `${netPins.pins.length} ${netPins.pins.length === 1 ? 'pin' : 'pins'}`,
                    netPins.sheets.length > 1 ? `${netPins.sheets.length} sheets` : '',
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <button
                type="button"
                className="hurt-pcb__close"
                aria-label="Clear selection"
                onClick={() => choose(null)}
              >
                ×
              </button>
            </div>
            {netPins.sheets.length > 1 && (
              <div className="hurt-pcb__scope">
                {netPins.sheets.map((i) => (
                  <button key={i} type="button" aria-pressed={i === sheet} onClick={() => i !== sheet && onSheet(i)}>
                    {schematic.sheets[i].name}
                  </button>
                ))}
              </div>
            )}
            {netPins.pins.length > 0 ? (
              <>
                <p className="hurt-pcb__label">Connected to</p>
                <ul className="hurt-pcb__pins">
                  {netPins.pins.map((pin, i) => (
                    <li key={i}>
                      <button type="button" onClick={() => chooseSymbol(pin.sheet, pin.part)}>
                        <span>{pin.ref}</span>
                        <span>
                          {pin.name ? `${pin.name} · ` : ''}pin {pin.number}
                          {pin.sheet !== sheet ? ` · ${schematic.sheets[pin.sheet].name}` : ''}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="hurt-pcb__muted">Not connected to any symbol's pins.</p>
            )}
          </div>
        )}
        {selected && (
          <div className="hurt-pcb__info" role="region" aria-label="Selection">
            <div className="hurt-pcb__info-head">
              <div>
                <strong>{selected.ref || 'Symbol'}</strong>
                {selected.value && <span>{selected.value}</span>}
              </div>
              <button
                type="button"
                className="hurt-pcb__close"
                aria-label="Clear selection"
                onClick={() => choose(null)}
              >
                ×
              </button>
            </div>
            {selected.props && selected.props.length > 0 && (
              <dl className="hurt-pcb__props">
                {selected.props
                  .filter(([key]) => key !== 'Reference' && key !== 'Value')
                  .map(([key, value]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>
                        {/^https?:\/\//.test(value) ? (
                          <a href={value} target="_blank" rel="noopener noreferrer">
                            {value}
                          </a>
                        ) : (
                          value
                        )}
                      </dd>
                    </div>
                  ))}
              </dl>
            )}
            {symbolPins.length > 0 && (
              <>
                <p className="hurt-pcb__label">Pins</p>
                <ul className="hurt-pcb__pins">
                  {symbolPins.map((pin, i) => (
                    <li key={i}>
                      <button
                        type="button"
                        disabled={pin.net === undefined}
                        onClick={() => pin.net !== undefined && choose({ net: pin.net })}
                      >
                        <span>
                          {pin.number}
                          {pin.name ? ` ${pin.name}` : ''}
                        </span>
                        <span>{pin.net !== undefined ? schematic.nets[pin.net] : ''}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
