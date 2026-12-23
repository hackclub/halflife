import {
  emptyBounds,
  shapeBounds,
  type Board,
  type Bounds,
  type Hole,
  type Item,
  type Sheet,
  type SchShape,
  type Shape,
} from './model'
import { SCHEMATIC_INK, SCHEMATIC_MUTED, SCHEMATIC_TINT } from './palette'

// Shapes batched into a few Path2D objects per chunk of consecutive items, so a frame is a handful of fill and stroke
// calls per layer rather than one per pad or track. Chunks carry their bounds so off-screen ones are skipped.

export interface Strokes {
  w: number
  path: Path2D
}

export interface Chunk {
  bounds: Bounds
  fill: Path2D | null
  strokes: Strokes[]
  hairlines: Path2D | null
  clear: boolean
}

export interface CompiledLayer {
  chunks: Chunk[]
  hasClear: boolean
  count: number
}

const CHUNK = 384

function signedArea(ring: Float64Array) {
  let a = 0
  const n = ring.length
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) a += ring[j] * ring[i + 1] - ring[i] * ring[j + 1]
  return a / 2
}

// Outlines wind one way and holes the other, so one nonzero fill draws a whole layer's polygons, holes included,
// even where shapes overlap.
function addRing(path: Path2D, ring: Float64Array, positive: boolean) {
  const n = ring.length
  if (n < 6) return
  if (signedArea(ring) >= 0 === positive) {
    path.moveTo(ring[0], ring[1])
    for (let i = 2; i < n; i += 2) path.lineTo(ring[i], ring[i + 1])
  } else {
    path.moveTo(ring[n - 2], ring[n - 1])
    for (let i = n - 4; i >= 0; i -= 2) path.lineTo(ring[i], ring[i + 1])
  }
  path.closePath()
}

function addPolyline(path: Path2D, pts: Float64Array) {
  if (pts.length === 2) {
    path.moveTo(pts[0], pts[1])
    path.lineTo(pts[0], pts[1])
    return
  }
  path.moveTo(pts[0], pts[1])
  for (let i = 2; i < pts.length; i += 2) path.lineTo(pts[i], pts[i + 1])
}

export class ShapeBatch {
  fill: Path2D | null = null
  strokes = new Map<number, Path2D>()
  hairlines: Path2D | null = null

  add(shape: Shape) {
    if (shape.t === 'poly') {
      const fill = (this.fill ??= new Path2D())
      shape.rings.forEach((ring, i) => addRing(fill, ring, i === 0))
    } else if (shape.t === 'circle') {
      if (shape.w > 0) {
        const path = this.#stroke(shape.w)
        path.moveTo(shape.x + shape.r, shape.y)
        path.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2)
      } else {
        const fill = (this.fill ??= new Path2D())
        fill.moveTo(shape.x + shape.r, shape.y)
        fill.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2)
      }
    } else if (shape.w > 0) addPolyline(this.#stroke(shape.w), shape.pts)
    else addPolyline((this.hairlines ??= new Path2D()), shape.pts)
  }

  #stroke(w: number) {
    const key = Math.round(w * 1e4) / 1e4
    let path = this.strokes.get(key)
    if (!path) this.strokes.set(key, (path = new Path2D()))
    return path
  }

  strokeList(): Strokes[] {
    return [...this.strokes].map(([w, path]) => ({ w, path }))
  }
}

export function compileItems(items: Item[], indices: number[]): CompiledLayer {
  const chunks: Chunk[] = []
  let batch = new ShapeBatch()
  let bounds = emptyBounds()
  let count = 0
  let clear = false
  let hasClear = false
  const flush = () => {
    if (count === 0) return
    chunks.push({ bounds, fill: batch.fill, strokes: batch.strokeList(), hairlines: batch.hairlines, clear })
    batch = new ShapeBatch()
    bounds = emptyBounds()
    count = 0
  }
  for (const i of indices) {
    const item = items[i]
    const itemClear = Boolean(item.clear)
    if (itemClear !== clear || count >= CHUNK) {
      flush()
      clear = itemClear
    }
    if (itemClear) hasClear = true
    batch.add(item.shape)
    shapeBounds(item.shape, bounds)
    count++
  }
  flush()
  return { chunks, hasClear, count: indices.length }
}

export interface CompiledHoles {
  viaRings: Path2D
  holes: Path2D
  slots: Strokes[]
  platedWalls: Strokes[]
  nonPlatedWalls: Strokes[]
  slotWalls: { w: number; path: Path2D; plated: boolean }[]
  count: number
}

// Holes are drawn the same way for every format: a via's ring, then the hole itself in the board's background, with
// a thin coloured wall for pad holes.
export function compileHoles(holes: Hole[]): CompiledHoles {
  const viaRings = new Path2D()
  const round = new Path2D()
  const slots = new ShapeBatch()
  const plated = new ShapeBatch()
  const nonPlated = new ShapeBatch()
  const slotWalls: { w: number; path: Path2D; plated: boolean }[] = []
  for (const h of holes) {
    const wall = Math.max(0.03, Math.min(0.1, h.r * 0.2))
    if (h.via && h.reach) {
      viaRings.moveTo(h.x + h.reach, h.y)
      viaRings.arc(h.x, h.y, h.reach, 0, Math.PI * 2)
    }
    if (h.x2 !== undefined && h.y2 !== undefined) {
      const pts = new Float64Array([h.x, h.y, h.x2, h.y2])
      slots.add({ t: 'line', pts, w: h.r * 2 })
      if (!h.via) {
        const outline = new Path2D()
        addPolyline(outline, pts)
        slotWalls.push({ w: h.r * 2, path: outline, plated: h.plated })
      }
    } else {
      round.moveTo(h.x + h.r, h.y)
      round.arc(h.x, h.y, h.r, 0, Math.PI * 2)
      if (!h.via) (h.plated ? plated : nonPlated).add({ t: 'circle', x: h.x, y: h.y, r: h.r - wall / 2, w: wall })
    }
  }
  return {
    viaRings,
    holes: round,
    slots: slots.strokeList(),
    platedWalls: plated.strokeList(),
    nonPlatedWalls: nonPlated.strokeList(),
    slotWalls,
    count: holes.length,
  }
}

export interface CompiledBoard {
  layers: CompiledLayer[]
  holes: CompiledHoles
}

export function compileBoard(board: Board): CompiledBoard {
  const perLayer: number[][] = board.layers.map(() => [])
  board.items.forEach((item, i) => perLayer[item.layer]?.push(i))
  return {
    layers: perLayer.map((indices) => compileItems(board.items, indices)),
    holes: compileHoles(board.holes),
  }
}

export interface SheetChunk {
  bounds: Bounds
  fills: { color: string; path: Path2D }[]
  strokes: { color: string; w: number; path: Path2D }[]
  hairlines: { color: string; path: Path2D }[]
}

// KiCad's pin number colour, in the forms the formats write it.
const PIN_NUMBER = new Set(['#a90000', 'rgb(169, 0, 0)', 'rgba(169, 0, 0, 1)'])

function isLight(color: string) {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)
  const rgb = hex
    ? [0, 2, 4].map((i) => parseInt(hex[1].slice(i, i + 2), 16))
    : (/rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color)?.slice(1, 4).map(Number) ?? [0, 0, 0])
  return rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11 > 200
}

// Every format's colours folded into pcbview.io's: one dark ink, a grey for the drawing sheet and pin numbers, and a
// pale tint for filled bodies.
function ink(s: SchShape) {
  return s.role === 'frame' || PIN_NUMBER.has(s.color) ? SCHEMATIC_MUTED : SCHEMATIC_INK
}

function paint(s: SchShape) {
  if (!s.fill) return undefined
  if (isLight(s.fill)) return SCHEMATIC_TINT
  return ink(s)
}

export function compileSheet(sheet: Sheet, only?: Set<number>): SheetChunk[] {
  const chunks: SheetChunk[] = []
  let fills = new Map<string, Path2D>()
  let strokes = new Map<string, { color: string; w: number; path: Path2D }>()
  let hairlines = new Map<string, Path2D>()
  let bounds = emptyBounds()
  let count = 0
  const flush = () => {
    if (count === 0) return
    chunks.push({
      bounds,
      fills: [...fills].map(([color, path]) => ({ color, path })),
      strokes: [...strokes.values()],
      hairlines: [...hairlines].map(([color, path]) => ({ color, path })),
    })
    fills = new Map()
    strokes = new Map()
    hairlines = new Map()
    bounds = emptyBounds()
    count = 0
  }
  sheet.shapes.forEach((s, index) => {
    if (only && !only.has(index)) return
    if (count >= CHUNK) flush()
    const shape = s.shape
    shapeBounds(shape, bounds)
    count++
    const fill = paint(s)
    const color = ink(s)
    if (fill && shape.t !== 'line') {
      let path = fills.get(fill)
      if (!path) fills.set(fill, (path = new Path2D()))
      if (shape.t === 'poly') shape.rings.forEach((ring, i) => addRing(path, ring, i === 0))
      else {
        path.moveTo(shape.x + shape.r, shape.y)
        path.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2)
      }
      return
    }
    const w = shape.t === 'poly' ? 0 : shape.w
    let path: Path2D
    if (w > 0) {
      const key = `${color}|${Math.round(w * 1e4)}`
      let entry = strokes.get(key)
      if (!entry) strokes.set(key, (entry = { color, w, path: new Path2D() }))
      path = entry.path
    } else {
      let entry = hairlines.get(color)
      if (!entry) hairlines.set(color, (entry = new Path2D()))
      path = entry
    }
    if (shape.t === 'line') addPolyline(path, shape.pts)
    else if (shape.t === 'circle') {
      path.moveTo(shape.x + shape.r, shape.y)
      path.arc(shape.x, shape.y, shape.r, 0, Math.PI * 2)
    } else for (const ring of shape.rings) addRing(path, ring, true)
  })
  flush()
  return chunks
}
