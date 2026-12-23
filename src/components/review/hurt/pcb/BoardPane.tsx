import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { compileBoard, compileHoles, compileItems, type CompiledBoard } from './compile'
import type { Connectivity } from './connect'
import { connectivity } from './load'
import { emptyBounds, hasArea, shapeBounds, type Board, type BoardLayer, type Bounds, type Marker } from './model'
import { BOARD_BACKGROUND, layerColor, layerTitle, listOrder } from './palette'
import { BoardPicker, snapPoint, type Picked } from './pick'
import { MeasureReadout, addMeasurePoint, type MeasurePoint } from '../ui/Measure'
import { BoardCanvas } from './render'
import { useStage } from './useStage'
import { useEscape } from '../ui/useEscape'

type Scope = 'layer' | 'all'
type Side = 'layers' | 'parts' | 'nets'
// What the selection panel describes: something clicked on the board, or a part or net chosen from the side lists.
type Selected = Picked | { part: number } | { net: number }

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true })

function mm(value: number) {
  return `${value.toFixed(2).replace(/\.?0+$/, '')} mm`
}

function partBounds(board: Board, part: number): Bounds | null {
  const own = board.parts[part]?.bbox
  if (own && hasArea(own)) return own
  const b = emptyBounds()
  board.items.forEach((item) => item.part === part && shapeBounds(item.shape, b))
  return hasArea(b) ? b : null
}

// What a side shows, like pcbview.io: its silkscreen and copper, and the board's outline.
function sideLayer(layer: BoardLayer, side: 'top' | 'bottom') {
  return layer.kind === 'edge' || (layer.side === side && (layer.kind === 'copper' || layer.kind === 'silk'))
}

function startingLayers(board: Board) {
  if (board.layers.some((l) => l.side === 'top' && l.kind === 'copper'))
    return board.layers.map((l) => sideLayer(l, 'top'))
  return board.layers.map((l) => l.kind !== 'courtyard' && l.kind !== 'margin' && l.kind !== 'adhesive')
}

// Each part's reference, centred on the part and sized from it.
function partLabels(board: Board) {
  const boxes = board.parts.map((p) => (p.bbox && hasArea(p.bbox) ? p.bbox : null))
  if (boxes.some((b) => !b)) {
    const grown = board.parts.map(() => emptyBounds())
    for (const item of board.items)
      if (item.part !== undefined && !boxes[item.part]) shapeBounds(item.shape, grown[item.part])
    grown.forEach((b, i) => !boxes[i] && hasArea(b) && (boxes[i] = b))
  }
  return board.parts.flatMap((part, i) => {
    const b = boxes[i]
    if (!b || !part.ref) return []
    const size = Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.35
    return [{ text: part.ref, x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2, size, side: part.side }]
  })
}

export interface BoardControls {
  measuring: boolean
}

interface Highlight {
  items: number[]
  holes: number[]
}

function partLabel(board: Board, part: number | undefined) {
  if (part === undefined) return ''
  return board.parts[part]?.ref || `Part ${part + 1}`
}

function describe(board: Board, picked: NonNullable<Selected>) {
  if ('net' in picked)
    return { title: `Net ${board.nets[picked.net] ?? ''}`.trim(), detail: 'Every copper shape on this net' }
  if ('part' in picked) {
    const part = board.parts[picked.part]
    return { title: partLabel(board, picked.part), detail: [part?.value, part?.footprint].filter(Boolean).join(' · ') }
  }
  if ('hole' in picked) {
    const h = board.holes[picked.hole]
    const size = `${(h.r * 2).toFixed(2)} mm`
    if (h.via) return { title: 'Via', detail: `${size} drill, ${((h.reach ?? h.r) * 2).toFixed(2)} mm across` }
    const owner = h.part !== undefined ? ` of ${partLabel(board, h.part)}${h.pad ? ` pad ${h.pad}` : ''}` : ''
    return {
      title: `${h.plated ? 'Plated' : 'Unplated'} hole${owner}`,
      detail: `${size} ${h.x2 !== undefined ? 'slot' : 'drill'}`,
    }
  }
  const item = board.items[picked.item]
  const layer = board.layers[item.layer]
  const where = layer.label && layer.label !== layer.name ? `${layerTitle(layer)} (${layer.label})` : layerTitle(layer)
  const part = partLabel(board, item.part)
  switch (item.kind) {
    case 'pad':
      return { title: part ? `${part} pad ${item.pad ?? ''}`.trim() : 'Pad', detail: where }
    case 'track':
      return {
        title: 'Track',
        detail: `${item.shape.t === 'line' && item.shape.w > 0 ? `${item.shape.w.toFixed(3).replace(/\.?0+$/, '')} mm on ` : ''}${where}`,
      }
    case 'zone':
      return { title: item.shape.t === 'line' && item.shape.w === 0 ? 'Zone outline' : 'Filled zone', detail: where }
    case 'text':
      return { title: part ? `Text of ${part}` : 'Text', detail: where }
    default:
      return { title: part ? `${part} drawing` : 'Drawing', detail: where }
  }
}

const NO_MARKERS: Marker[] = []

export interface FocusPoint {
  x: number
  y: number
  n: number
}

export default function BoardPane({
  board,
  controls,
  markers = NO_MARKERS,
  focus,
  selectedParts,
  onPickPart,
  views,
}: {
  board: Board
  controls: BoardControls
  markers?: Marker[]
  focus?: FocusPoint | null
  // Parts chosen outside the board, such as from a BOM table, drawn as the selection until something is clicked.
  selectedParts?: number[] | null
  // Called with the part of whatever is clicked on the board, or null.
  onPickPart?: (part: number | null) => void
  // The Board, 3D and Schematic switch, shown at the top of the sidebar.
  views?: ReactNode
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [surface, setSurface] = useState<BoardCanvas | null>(null)
  const [visible, setVisible] = useState<boolean[]>(() => startingLayers(board))
  const [showLabels, setShowLabels] = useState(true)
  const allLabels = useMemo(() => partLabels(board), [board])
  // A side's references show while its silkscreen does.
  const labels = useMemo(() => {
    if (!showLabels) return []
    const silk = (side: 'top' | 'bottom') =>
      board.layers.some((l, i) => visible[i] && l.kind === 'silk' && l.side === side)
    const top = silk('top')
    const bottom = silk('bottom')
    return allLabels.filter((l) => (l.side === 'bottom' ? bottom : top))
  }, [showLabels, allLabels, board, visible])
  // Viewed from bottom · mirrored; and copper pours shown or left out.
  const [flipped, setFlipped] = useState(false)
  const [fills, setFills] = useState(true)
  const hasZones = useMemo(() => board.items.some((i) => i.kind === 'zone'), [board])
  const [picked, setPicked] = useState<Selected>(null)
  useEscape(picked !== null, () => setPicked(null))
  const [side, setSide] = useState<Side>('layers')
  const [filter, setFilter] = useState('')
  const [points, setPoints] = useState<MeasurePoint[]>([])
  const [scope, setScope] = useState<Scope>('all')
  const [links, setLinks] = useState<Connectivity | null>(null)
  const compiled = useMemo<CompiledBoard>(() => compileBoard(board), [board])
  const noZones = useMemo<CompiledBoard | null>(() => {
    if (fills) return null
    const perLayer: number[][] = board.layers.map(() => [])
    board.items.forEach((item, i) => item.kind !== 'zone' && perLayer[item.layer]?.push(i))
    return { layers: perLayer.map((ix) => compileItems(board.items, ix)), holes: compiled.holes }
  }, [board, compiled, fills])
  const picker = useMemo(() => new BoardPicker(board), [board])

  useEffect(() => {
    let live = true
    connectivity(board).then(
      (result) => live && setLinks(result),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [board])

  const showHoles = useMemo(
    () => board.layers.some((l, i) => visible[i] && (l.kind === 'copper' || l.kind === 'edge')),
    [board, visible],
  )

  useEffect(() => {
    if (selectedParts) setPicked(null)
  }, [selectedParts])

  const highlight = useMemo<Highlight | null>(() => {
    if (!picked && selectedParts?.length) {
      const chosen = new Set(selectedParts)
      return {
        items: board.items.flatMap((it, i) => (it.part !== undefined && chosen.has(it.part) ? [i] : [])),
        holes: board.holes.flatMap((h, i) => (h.part !== undefined && chosen.has(h.part) ? [i] : [])),
      }
    }
    if (!picked) return null
    if ('part' in picked)
      return {
        items: board.items.flatMap((it, i) => (it.part === picked.part ? [i] : [])),
        holes: board.holes.flatMap((h, i) => (h.part === picked.part ? [i] : [])),
      }
    if ('net' in picked)
      return {
        items: board.items.flatMap((it, i) => (it.net === picked.net ? [i] : [])),
        holes: board.holes.flatMap((h, i) => (h.net === picked.net ? [i] : [])),
      }
    if ('hole' in picked) {
      const g = links?.holeGroup[picked.hole] ?? -1
      if (g < 0 || !links) return { items: [], holes: [picked.hole] }
      return {
        items: board.items.flatMap((_, i) => (links.group[i] === g ? [i] : [])),
        holes: board.holes.flatMap((_, i) => (links.holeGroup[i] === g ? [i] : [])),
      }
    }
    const item = board.items[picked.item]
    const copper = board.layers[item.layer].kind === 'copper'
    if (!copper) {
      if (item.part === undefined) return { items: [picked.item], holes: [] }
      return {
        items: board.items.flatMap((it, i) => (it.part === item.part ? [i] : [])),
        holes: board.holes.flatMap((h, i) => (h.part === item.part ? [i] : [])),
      }
    }
    if (!links) return { items: [picked.item], holes: [] }
    if (scope === 'layer') {
      const island = links.island[picked.item]
      if (island < 0) return { items: [picked.item], holes: [] }
      return { items: board.items.flatMap((_, i) => (links.island[i] === island ? [i] : [])), holes: [] }
    }
    const g = links.group[picked.item]
    // An unfilled zone's outline isn't copper, so it joins nothing.
    if (g < 0) return { items: [picked.item], holes: [] }
    return {
      items: board.items.flatMap((_, i) => (links.group[i] === g ? [i] : [])),
      holes: board.holes.flatMap((_, i) => (links.holeGroup[i] === g ? [i] : [])),
    }
  }, [picked, links, scope, board, selectedParts])

  const selection = useMemo(() => {
    if (!highlight) return null
    const perLayer: number[][] = board.layers.map(() => [])
    for (const i of highlight.items)
      if (fills || board.items[i].kind !== 'zone') perLayer[board.items[i].layer]?.push(i)
    return {
      layers: perLayer.map((ix) => (ix.length ? compileItems(board.items, ix) : null)),
      holes: highlight.holes.length ? compileHoles(highlight.holes.map((h) => board.holes[h])) : null,
      outline: null,
    }
  }, [highlight, board, fills])

  useEffect(() => {
    if (!canvas.current) return
    setSurface(new BoardCanvas(canvas.current, board, compiled))
  }, [board, compiled])

  const bounds = useMemo<Bounds>(() => {
    if (hasArea(board.bounds)) return board.bounds
    const b = emptyBounds()
    for (const item of board.items) shapeBounds(item.shape, b)
    return hasArea(b) ? b : { minX: 0, minY: 0, maxX: 10, maxY: 10 }
  }, [board])

  const stage = useStage(canvas, {
    surface,
    bounds,
    flipped: flipped,
    background: BOARD_BACKGROUND,
    draw: (view) => {
      if (!surface) return
      surface.compiled = noZones ?? compiled
      surface.render({ view, visible, holes: showHoles, labels, selection, markers, measure: points })
    },
    onClick: (sx, sy, view) => {
      const p = stage.world(sx, sy)
      if (!p) return
      if (controls.measuring) {
        setPoints((current) => addMeasurePoint(current, snapPoint(board, visible, p.x, p.y, 8 / view.zoom)))
        return
      }
      const hit = picker.pick(p.x, p.y, 4 / view.zoom, visible, view.flipped, showHoles)
      const shown = hit && 'item' in hit && !fills && board.items[hit.item].kind === 'zone' ? null : hit
      setPicked(shown)
      onPickPart?.(
        shown ? (('item' in shown ? board.items[shown.item].part : board.holes[shown.hole].part) ?? null) : null,
      )
    },
  })

  useEffect(() => stage.request(), [stage, visible, selection, showHoles, noZones, surface, markers, points, labels])
  useEffect(() => {
    if (!controls.measuring) setPoints([])
  }, [controls.measuring])
  useEffect(() => {
    if (focus && surface) stage.zoomTo({ minX: focus.x - 2, minY: focus.y - 2, maxX: focus.x + 2, maxY: focus.y + 2 })
  }, [stage, focus, surface])
  useEffect(() => stage.setFlipped(flipped), [stage, flipped])
  useEffect(() => setPicked(null), [board])

  const order = useMemo(() => listOrder(board.layers), [board])
  const toggle = useCallback((index: number) => setVisible((v) => v.map((on, i) => (i === index ? !on : on))), [])
  const only = useCallback((test: (i: number) => boolean) => setVisible(board.layers.map((_, i) => test(i))), [board])

  const info = picked ? describe(board, picked) : null
  const connected = useMemo(() => {
    if (!highlight || !picked) return null
    const pins = new Map<string, { part: number; pads: Set<string> }>()
    const nets = new Set<string>()
    const layers = new Set<number>()
    let tracks = 0
    for (const i of highlight.items) {
      const item = board.items[i]
      if (item.net !== undefined) nets.add(board.nets[item.net])
      layers.add(item.layer)
      if (item.kind === 'track') tracks++
      if (
        item.part !== undefined &&
        (item.pad !== undefined || item.kind === 'pad') &&
        board.layers[item.layer].kind === 'copper'
      ) {
        const ref = partLabel(board, item.part)
        const entry = pins.get(ref) ?? { part: item.part, pads: new Set<string>() }
        if (item.pad !== undefined) entry.pads.add(item.pad)
        pins.set(ref, entry)
      }
    }
    let vias = 0
    for (const h of highlight.holes) {
      const hole = board.holes[h]
      if (hole.via) vias++
      if (hole.net !== undefined) nets.add(board.nets[hole.net])
      if (hole.part !== undefined && (hole.pad !== undefined || hole.plated)) {
        const ref = partLabel(board, hole.part)
        const entry = pins.get(ref) ?? { part: hole.part, pads: new Set<string>() }
        if (hole.pad !== undefined) entry.pads.add(hole.pad)
        pins.set(ref, entry)
      }
    }
    const list = [...pins]
      .map(([ref, { part, pads }]) => ({
        ref,
        part,
        pads: [...pads].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
      }))
      .sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }))
    return { list, nets: [...nets].filter(Boolean), layers: layers.size, tracks, vias }
  }, [highlight, picked, board])

  const copperPick =
    picked &&
    (('hole' in picked && board.holes[picked.hole].plated) ||
      ('item' in picked && board.layers[board.items[picked.item].layer].kind === 'copper'))
  const netPick = picked !== null && 'net' in picked
  // The part behind what is selected, for its details card.
  const cardPart =
    picked === null || 'net' in picked
      ? undefined
      : 'part' in picked
        ? picked.part
        : 'item' in picked
          ? board.items[picked.item].part
          : board.holes[picked.hole].part

  const query = filter.trim().toLowerCase()
  const partRows = useMemo(
    () =>
      board.parts
        .map((part, index) => ({ part, index }))
        .filter(({ part }) => part.ref || part.value)
        .sort((a, b) => natural(a.part.ref, b.part.ref)),
    [board],
  )
  const netRows = useMemo(() => {
    const counts = new Array<number>(board.nets.length).fill(0)
    for (const item of board.items) if (item.net !== undefined) counts[item.net]++
    return board.nets
      .map((name, index) => ({ name, index, count: counts[index] }))
      .filter((n) => n.name && n.count > 0)
      .sort((a, b) => natural(a.name, b.name))
  }, [board])
  const choosePart = (index: number) => {
    setPicked({ part: index })
    onPickPart?.(index)
    const b = partBounds(board, index)
    if (b) stage.zoomTo(b)
  }

  return (
    <div className="hurt-pcb__body">
      <aside className="hurt-pcb__side" aria-label="Board">
        <div className="hurt-pcb__view">
          {views}
          <div className="hurt-pcb__row">
            <button
              type="button"
              className={flipped ? 'hurt-pcb__btn is-grow is-flipped' : 'hurt-pcb__btn is-grow'}
              aria-pressed={flipped}
              onClick={() => setFlipped(!flipped)}
            >
              {flipped ? 'Board flipped' : 'Flip board view'}
            </button>
            <button type="button" className="hurt-pcb__btn" onClick={() => stage.fit(true)} title="Fit the board">
              Fit
            </button>
          </div>
          <div className="hurt-pcb__row">
            {allLabels.length > 0 && (
              <button
                type="button"
                className="hurt-pcb__btn is-grow"
                aria-pressed={showLabels}
                onClick={() => setShowLabels(!showLabels)}
              >
                Labels
              </button>
            )}
            {hasZones && (
              <button
                type="button"
                className="hurt-pcb__btn is-grow"
                aria-pressed={fills}
                onClick={() => setFills(!fills)}
              >
                Copper pours
              </button>
            )}
          </div>
        </div>
        <div className="hurt-pcb__tabs" role="tablist">
          {(['layers', 'parts', 'nets'] as const).map((tab) =>
            tab === 'parts' && partRows.length === 0 ? null : tab === 'nets' && netRows.length === 0 ? null : (
              <button
                key={tab}
                type="button"
                role="tab"
                aria-selected={side === tab}
                onClick={() => {
                  setSide(tab)
                  setFilter('')
                }}
              >
                {tab === 'layers' ? (
                  'Layers'
                ) : (
                  <>
                    {tab === 'parts' ? 'Parts' : 'Nets'}{' '}
                    <span>{tab === 'parts' ? partRows.length : netRows.length}</span>
                  </>
                )}
              </button>
            ),
          )}
        </div>
        {side === 'layers' ? (
          <>
            <div className="hurt-pcb__presets">
              <span>
                {visible.every(Boolean) ? (
                  <button type="button" onClick={() => only(() => false)}>
                    Hide all
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      only(() => true)
                      setFills(true)
                      setShowLabels(true)
                    }}
                  >
                    Show all
                  </button>
                )}
              </span>
              <span>Double-click a layer to show it alone</span>
            </div>
            {order.map((index) => {
              const layer = board.layers[index]
              const { color } = layerColor(layer)
              const count = compiled.layers[index]?.count ?? 0
              return (
                <label
                  key={index}
                  className={['hurt-pcb__layer', count ? '' : 'is-empty', visible[index] ? '' : 'is-off']
                    .filter(Boolean)
                    .join(' ')}
                  title={[layer.name, layer.label !== layer.name && layer.label].filter(Boolean).join(' · ')}
                  onDoubleClick={(e) => {
                    e.preventDefault()
                    only((i) => i === index)
                  }}
                >
                  <input type="checkbox" checked={visible[index]} onChange={() => toggle(index)} />
                  <span className="hurt-pcb__swatch" style={{ background: color }} />
                  <span className="hurt-pcb__layer-text">{layerTitle(layer)}</span>
                </label>
              )
            })}
          </>
        ) : (
          <>
            <input
              className="hurt-pcb__filter"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={side === 'parts' ? 'Filter parts' : 'Filter nets'}
              aria-label={side === 'parts' ? 'Filter parts' : 'Filter nets'}
            />
            <ul className={side === 'parts' ? 'hurt-pcb__list is-parts' : 'hurt-pcb__list'}>
              {side === 'parts'
                ? partRows
                    .filter(
                      ({ part }) =>
                        !query || [part.ref, part.value, part.footprint].some((t) => t?.toLowerCase().includes(query)),
                    )
                    .map(({ part, index }) => (
                      <li key={index}>
                        <button
                          type="button"
                          aria-pressed={picked !== null && 'part' in picked && picked.part === index}
                          onClick={() => choosePart(index)}
                        >
                          <span>{part.ref || '—'}</span>
                          <span>
                            {[part.value, part.footprint?.split(':').pop(), part.side === 'bottom' ? 'bottom' : '']
                              .filter(Boolean)
                              .join(' · ')}
                          </span>
                        </button>
                      </li>
                    ))
                : netRows
                    .filter((n) => !query || n.name.toLowerCase().includes(query))
                    .map((n) => (
                      <li key={n.index}>
                        <button
                          type="button"
                          aria-pressed={picked !== null && 'net' in picked && picked.net === n.index}
                          onClick={() => setPicked({ net: n.index })}
                        >
                          <span>{n.name}</span>
                          <span>{n.count}</span>
                        </button>
                      </li>
                    ))}
            </ul>
          </>
        )}
      </aside>
      <div className={flipped ? 'hurt-pcb__stage is-flipped' : 'hurt-pcb__stage'}>
        <canvas ref={canvas} className="hurt-pcb__canvas" />
        {flipped && <p className="hurt-pcb__flipped">Viewed from bottom · mirrored</p>}
        {controls.measuring && (
          <div className="hurt-pcb__readout">
            <MeasureReadout points={points} pxPerMm={1} subject="board" />
          </div>
        )}
        {info && (
          <div className="hurt-pcb__info" role="region" aria-label="Selection">
            <div className="hurt-pcb__info-head">
              <div>
                <strong>{info.title}</strong>
                <span>{info.detail}</span>
              </div>
              <button
                type="button"
                className="hurt-pcb__close"
                aria-label="Clear selection"
                onClick={() => setPicked(null)}
              >
                ×
              </button>
            </div>
            {connected && connected.nets.length > 0 && copperPick && (
              <p className={connected.nets.length > 1 ? 'hurt-pcb__nets is-warn' : 'hurt-pcb__nets'}>
                {connected.nets.length > 1 ? 'Nets joined here: ' : 'Net '}
                {connected.nets.join(', ')}
              </p>
            )}
            {(copperPick || netPick) && (
              <>
                {!netPick && (
                  <div className="hurt-pcb__scope" role="group" aria-label="Connected on">
                    <button type="button" aria-pressed={scope === 'layer'} onClick={() => setScope('layer')}>
                      This layer
                    </button>
                    <button type="button" aria-pressed={scope === 'all'} onClick={() => setScope('all')}>
                      All layers
                    </button>
                  </div>
                )}
                {!links && !netPick ? (
                  <p className="hurt-pcb__muted">Working out what is connected…</p>
                ) : connected ? (
                  <>
                    <p className="hurt-pcb__muted">
                      {[
                        `${highlight?.items.length ?? 0} copper shapes`,
                        connected.tracks ? `${connected.tracks} tracks` : '',
                        connected.vias ? `${connected.vias} vias` : '',
                        `${connected.layers} ${connected.layers === 1 ? 'layer' : 'layers'}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </p>
                    {connected.list.length > 0 ? (
                      <>
                        <p className="hurt-pcb__label">Connected to</p>
                        <ul className="hurt-pcb__pins">
                          {connected.list.map(({ ref, part, pads }) => (
                            <li key={ref}>
                              <button
                                type="button"
                                onClick={() => {
                                  const b = board.parts[part]?.bbox
                                  if (b) stage.zoomTo(b)
                                }}
                              >
                                <span>{ref}</span>
                                <span>
                                  {pads.length === 0
                                    ? ''
                                    : pads.length === 1
                                      ? `pad ${pads[0]}`
                                      : `pads ${pads.join(', ')}`}
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                      </>
                    ) : (
                      board.parts.length > 0 && <p className="hurt-pcb__muted">Not connected to any part's pads.</p>
                    )}
                  </>
                ) : null}
              </>
            )}
            {cardPart !== undefined && <PartCard board={board} part={cardPart} />}
          </div>
        )}
      </div>
    </div>
  )
}

function PartCard({ board, part }: { board: Board; part: number }) {
  const p = board.parts[part]
  if (!p) return null
  const rows: [string, string][] = [
    ['Reference', p.ref],
    ['Value', p.value ?? ''],
    ['Footprint', p.footprint ?? ''],
    ['Side', p.side === 'bottom' ? 'Bottom' : 'Top'],
    ['Position', `${mm(p.x)}, ${mm(p.y)}`],
    ['Rotation', `${Number(p.rotation.toFixed(2))}°`],
    ...(p.props ?? []),
  ]
  return (
    <>
      <p className="hurt-pcb__label">Part</p>
      <dl className="hurt-pcb__props">
        {rows
          .filter(([, value]) => value)
          .map(([key, value], i) => (
            <div key={`${key}-${i}`}>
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
    </>
  )
}
