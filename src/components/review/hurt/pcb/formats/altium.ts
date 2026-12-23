import { strokeText } from '../../vendor/kicanvas-extract.js'
import { insideRings, segmentDistance } from '../geom'
import {
  emptyBounds,
  grow,
  hasArea,
  shapeBounds,
  type Board,
  type BoardLayer,
  type Bounds,
  type Design,
  type Hole,
  type Item,
  type ItemKind,
  type Part,
  type Schematic,
  type Shape,
  type Sheet,
} from '../model'
import {
  LAYER_ID_OF,
  LAYER_IDS,
  readPcbDoc,
  type PadLayerShape,
  type PcbModel,
  type PcbPad,
  type PcbText,
  type PlaneConnect,
} from '../../viewers/altium/pcb'
import { readSchDoc, type SchDocument } from '../../viewers/altium/schematic'
import type { Point } from '../../viewers/altium/records'

// Altium PcbDocs and SchDocs onto the shared model: Altium's layers become KiCad's (TOP F.Cu, MIDn and the planes in
// stack order In1.Cu…, BOTTOM B.Cu, overlays SilkS, solder Mask, paste Paste, mechanical User.n, keep-out Margin),
// internal planes are drawn KiCad-style as poured copper with the drawn shapes and the clearances around other nets'
// holes cut out of it, and a project's schematics become one sheet per SchDoc.

const MM = 0.0254
const ARC_STEP = 6
const EDGE_WIDTH = 0.1
const PLANE_GAP = 0.02
const OUTLINE_LAYER = /outline|board[ _-]?shape|edge[ _-]?cut|^edges?$/i

const FIXED: Record<string, Omit<BoardLayer, 'label'>> = {
  TOP: { name: 'F.Cu', kind: 'copper', side: 'top' },
  BOTTOM: { name: 'B.Cu', kind: 'copper', side: 'bottom' },
  TOPOVERLAY: { name: 'F.SilkS', kind: 'silk', side: 'top' },
  BOTTOMOVERLAY: { name: 'B.SilkS', kind: 'silk', side: 'bottom' },
  TOPSOLDER: { name: 'F.Mask', kind: 'mask', side: 'top' },
  BOTTOMSOLDER: { name: 'B.Mask', kind: 'mask', side: 'bottom' },
  TOPPASTE: { name: 'F.Paste', kind: 'paste', side: 'top' },
  BOTTOMPASTE: { name: 'B.Paste', kind: 'paste', side: 'bottom' },
  KEEPOUT: { name: 'Margin', kind: 'margin', side: 'none' },
  DRILLGUIDE: { name: 'Dwgs.User', kind: 'user', side: 'none' },
  DRILLDRAWING: { name: 'Dwgs.User', kind: 'user', side: 'none' },
}

const X = (v: number) => v * MM
const Y = (v: number) => -v * MM

function ring(points: Point[]): Float64Array {
  const out = new Float64Array(points.length * 2)
  points.forEach((p, i) => {
    out[i * 2] = X(p.x)
    out[i * 2 + 1] = Y(p.y)
  })
  return out
}

function closed(points: Point[]): Float64Array {
  const first = points[0]
  const last = points[points.length - 1]
  return ring(first && last && (first.x !== last.x || first.y !== last.y) ? [...points, first] : points)
}

function arcPoints(cx: number, cy: number, r: number, start: number, end: number): Point[] {
  let sweep = end - start
  if (sweep <= 0) sweep += 360
  const steps = Math.max(2, Math.ceil(sweep / ARC_STEP))
  const out: Point[] = []
  for (let i = 0; i <= steps; i++) {
    const a = ((start + (sweep * i) / steps) * Math.PI) / 180
    out.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
  }
  return out
}

function rotate(x: number, y: number, deg: number) {
  const a = (deg * Math.PI) / 180
  const c = Math.cos(a)
  const s = Math.sin(a)
  return { x: x * c - y * s, y: x * s + y * c }
}

// A pad's copper on one layer, grown by `grow` mils on every side (for mask and paste openings).
function padShape(x: number, y: number, rotation: number, layer: PadLayerShape, extra = 0): Shape | null {
  const sx = layer.sx + extra * 2
  const sy = layer.sy + extra * 2
  if (!(sx > 0 && sy > 0)) return null
  const min = Math.min(sx, sy)
  if (layer.shape === 'round') {
    if (Math.abs(sx - sy) < 1e-6) return { t: 'circle', x: X(x), y: Y(y), r: X(sx / 2), w: 0 }
    const half = (Math.max(sx, sy) - min) / 2
    const a = sx > sy ? rotate(half, 0, rotation) : rotate(0, half, rotation)
    return {
      t: 'line',
      pts: ring([
        { x: x - a.x, y: y - a.y },
        { x: x + a.x, y: y + a.y },
      ]),
      w: X(min),
    }
  }
  const hx = sx / 2
  const hy = sy / 2
  let local: Point[]
  if (layer.shape === 'octagon') {
    const c = min / 4
    local = [
      { x: -hx + c, y: -hy },
      { x: hx - c, y: -hy },
      { x: hx, y: -hy + c },
      { x: hx, y: hy - c },
      { x: hx - c, y: hy },
      { x: -hx + c, y: hy },
      { x: -hx, y: hy - c },
      { x: -hx, y: -hy + c },
    ]
  } else if (layer.shape === 'roundrect' && layer.corner > 0) {
    const r = Math.min(min / 2, Math.min(layer.sx, layer.sy) * layer.corner + Math.max(0, extra))
    local = []
    const corners: [number, number, number][] = [
      [hx - r, -hy + r, -90],
      [hx - r, hy - r, 0],
      [-hx + r, hy - r, 90],
      [-hx + r, -hy + r, 180],
    ]
    for (const [cx, cy, start] of corners)
      for (let i = 0; i <= 6; i++) {
        const a = ((start + 15 * i) * Math.PI) / 180
        local.push({ x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) })
      }
  } else
    local = [
      { x: -hx, y: -hy },
      { x: hx, y: -hy },
      { x: hx, y: hy },
      { x: -hx, y: hy },
    ]
  return {
    t: 'poly',
    rings: [ring(local.map((p) => rotate(p.x, p.y, rotation)).map((p) => ({ x: x + p.x, y: y + p.y })))],
  }
}

// Polygons around circles, with their edges (not just their corners) at least r from the centre.
// Altium text laid out like KiCad's importer does: free text from its bottom left, frame text justified inside its
// box (wrapped to the box's width), nudged for where KiCad's stroke font puts its baseline, then rotated about the
// text's position. Knocked-out text also gets the box it is cleared from.
function layoutText(t: PcbText, text: string) {
  // TrueType heights are a whole line; KiCad scales them like this to its capitals.
  const size = X(t.height) * (t.trueType ? (/arial/i.test(t.font) ? 0.63 : 0.5) : 1)
  const thickness = t.trueType || !(t.strokeWidth > 0) ? size * 0.12 : X(t.strokeWidth)
  const measure = (line: string) => {
    let min = Infinity
    let max = -Infinity
    for (const pts of strokeText(line || ' ', 0, 0, { size, thickness }))
      for (let i = 0; i < pts.length; i += 2) {
        min = Math.min(min, pts[i])
        max = Math.max(max, pts[i])
      }
    return Number.isFinite(min) ? max - min : 0
  }
  let h: 'left' | 'center' | 'right' = 'left'
  let v: 'top' | 'center' | 'bottom' = 'bottom'
  let dx = 0
  let dy = 0
  let body = text
  const f = t.frame
  const sign = t.mirrored ? -1 : 1
  if (f) {
    const width = Math.max(0, f.width - f.margin * 2)
    const height = Math.max(0, f.height - f.margin * 2)
    const j = f.justify >= 1 && f.justify <= 9 ? f.justify : 3
    h = j <= 3 ? 'left' : j <= 6 ? 'center' : 'right'
    v = (['top', 'center', 'bottom'] as const)[(j - 1) % 3]
    dx = sign * (f.margin + (h === 'center' ? width / 2 : h === 'right' ? width : 0))
    dy = f.margin + (v === 'top' ? height : v === 'center' ? height / 2 : 0)
    // Word wrap at the box's width.
    const room = X(width)
    if (room > 0)
      body = text
        .split('\n')
        .flatMap((paragraph) => {
          const out: string[] = []
          let current = ''
          for (const word of paragraph.split(' ')) {
            const next = current ? `${current} ${word}` : word
            if (current && measure(next) > room) {
              out.push(current)
              current = word
            } else current = next
          }
          out.push(current)
          return out
        })
        .slice(0, 500)
        .join('\n')
  }
  // KiCad's stroke font sits a little off the line Altium measures from.
  const baseline = { top: 0.0407, center: -0.0355, bottom: -0.1225 }[v] * (size / MM)
  const at = rotate(dx, dy + baseline, t.rotation)
  let lines: Float64Array[]
  try {
    lines = strokeText(body, X(t.x + at.x), Y(t.y + at.y), {
      size,
      thickness,
      angle: t.rotation,
      h,
      v,
      mirror: t.mirrored,
    })
  } catch {
    return null
  }
  let box: Float64Array | undefined
  if (t.inverted) {
    // The frame, or the text's own extent grown by the knockout margin, in the text's unrotated frame of reference.
    let local: { x0: number; y0: number; x1: number; y1: number }
    if (f) local = { x0: 0, y0: 0, x1: sign * f.width, y1: f.height }
    else {
      const m = t.inverted.margin
      const w = measure(body) / MM
      local = { x0: -sign * m, y0: -m - (size / MM) * 0.3, x1: sign * (w + m), y1: (size / MM) * 1.1 + m }
    }
    const corners = [
      [local.x0, local.y0],
      [local.x1, local.y0],
      [local.x1, local.y1],
      [local.x0, local.y1],
    ].map(([x, y]) => {
      const p = rotate(x, y, t.rotation)
      return { x: t.x + p.x, y: t.y + p.y }
    })
    box = ring(corners)
  }
  return { lines, thickness, box }
}

// The air gap of a thermal relief: arcs around the hole, broken where the spokes cross (at 45° and every 90° from it,
// or at 0° and 180° for two), as lines to clear from the plane.
function thermalRelief(x: number, y: number, r: number, c: PlaneConnect): Shape[] {
  const gap = X(c.gap)
  const radius = r + X(c.expansion) + gap / 2
  const spokes = c.entries === 2 ? [0, 180] : [45, 135, 225, 315]
  const half = ((X(c.conductor) + gap) / 2 / radius) * (180 / Math.PI)
  const out: Shape[] = []
  spokes.forEach((a, i) => {
    const from = a + half
    const to = (spokes[i + 1] ?? spokes[0] + 360) - half
    if (to <= from) return
    const steps = Math.max(2, Math.ceil((to - from) / 10))
    const pts = new Float64Array((steps + 1) * 2)
    for (let k = 0; k <= steps; k++) {
      const t = ((from + ((to - from) * k) / steps) * Math.PI) / 180
      pts[k * 2] = x + Math.cos(t) * radius
      pts[k * 2 + 1] = y - Math.sin(t) * radius
    }
    out.push({ t: 'line', pts, w: gap })
  })
  return out
}

function circleRing(x: number, y: number, r: number, steps = 16): Float64Array {
  r /= Math.cos(Math.PI / steps)
  const out = new Float64Array(steps * 2)
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2
    out[i * 2] = x + Math.cos(a) * r
    out[i * 2 + 1] = y + Math.sin(a) * r
  }
  return out
}

// Rings around holes for a plane's outline; rings that would overlap become one around their convex hull, since
// overlapping holes in one polygon would fill again where they cross.
function keepRings(holes: { x: number; y: number; x2: number; y2: number; r: number }[]): Float64Array[] {
  const parent = holes.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const cell = Math.max(0.5, ...holes.map((h) => h.r * 2 + Math.hypot(h.x2 - h.x, h.y2 - h.y)))
  const grid = new Map<string, number[]>()
  holes.forEach((h, i) => {
    const gx = Math.floor(h.x / cell)
    const gy = Math.floor(h.y / cell)
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const j of grid.get(`${gx + dx},${gy + dy}`) ?? []) {
          const o = holes[j]
          const d = segmentGap(h, o)
          if (d < h.r + o.r) parent[find(i)] = find(j)
        }
    const key = `${gx},${gy}`
    const list = grid.get(key)
    if (list) list.push(i)
    else grid.set(key, [i])
  })
  const clusters = new Map<number, number[]>()
  holes.forEach((_, i) => {
    const root = find(i)
    const list = clusters.get(root)
    if (list) list.push(i)
    else clusters.set(root, [i])
  })
  const out: Float64Array[] = []
  for (const members of clusters.values()) {
    if (members.length === 1) {
      const h = holes[members[0]]
      out.push(h.x2 !== h.x || h.y2 !== h.y ? capsuleRing(h.x, h.y, h.x2, h.y2, h.r) : circleRing(h.x, h.y, h.r))
      continue
    }
    const pts: [number, number][] = []
    for (const i of members) {
      const h = holes[i]
      for (const ring of [circleRing(h.x, h.y, h.r), circleRing(h.x2, h.y2, h.r)])
        for (let k = 0; k < ring.length; k += 2) pts.push([ring[k], ring[k + 1]])
    }
    out.push(hull(pts))
  }
  return out
}

function segmentGap(
  a: { x: number; y: number; x2: number; y2: number },
  b: { x: number; y: number; x2: number; y2: number },
) {
  const point = (px: number, py: number, s: typeof a) => {
    const dx = s.x2 - s.x
    const dy = s.y2 - s.y
    const len = dx * dx + dy * dy
    const t = len ? Math.max(0, Math.min(1, ((px - s.x) * dx + (py - s.y) * dy) / len)) : 0
    return Math.hypot(px - (s.x + dx * t), py - (s.y + dy * t))
  }
  return Math.min(point(a.x, a.y, b), point(a.x2, a.y2, b), point(b.x, b.y, a), point(b.x2, b.y2, a))
}

function hull(points: [number, number][]): Float64Array {
  const pts = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const cross = (o: [number, number], a: [number, number], b: [number, number]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])
  const lower: [number, number][] = []
  for (const p of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop()
    lower.push(p)
  }
  const upper: [number, number][] = []
  for (let i = pts.length - 1; i >= 0; i--) {
    const p = pts[i]
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop()
    upper.push(p)
  }
  return new Float64Array([...lower.slice(0, -1), ...upper.slice(0, -1)].flat())
}

function capsuleRing(x1: number, y1: number, x2: number, y2: number, r: number, steps = 8): Float64Array {
  r /= Math.cos(Math.PI / (2 * steps))
  const a = Math.atan2(y2 - y1, x2 - x1)
  const out: number[] = []
  for (let i = 0; i <= steps; i++) {
    const t = a - Math.PI / 2 + (Math.PI * i) / steps
    out.push(x2 + Math.cos(t) * r, y2 + Math.sin(t) * r)
  }
  for (let i = 0; i <= steps; i++) {
    const t = a + Math.PI / 2 + (Math.PI * i) / steps
    out.push(x1 + Math.cos(t) * r, y1 + Math.sin(t) * r)
  }
  return new Float64Array(out)
}

interface StackLayer {
  id: number
  plane: boolean
  layer: number
}

export function altiumBoard(model: PcbModel, title: string, parameters: Record<string, string> = {}): Board {
  const layers: BoardLayer[] = []
  const byName = new Map<string, number>()
  const items: Item[] = []
  const holes: Hole[] = []
  const notes = [...model.warnings]
  const nets = model.nets
  const label = (id: number | undefined) => (id === undefined ? undefined : model.layerNames[id]?.trim() || undefined)

  const addLayer = (layer: BoardLayer) => {
    let index = byName.get(layer.name)
    if (index === undefined) {
      index = layers.length
      layers.push(layer)
      byName.set(layer.name, index)
    }
    return index
  }

  // The copper stack runs from TOP down LAYERnNEXT to BOTTOM; files without one get the copper layers in use.
  const used = new Set<string>()
  for (const list of [model.tracks, model.arcs, model.fills, model.regions, model.pads])
    for (const p of list) used.add(p.layer)
  const chain: number[] = []
  for (let id: number | undefined = 1; id && !chain.includes(id) && chain.length < 64; id = model.layerNext[id]) {
    chain.push(id)
    if (id === 32) break
  }
  let ids = chain
  if (chain[chain.length - 1] !== 32) {
    const inner = [...used]
      .map((name) => LAYER_ID_OF[name])
      .filter((id) => (id >= 2 && id <= 31) || (id >= 39 && id <= 54))
      .sort((a, b) => a - b)
    ids = [1, ...inner, 32]
  }
  const stack: StackLayer[] = []
  ids.forEach((id, i) => {
    const plane = id >= 39 && id <= 54
    const name = id === 1 ? 'F.Cu' : id === 32 ? 'B.Cu' : `In${i}.Cu`
    const side = id === 1 ? 'top' : id === 32 ? 'bottom' : 'inner'
    const layer = addLayer({ name, kind: 'copper', side, label: label(id) })
    stack.push({ id, plane, layer })
  })
  const stackOf = new Map(stack.map((s) => [LAYER_IDS[s.id], s]))
  const signal = stack.filter((s) => !s.plane)

  let offStack = 0
  // Altium layer name to board layer index; -1 when it isn't drawn.
  const layerOf = new Map<string, number>()
  const target = (name: string): number => {
    let index = layerOf.get(name)
    if (index !== undefined) return index
    const id = LAYER_ID_OF[name]
    const copper = stackOf.get(name)
    if (copper) index = copper.layer
    // EasyEDA's Altium exports put the board outline on the keep-out layer, whatever they call it.
    else if (name === 'KEEPOUT' && (model.ascii || OUTLINE_LAYER.test(label(id) ?? '')))
      index = addLayer({ name: 'Edge.Cuts', kind: 'edge', side: 'none', label: label(id) })
    else if (FIXED[name]) index = addLayer({ ...FIXED[name], label: label(id) })
    else if (/^MECHANICAL\d+$/.test(name)) {
      const n = Number(name.slice(10))
      const altiumName = label(id)
      index = OUTLINE_LAYER.test(altiumName ?? '')
        ? addLayer({ name: 'Edge.Cuts', kind: 'edge', side: 'none', label: altiumName })
        : addLayer({ name: `User.${n}`, kind: 'user', side: 'none', label: altiumName ?? `Mechanical ${n}` })
    } else index = -1
    layerOf.set(name, index)
    return index
  }
  const isPlane = (name: string) => Boolean(stackOf.get(name)?.plane)
  const margin = () => addLayer({ ...FIXED.KEEPOUT, label: label(56) })

  const push = (layer: number, kind: ItemKind, shape: Shape, net = -1, part = -1, pad?: string, clear = false) => {
    if (layer < 0) return
    const item: Item = { layer, kind, shape }
    if (net >= 0 && net < nets.length) item.net = net
    if (part >= 0) item.part = part
    if (pad) item.pad = pad
    if (clear) item.clear = true
    items.push(item)
  }

  // Parts, indexed by Altium's component index.
  const parts: Part[] = []
  const partOf = new Map<number, number>()
  for (const c of model.components) {
    if (c.footprint === 'IMPORTED_IMAGE') continue
    partOf.set(c.index, parts.length)
    parts.push({
      ref: c.physical ?? c.designator,
      value: c.comment || undefined,
      footprint: c.footprint || undefined,
      side: c.layer === 'BOTTOM' ? 'bottom' : 'top',
      x: X(c.x),
      y: Y(c.y),
      rotation: c.rotation,
    })
  }
  const part = (component: number) => partOf.get(component) ?? -1

  // Shapes drawn on an internal plane remove copper from it, so they wait to be cut out of the plane.
  const planeCuts = new Map<number, Shape[]>()
  const cut = (name: string, shape: Shape) => {
    const layer = stackOf.get(name)!.layer
    const list = planeCuts.get(layer)
    if (list) list.push(shape)
    else planeCuts.set(layer, [shape])
  }
  const kindOn = (layer: number, copper: ItemKind, other: ItemKind = 'graphic') =>
    layers[layer]?.kind === 'copper' ? copper : other

  const place = (
    name: string,
    shape: Shape,
    o: { net: number; component: number; keepout?: boolean; polygon?: number },
    copperKind: ItemKind,
    outlineOnly?: Shape,
  ) => {
    if (name === 'KEEPOUT') return push(target(name), 'graphic', outlineOnly ?? shape)
    if (o.keepout) return push(margin(), 'graphic', outlineOnly ?? shape)
    if (name === 'MULTILAYER') {
      for (const s of signal) push(s.layer, copperKind, shape, o.net, part(o.component))
      return
    }
    if (isPlane(name)) return cut(name, shape)
    const layer = target(name)
    if (layer < 0) {
      if (/^(MID|PLANE)\d+$/.test(name)) offStack++
      return
    }
    push(layer, kindOn(layer, (o.polygon ?? -1) >= 0 ? 'zone' : copperKind), shape, o.net, part(o.component))
  }

  for (const t of model.tracks) {
    const pts = ring([
      { x: t.x1, y: t.y1 },
      { x: t.x2, y: t.y2 },
    ])
    place(t.layer, { t: 'line', pts, w: X(t.width) }, t, 'track')
  }
  for (const a of model.arcs) {
    if (!(a.r > 0)) continue
    const pts = ring(arcPoints(a.cx, a.cy, a.r, a.start, a.end))
    place(a.layer, { t: 'line', pts, w: X(a.width) }, a, 'track')
  }
  for (const f of model.fills) {
    const cx = (f.x1 + f.x2) / 2
    const cy = (f.y1 + f.y2) / 2
    const hx = Math.abs(f.x2 - f.x1) / 2
    const hy = Math.abs(f.y2 - f.y1) / 2
    const corners = [
      rotate(-hx, -hy, f.rotation),
      rotate(hx, -hy, f.rotation),
      rotate(hx, hy, f.rotation),
      rotate(-hx, hy, f.rotation),
    ].map((p) => ({ x: cx + p.x, y: cy + p.y }))
    place(f.layer, { t: 'poly', rings: [ring(corners)] }, f, 'graphic', {
      t: 'line',
      pts: closed(corners),
      w: EDGE_WIDTH,
    })
  }

  const edges: Point[][] = []
  const poured = new Set<number>()
  // Copper poured on inner layers: Altium drops pads and via rings that connect to nothing on an inner layer, and
  // pours there run up to the hole, so a pad or via ring inside another net's pour isn't there.
  const innerCopper: { layer: number; net: number; rings: Float64Array[]; bounds: Bounds }[] = []
  const removed = (layer: number, x: number, y: number, net: number, radius: number) =>
    innerCopper.some((c) => {
      if (c.layer !== layer || c.net === net) return false
      const b = c.bounds
      if (x < b.minX - radius || x > b.maxX + radius || y < b.minY - radius || y > b.maxY + radius) return false
      if (insideRings(c.rings, x, y)) return true
      const reach = radius * 0.9
      for (const ring of c.rings)
        for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2)
          if (segmentDistance(ring[j], ring[j + 1], ring[i], ring[i + 1], x, y) < reach) return true
      return false
    })

  for (const r of model.regions) {
    if (r.outline.length < 3) continue
    if (r.kind === 'board-cutout') {
      edges.push(r.outline)
      continue
    }
    if (r.kind === 'pour') poured.add(r.polygon)
    if (r.kind !== 'pour' && r.kind !== 'copper') continue
    const shape: Shape = { t: 'poly', rings: [ring(r.outline), ...r.holes.filter((h) => h.length >= 3).map(ring)] }
    const inner = stackOf.get(r.layer)
    if (inner && !inner.plane && inner.id !== 1 && inner.id !== 32 && !r.keepout)
      innerCopper.push({ layer: inner.layer, net: r.net, rings: shape.rings, bounds: shapeBounds(shape) })
    place(r.layer, shape, r, r.kind === 'pour' ? 'zone' : 'graphic', {
      t: 'line',
      pts: closed(r.outline),
      w: EDGE_WIDTH,
    })
  }
  for (const t of [...model.tracks, ...model.arcs]) if (t.polygon >= 0) poured.add(t.polygon)
  const unpoured = model.polygons.filter(
    (p, i) => !p.shelved && !poured.has(i) && (p.layer === 'TOP' || p.layer === 'BOTTOM' || /^MID\d+$/.test(p.layer)),
  ).length
  // A pour can be empty once poured, but a file where none is poured was saved without pouring (EasyEDA's exports).
  if (unpoured && poured.size === 0)
    notes.push(
      unpoured === 1
        ? 'One copper pour is saved unpoured in this file, so it is not drawn.'
        : `${unpoured} copper pours are saved unpoured in this file, so they are not drawn.`,
    )

  // Pads: their copper on each layer they sit on, mask and paste openings, and the hole.
  const maskGrow = (p: PcbPad) => (p.maskMode === 'manual' ? p.mask : p.maskMode === 'none' ? 0 : model.rules.mask)
  const pasteGrow = (p: PcbPad) => (p.pasteMode === 'manual' ? p.paste : p.pasteMode === 'none' ? 0 : model.rules.paste)
  const holeNets: {
    x: number
    y: number
    x2?: number
    y2?: number
    r: number
    reach?: number
    via?: boolean
    net: number
    layers: Set<number>
  }[] = []
  for (const p of model.pads) {
    const offset = rotate(p.holeDx, p.holeDy, p.rotation)
    const cx = p.x + offset.x
    const cy = p.y + offset.y
    const pi = part(p.component)
    const name = p.name || undefined
    const copper = (layer: number, shape: PadLayerShape) => {
      const s = padShape(cx, cy, p.rotation, shape)
      if (s) push(layer, 'pad', s, p.net, pi, name)
    }
    const opening = (layerName: string, shape: PadLayerShape, extra: number) => {
      const s = padShape(cx, cy, p.rotation, shape, extra)
      if (s) push(target(layerName), 'pad', s, -1, pi, name)
    }
    if (p.layer === 'MULTILAYER') {
      for (const s of signal) {
        const outer = s.id === 1 || s.id === 32
        if (outer || !removed(s.layer, X(cx), Y(cy), p.net, X(Math.min(p.mid.sx, p.mid.sy) / 2)))
          copper(s.layer, s.id === 1 ? p.top : s.id === 32 ? p.bottom : p.mid)
      }
      if (!p.tentTop) opening('TOPSOLDER', p.top, maskGrow(p))
      if (!p.tentBottom) opening('BOTTOMSOLDER', p.bottom, maskGrow(p))
    } else if (p.layer === 'TOP' || p.layer === 'BOTTOM') {
      const top = p.layer === 'TOP'
      const shape = top ? p.top : p.bottom
      copper(stackOf.get(p.layer)!.layer, shape)
      if (!(top ? p.tentTop : p.tentBottom)) opening(top ? 'TOPSOLDER' : 'BOTTOMSOLDER', shape, maskGrow(p))
      if (!(p.hole > 0)) opening(top ? 'TOPPASTE' : 'BOTTOMPASTE', shape, pasteGrow(p))
    } else if (isPlane(p.layer)) {
      const s = padShape(cx, cy, p.rotation, p.mid)
      if (s) cut(p.layer, s)
    } else {
      const layer = target(p.layer)
      const s = padShape(cx, cy, p.rotation, p.top)
      if (s && layer >= 0) push(layer, kindOn(layer, 'pad'), s, p.net, pi, name)
    }
    if (!(p.hole > 0)) continue
    const hole: Hole = { x: X(p.x), y: Y(p.y), r: X(p.hole / 2), plated: p.plated }
    if (p.holeShape === 'slot' && p.slotLength > p.hole) {
      const half = rotate((p.slotLength - p.hole) / 2, 0, p.slotRotation + p.rotation)
      hole.x = X(p.x - half.x)
      hole.y = Y(p.y - half.y)
      hole.x2 = X(p.x + half.x)
      hole.y2 = Y(p.y + half.y)
    }
    if (pi >= 0) hole.part = pi
    if (name) hole.pad = name
    if (p.net >= 0 && p.net < nets.length) hole.net = p.net
    holes.push(hole)
    holeNets.push({ ...hole, net: p.net, layers: new Set(stack.map((s) => s.layer)) })
  }

  for (const v of model.vias) {
    const from = stack.findIndex((s) => LAYER_IDS[s.id] === v.from)
    const to = stack.findIndex((s) => LAYER_IDS[s.id] === v.to)
    const range = stack.slice(
      Math.min(from < 0 ? 0 : from, to < 0 ? stack.length - 1 : to),
      Math.max(from < 0 ? 0 : from, to < 0 ? stack.length - 1 : to) + 1,
    )
    for (const s of range)
      if (!s.plane && (s.id === 1 || s.id === 32 || !removed(s.layer, X(v.x), Y(v.y), v.net, X(v.diameter / 2))))
        push(s.layer, 'via', { t: 'circle', x: X(v.x), y: Y(v.y), r: X(v.diameter / 2), w: 0 }, v.net)
    const hole: Hole = {
      x: X(v.x),
      y: Y(v.y),
      r: X(v.hole / 2),
      reach: X(v.diameter / 2),
      plated: true,
      via: true,
    }
    if (v.net >= 0 && v.net < nets.length) hole.net = v.net
    holes.push(hole)
    // An untented side has a mask opening, unless one measured from the hole doesn't clear the via's ring.
    const grow = v.maskExpansion ?? model.rules.mask
    const opening = (v.maskFromHole ? v.hole : v.diameter) + grow * 2
    if (opening > 0 && !(v.maskFromHole && opening <= v.diameter))
      for (const [side, tented, name] of [
        [1, v.tentTop, 'TOPSOLDER'],
        [32, v.tentBottom, 'BOTTOMSOLDER'],
      ] as const)
        if (!tented && range.some((r) => r.id === side))
          push(target(name), 'via', { t: 'circle', x: X(v.x), y: Y(v.y), r: X(opening / 2), w: 0 })
    holeNets.push({ ...hole, net: v.net, layers: new Set(range.map((s) => s.layer)) })
  }

  // Text in KiCad's stroke font, anchored at its bottom left like Altium's.
  // Special strings: .Name alone, or 'quoted' within other text, shows the project parameter of that name.
  const special = new Map(Object.entries(parameters).map(([k, v]) => [k.toLowerCase(), v]))
  special.set('pcb_file_name', title)
  const expand = (text: string) =>
    /^\.\w+$/.test(text)
      ? (special.get(text.slice(1).toLowerCase()) ?? text)
      : text.replace(/'\.(\w+)'/g, (whole, key: string) => special.get(key.toLowerCase()) ?? whole)
  for (const t of model.texts) {
    const text = expand(t.text).replace(/\r\n?/g, '\n')
    if (!text.trim() || !(t.height > 0)) continue
    const laid = layoutText(t, text)
    if (!laid) continue
    const { lines, thickness, box } = laid
    const layer = t.layer === 'KEEPOUT' ? margin() : t.layer === 'MULTILAYER' || isPlane(t.layer) ? -1 : target(t.layer)
    const kind = kindOn(layer, 'graphic', 'text')
    if (isPlane(t.layer)) {
      for (const pts of lines) cut(t.layer, { t: 'line', pts, w: thickness })
      continue
    }
    // Knocked-out text: a filled box with the letters cleared from it.
    if (box) push(layer, kind, { t: 'poly', rings: [box] }, -1, part(t.component))
    for (const pts of lines)
      push(layer, kind, { t: 'line', pts, w: thickness }, -1, part(t.component), undefined, Boolean(box))
  }

  // The board outline from Board6, and board cutouts.
  // Board6's shape, unless a layer named as the outline draws the board instead: EasyEDA's exports carry a square
  // around the board there, and Altium's own files a shape much bigger than the drawn one only when it was never set.
  const drawnEdge = emptyBounds()
  const named = byName.get('Edge.Cuts')
  if (named !== undefined) for (const item of items) if (item.layer === named) shapeBounds(item.shape, drawnEdge)
  const shapeArea = (b: Bounds) => (b.maxX - b.minX) * (b.maxY - b.minY)
  const board6 = model.outline.length > 2 ? shapeBounds({ t: 'poly', rings: [ring(model.outline)] }) : null
  const cutouts = [...edges]
  if (board6 && !(hasArea(drawnEdge) && (model.ascii || shapeArea(board6) > shapeArea(drawnEdge) * 1.5)))
    edges.unshift(model.outline)
  const edgeLayer =
    edges.length || named !== undefined ? addLayer({ name: 'Edge.Cuts', kind: 'edge', side: 'none' }) : -1
  for (const outline of edges) push(edgeLayer, 'graphic', { t: 'line', pts: closed(outline), w: EDGE_WIDTH })

  // Internal planes are negative in Altium: drawn shapes, other nets' holes (with the plane clearance) and the
  // pullback from the board edge are where the copper isn't. A plane is one net over the whole board, or split into
  // regions of their own nets; same-net holes join it directly or through a thermal relief.
  const outline = model.outline.length > 2 ? model.outline : null
  for (const s of stack) {
    if (!s.plane) continue
    const planeName = model.planeNets[s.id]?.trim() ?? ''
    const layerLabel = label(s.id) ?? layers[s.layer].name
    const splits = model.polygons.filter((p) => p.split && p.split.length > 2 && p.layer === LAYER_IDS[s.id])
    const areas = splits.length
      ? splits.map((p) => ({ outline: p.split!, net: p.net }))
      : outline
        ? [{ outline, net: nets.indexOf(planeName) }]
        : []
    if (!areas.length) {
      notes.push(`${layerLabel} is an internal plane, but the board has no outline to pour it in, so it is not drawn.`)
      continue
    }
    if (!splits.length && /multiple nets/i.test(planeName))
      notes.push(`${layerLabel} is split between several nets, so what it connects is not shown.`)
    const clearance = X(model.rules.planeClearance)
    const rings = areas.map((a) => ring(a.outline))
    const kept = areas.map(() => [] as { x: number; y: number; x2: number; y2: number; r: number }[])
    const removedCopper: Shape[] = []
    for (const h of holeNets) {
      if (!h.layers.has(s.layer)) continue
      const area = areas.findIndex((_, i) => insideRings([rings[i]], h.x, h.y))
      const net = area >= 0 ? areas[area].net : -1
      const slot = h.x2 !== undefined && h.y2 !== undefined
      const connect = h.via ? model.rules.planeConnect.vias : model.rules.planeConnect.pads
      if (net >= 0 && h.net === net && connect.style !== 'none') {
        if (connect.style === 'relief' && !slot) removedCopper.push(...thermalRelief(h.x, h.y, h.r, connect))
        continue
      }
      // The plane's outline keeps just clear of the hole's ring, which joins copper on every layer it passes, so
      // working out what's connected sees the hole kept apart from the plane but not from its neighbours; the full
      // clearance is cut out on top of that.
      const keep = (h.reach ?? h.r) + PLANE_GAP
      const r = Math.max(h.r + clearance, keep)
      removedCopper.push(
        slot
          ? { t: 'line', pts: new Float64Array([h.x, h.y, h.x2!, h.y2!]), w: r * 2 }
          : { t: 'circle', x: h.x, y: h.y, r, w: 0 },
      )
      if (area >= 0) kept[area].push({ x: h.x, y: h.y, x2: h.x2 ?? h.x, y2: h.y2 ?? h.y, r: keep })
    }
    areas.forEach((a, i) => push(s.layer, 'zone', { t: 'poly', rings: [rings[i], ...keepRings(kept[i])] }, a.net))
    const pullback = X(model.planePullback[s.id] ?? 20)
    if (pullback > 0 && outline)
      push(s.layer, 'zone', { t: 'line', pts: closed(outline), w: pullback * 2 }, -1, -1, undefined, true)
    for (const e of cutouts) push(s.layer, 'zone', { t: 'poly', rings: [ring(e)] }, -1, -1, undefined, true)
    for (const shape of [...removedCopper, ...(planeCuts.get(s.layer) ?? [])])
      push(s.layer, 'zone', shape, -1, -1, undefined, true)
  }
  if (offStack)
    notes.push(
      `${offStack} ${offStack === 1 ? 'shape is' : 'shapes are'} on copper layers that aren't in the layer stack, so ${offStack === 1 ? 'it is' : 'they are'} not drawn.`,
    )

  // Part outlines for the selection panel.
  const partBounds = parts.map(() => emptyBounds())
  for (const item of items)
    if (item.part !== undefined && item.kind !== 'text' && !item.clear) shapeBounds(item.shape, partBounds[item.part])
  partBounds.forEach((b, i) => {
    if (hasArea(b)) parts[i].bbox = b
  })

  return { title, layers, items, holes, parts, nets, bounds: boardBounds(items, holes, edgeLayer), notes }
}

// The board outline, unless it is far bigger than what's drawn (a default board shape around a small design).
function boardBounds(items: Item[], holes: Hole[], edgeLayer: number): Bounds {
  const edge = emptyBounds()
  const content = emptyBounds()
  for (const item of items) {
    if (item.clear) continue
    shapeBounds(item.shape, item.layer === edgeLayer ? edge : content)
  }
  for (const h of holes) grow(content, h.x, h.y, h.r)
  if (!hasArea(edge)) return content
  if (!hasArea(content)) return edge
  const area = (b: Bounds) => (b.maxX - b.minX) * (b.maxY - b.minY)
  return area(edge) < area(content) * 4 ? edge : content
}

// A bus name such as D[0..7], as the nets it carries.
function busMembers(name: string) {
  const m = /^(.*?)\[(\d+)\.\.(\d+)\]$/.exec(name.trim())
  if (!m || Math.abs(Number(m[2]) - Number(m[3])) > 1024) return null
  const [a, b] = [Number(m[2]), Number(m[3])]
  const out: string[] = []
  for (let i = a; ; i += a <= b ? 1 : -1) {
    out.push(`${m[1]}${i}`)
    if (i === b) return out
  }
}

const REPEAT_SHEET = /^repeat\(\s*([^,()]+?)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/i
const REPEAT_ENTRY = /^repeat\(\s*([^,()]+?)\s*\)$/i
const alpha = (n: number): string =>
  (n > 26 ? alpha(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26))

export interface AltiumProject {
  // The net identifier scope, as Altium saves it: 0 automatic, 1 flat, 2 hierarchical, 3 global, 4 strict
  // hierarchical.
  scope?: number
  // How a part in a repeated sheet is named in each channel, such as $Component_$RoomName, and what joins the rooms
  // of channels inside channels.
  channelFormat?: string
  roomSeparator?: string
  // The board's names for schematic parts, by sheet path and designator as "path|designator" in lower case.
  designators?: Map<string, string>
}

// One sheet per SchDoc in the order given, with sheet symbols linked to the sheets whose files they name, and a copy of
// a sheet wherever it is placed again, by another sheet symbol or a channel of one that repeats it.
export function altiumSchematic(
  documents: { name: string; doc: SchDocument }[],
  title: string,
  project: AltiumProject = {},
): Schematic {
  const key = (name: string) => name.replace(/\\/g, '/').split('/').pop()!.toLowerCase()
  const byFile = new Map<string, number>()
  documents.forEach((d, i) => {
    if (!byFile.has(key(d.name))) byFile.set(key(d.name), i)
  })
  const sheets: Sheet[] = documents.map(({ name, doc }) => ({
    ...doc.sheet,
    labels: (doc.sheet.labels ?? []).map((l) => ({ ...l })),
    ties: doc.sheet.ties?.map((t) => [...t]),
    path: name,
    file: name,
    links: [],
  }))
  const labelsOf = (i: number) => (sheets[i].labels ??= [])

  // Points off the sheet where names that meet by name rather than by wire are joined: a bus's member nets, and a
  // harness's signals.
  const offSheet = new Map<string, [number, number]>()
  const pointFor = (sheet: number, name: string) => {
    const k = `${sheet}|${name}`
    let p = offSheet.get(k)
    if (!p) offSheet.set(k, (p = [-1e6 - offSheet.size * 10, -1e6]))
    return p
  }
  // A bus member meets the net labels of its name on the sheet.
  const member = (sheet: number, name: string) => {
    const k = `bus:${name.toLowerCase()}`
    const fresh = !offSheet.has(`${sheet}|${k}`)
    const [x, y] = pointFor(sheet, k)
    if (fresh) labelsOf(sheet).push({ name, x, y, scope: 'local' })
    return { x, y }
  }
  sheets.forEach((sheet, s) => {
    const old = sheet.labels ?? []
    sheet.labels = []
    for (const l of old) {
      const members = l.scope === 'hier' ? busMembers(l.name) : null
      if (!members) sheet.labels.push(l)
      else for (const m of members) sheet.labels.push({ name: m, ...member(s, m), scope: 'hier' })
    }
  })

  // On a bus, the members of its ports, sheet entries and net labels are paired by position, each position meeting at
  // a point off the sheet; a port's member also meets the net labels of its name.
  const busPins = documents.map(({ doc }) => doc.links.map(() => new Map<string, { x: number; y: number }[]>()))
  const harnessBuses = documents.map(() => new Map<string, { x: number; y: number }[]>())
  documents.forEach(({ doc }, i) =>
    doc.buses.forEach((bus, g) => {
      const lists = bus.members.map((m) => (REPEAT_ENTRY.test(m.name) ? null : busMembers(m.name)))
      const width = Math.max(0, ...lists.map((l) => l?.length ?? 0))
      const points = Array.from({ length: width }, (_, k) => {
        const [x, y] = pointFor(i, `bus-line:${g}:${k}`)
        return { x, y }
      })
      bus.members.forEach((m, n) => {
        if (m.kind === 'entry') {
          if (m.link !== undefined && points.length) busPins[i][m.link]?.set(m.name.toLowerCase(), points)
          return
        }
        if (m.kind === 'harness') {
          if (m.at) harnessBuses[i].set(m.at, points)
          return
        }
        lists[n]?.forEach((name, k) => {
          labelsOf(i).push({ name, ...points[k], scope: m.kind === 'port' ? 'hier' : 'local' })
          if (m.kind === 'port') labelsOf(i).push({ name, ...points[k], scope: 'local' })
        })
      })
    }),
  )

  // A harness's signals: its connectors' entries, the signals of the harnesses its connectors' entries carry (as
  // Entry.Signal), and those of its harness type's connectors elsewhere. Each is found where it meets a wire, or at a
  // point off the sheet when it meets none here, and is carried as Port.Signal through the harness's ports and sheet
  // entries.
  const harness = (i: number, g: number) => documents[i].doc.harnesses[g]
  const typeMemo = new Map<string, string[]>()
  const typeNames = (type: string, depth: number): string[] => {
    const k = type.toLowerCase()
    const known = typeMemo.get(k)
    if (known) return known
    typeMemo.set(k, [])
    const names = new Set<string>()
    documents.forEach(({ doc }, i) =>
      doc.harnesses.forEach((h, g) => {
        if (h.types.some((t) => t.toLowerCase() === k)) for (const n of ownNames(i, g, depth + 1)) names.add(n)
      }),
    )
    typeMemo.set(k, [...names])
    return typeMemo.get(k)!
  }
  const ownNames = (i: number, g: number, depth: number): string[] => {
    if (depth > 8) return []
    const h = harness(i, g)
    return [
      ...h.entries.map((e) => e.name),
      ...h.nested
        .filter((n) => n.harness !== g)
        .flatMap((n) => allNames(i, n.harness, depth + 1).map((s) => `${n.name}.${s}`)),
    ]
  }
  const allNames = (i: number, g: number, depth: number): string[] =>
    depth > 8
      ? []
      : [...new Set([...ownNames(i, g, depth), ...harness(i, g).types.flatMap((t) => typeNames(t, depth))])]
  const anchorMemo = new Map<string, Map<string, [number, number]>>()
  const anchors = (i: number, g: number, depth = 0) => {
    const k = `${i}:${g}`
    const known = anchorMemo.get(k)
    if (known) return known
    const out = new Map<string, [number, number]>()
    anchorMemo.set(k, out)
    if (depth > 8) return out
    const h = harness(i, g)
    // An entry named for a bus carries its members, each meeting the net labels of its name on the sheet.
    for (const e of h.entries) {
      const members = busMembers(e.name)
      if (!members) {
        if (!out.has(e.name)) out.set(e.name, [e.x, e.y])
        continue
      }
      const bus = harnessBuses[i].get(`${e.x},${e.y}`)
      members.forEach((m, k) => {
        if (out.has(m)) return
        const p = bus?.[k] ?? member(i, m.slice(m.lastIndexOf('.') + 1))
        out.set(m, [p.x, p.y])
      })
    }
    for (const n of h.nested) {
      if (n.harness === g) continue
      for (const [s, p] of anchors(i, n.harness, depth + 1))
        if (!out.has(`${n.name}.${s}`)) out.set(`${n.name}.${s}`, p)
    }
    for (const t of h.types)
      for (const name of typeNames(t, 0))
        for (const s of busMembers(name) ?? [name]) if (!out.has(s)) out.set(s, pointFor(i, `harness:${g}:${s}`))
    return out
  }
  const linkPins = documents.map(({ doc }) => doc.links.map((l) => [...l.pins]))
  documents.forEach(({ doc }, i) =>
    doc.harnesses.forEach((h, g) => {
      for (const [name, [x, y]] of anchors(i, g)) {
        for (const e of h.entries)
          if (e.name === name && (e.x !== x || e.y !== y)) (sheets[i].ties ??= []).push([x, y, e.x, e.y])
        for (const port of h.ports) labelsOf(i).push({ name: `${port}.${name}`, x, y, scope: 'hier' })
        for (const label of h.labels) labelsOf(i).push({ name: `${label}.${name}`, x, y, scope: 'local' })
        for (const l of h.links) linkPins[i][l.link]?.push({ name: `${l.name}.${name}`, x, y })
      }
    }),
  )

  // Sheet entries named for a bus carry its members, by position along the bus they're on or else by name; in a
  // channel of a repeated sheet, Repeat(X) carries the channel's member of the bus it's on, or of the bus X above.
  const busOf = (sheet: number, base: string) => {
    for (const l of sheets[sheet].labels ?? []) {
      const m = /^(.*?)\[/.exec(l.name)
      if (m && m[1].toLowerCase() === base.toLowerCase()) return busMembers(l.name)
    }
    return null
  }
  const expandPins = (sheet: number, doc: number, link: number, channel?: [number, number]) =>
    linkPins[doc][link].flatMap((pin) => {
      const bus = busPins[doc][link].get(pin.name.toLowerCase())
      const repeat = REPEAT_ENTRY.exec(pin.name)
      if (repeat && channel) {
        const on = bus?.[channel[1]]
        if (on) return [{ name: repeat[1], ...on }]
        const name = busOf(sheet, repeat[1])?.[channel[1]] ?? `${repeat[1]}${channel[0]}`
        return [{ name: repeat[1], ...member(sheet, name) }]
      }
      if (repeat) return [{ ...pin, name: repeat[1] }]
      const members = busMembers(pin.name)
      return members ? members.map((m, k) => ({ name: m, ...(bus?.[k] ?? member(sheet, m)) })) : [pin]
    })

  // Each sheet symbol places its own copy of its sheet and of the sheets below it. A sheet that is repeated, or placed
  // by more than one sheet symbol, is a channel: its room is named for the channel (CIN3, or the sheet symbol's name)
  // after the rooms of the channels it sits in, and its parts and local nets by the project's channel designator
  // format.
  type Level = { room: string; prefix: string; index: number }
  const targets = documents.map(({ doc }, i) =>
    doc.links.map((l) => {
      const t = byFile.get(key(l.file))
      return t === undefined || t === i ? -1 : t
    }),
  )
  const placements = new Map<number, [number, number][]>()
  targets.forEach((list, i) =>
    list.forEach((t, j) => {
      if (t >= 0) placements.set(t, [...(placements.get(t) ?? []), [i, j]])
    }),
  )
  const channels =
    [...placements.values()].some((p) => p.length > 1) ||
    documents.some(({ doc }) => doc.links.some((l) => REPEAT_SHEET.test(l.name)))
  const pristine = channels ? sheets.map((s) => structuredClone(s)) : []
  const separator = project.roomSeparator ?? '_'
  const claimed = new Set<number>()
  const levelsOf = new Map<number, Level[]>()
  const claim = (doc: number, room: string) => {
    if (!claimed.has(doc) || !channels) {
      claimed.add(doc)
      return doc
    }
    const copy = structuredClone(pristine[doc])
    return sheets.push({ ...copy, path: `${copy.path}#${room}` }) - 1
  }
  const pathOf = new Map<number, string>()
  const visit = (doc: number, sheet: number, levels: Level[], above: number[], path: string) => {
    pathOf.set(sheet, path)
    if (above.length > 16) return
    documents[doc].doc.links.forEach((link, j) => {
      const t = targets[doc][j]
      if (t < 0 || above.includes(t) || t === doc) return
      const repeat = REPEAT_SHEET.exec(link.name)
      const places: { name: string; level?: Level; channel?: [number, number] }[] = []
      if (repeat) {
        const [first, last] = [Number(repeat[2]), Number(repeat[3])]
        if (Math.abs(last - first) > 256) return
        for (let index = first, n = 0; ; index += first <= last ? 1 : -1, n++) {
          const room = `${repeat[1]}${index}`
          places.push({ name: room, level: { room, prefix: repeat[1], index }, channel: [index, n] })
          if (index === last) break
        }
      } else {
        const all = placements.get(t)!
        const index = all.findIndex(([d, l]) => d === doc && l === j) + 1
        places.push({
          name: link.name,
          level: all.length > 1 ? { room: link.name, prefix: link.name, index } : undefined,
        })
      }
      for (const place of places) {
        const path = place.level ? [...levels, place.level] : levels
        const target = claim(t, path.map((l) => l.room).join(separator) || link.name)
        sheets[target].parent = sheet
        if (place.level) sheets[target].name = place.name
        if (path.length) levelsOf.set(target, path)
        sheets[sheet].links.push({
          bbox: link.bbox,
          sheet: target,
          name: place.name,
          pins: expandPins(sheet, doc, j, place.channel),
        })
        visit(t, target, path, [...above, doc], `${pathOf.get(sheet)}\\${place.name}`)
      }
    })
  }
  documents.forEach((_, i) => {
    if (placements.has(i)) return
    claimed.add(i)
    visit(i, i, [], [], key(documents[i].name).replace(/\.schdoc$/i, ''))
  })

  const format = project.channelFormat || '$Component_$RoomName'
  const channelName = (name: string, level: Level, room: string) =>
    format.replace(/\$([A-Za-z]+)/g, (token, t: string) => {
      switch (t.toLowerCase()) {
        case 'component':
          return name
        case 'componentprefix':
          return /^\D*/.exec(name)![0]
        case 'componentindex':
          return name.replace(/^\D*/, '')
        case 'channelindex':
          return String(level.index)
        case 'channelalpha':
          return alpha(level.index)
        case 'channelprefix':
          return level.prefix
        case 'roomname':
          return room
        default:
          return token
      }
    })
  // A part takes the board's name for it where there is one, and its channel's name otherwise; a part the board doesn't
  // have, named like one it does, is marked unannotated (R31?) rather than taken for it.
  // The board's names are used only when they describe this schematic: when its sheet paths (or, in a flat design,
  // its sheets' own names) and designators find at least half its parts.
  // A multi-part symbol's units on other sheets than the one the board records take the name it gives the designator.
  const byDesignator = new Map<string, Set<string>>()
  for (const [k, name] of project.designators ?? []) {
    const d = k.slice(k.lastIndexOf('|') + 1)
    byDesignator.set(d, (byDesignator.get(d) ?? new Set()).add(name))
  }
  const byPath = (s: number, ref: string) => {
    const r = ref.toLowerCase()
    const flat = key(sheets[s].file ?? '').replace(/\.schdoc$/i, '')
    return project.designators?.get(`${pathOf.get(s)?.toLowerCase()}|${r}`) ?? project.designators?.get(`${flat}|${r}`)
  }
  const unitsFound = new Set(
    sheets.flatMap((sheet, s) =>
      sheet.symbols.filter((y) => y.ref && byPath(s, y.ref)).map((y) => y.ref.toLowerCase()),
    ),
  )
  const boardName = (s: number, ref: string) => {
    const only = unitsFound.has(ref.toLowerCase()) ? byDesignator.get(ref.toLowerCase()) : undefined
    return byPath(s, ref) ?? (only?.size === 1 ? [...only][0] : undefined)
  }
  const refs = sheets.flatMap((sheet, s) => sheet.symbols.filter((y) => y.ref).map((y) => byPath(s, y.ref)))
  const useBoard = refs.length > 0 && refs.filter((n) => n !== undefined).length * 2 >= refs.length
  const boardTaken = new Set(useBoard ? [...(project.designators?.values() ?? [])].map((n) => n.toLowerCase()) : [])
  sheets.forEach((sheet, s) => {
    const levels = levelsOf.get(s)
    const level = levels?.[levels.length - 1]
    const room = levels?.map((l) => l.room).join(separator) ?? ''
    for (const symbol of sheet.symbols) {
      if (!symbol.ref) continue
      const board = useBoard ? boardName(s, symbol.ref) : undefined
      let name = board ?? (level ? channelName(symbol.ref, level, room) : symbol.ref)
      if (!board && boardTaken.has(name.toLowerCase())) name += '?'
      if (name === symbol.ref) continue
      const ref = symbol.ref
      symbol.ref = name
      symbol.props = symbol.props?.map(([k, v]) =>
        k === 'Reference' && v.startsWith(ref) ? [k, name + v.slice(ref.length)] : [k, v],
      )
    }
    if (level) for (const l of sheet.labels ?? []) if (l.scope === 'local') l.name = channelName(l.name, level, room)
  })

  // A sheet can't be its own ancestor.
  sheets.forEach((sheet, i) => {
    const seen = new Set<number>([i])
    for (let p = sheet.parent; p >= 0; p = sheets[p].parent) {
      if (seen.has(p)) {
        sheet.parent = -1
        break
      }
      seen.add(p)
    }
  })
  // Automatic scope: with sheet entries the design is hierarchical (net labels stay on their sheet, ports meet their
  // entries); with ports but no entries it is flat (ports join every sheet); with neither, net labels do too.
  const scope = project.scope ?? 0
  const entries = sheets.some((s) => s.links.some((l) => l.pins?.length))
  const ports = sheets.some((s) => s.labels?.some((l) => l.scope === 'hier'))
  const mode = scope >= 1 && scope <= 4 ? scope : entries ? 2 : ports ? 1 : 3
  for (const s of sheets)
    for (const l of s.labels ?? []) {
      if (l.scope === 'hier' && (mode === 1 || mode === 3)) l.scope = 'global'
      else if (l.scope === 'local' && mode === 3) l.scope = 'global'
    }
  const notes = documents.flatMap(({ doc }) => doc.notes)
  return {
    title,
    sheets,
    nets: [],
    notes: [...new Set(notes)],
    netNamesIgnoreCase: true,
  }
}

// The board's names for schematic parts, leaving out any that two board parts claim.
function boardNames(model: PcbModel | null) {
  const names = new Map<string, string | null>()
  for (const c of model?.components ?? []) {
    if (!c.path || !c.designator) continue
    const k = `${c.path.toLowerCase()}|${c.designator.toLowerCase()}`
    names.set(k, names.has(k) ? null : (c.physical ?? c.designator))
  }
  return new Map([...names].filter((e): e is [string, string] => e[1] !== null))
}

// A project's parameters, which special strings such as .Project or =Title show.
function projectParameters(text: string) {
  const out: Record<string, string> = {}
  for (const section of text.split(/^\[/m)) {
    if (!/^Parameter\d+\]/i.test(section)) continue
    const name = /^Name=(.*)$/m.exec(section)?.[1]?.trim()
    if (name) out[name] = /^Value=(.*)$/m.exec(section)?.[1]?.trim() ?? ''
  }
  return out
}

// Files are a board and the schematics in project order. With a project file among them every schematic is a sheet;
// without one the first schematic is the top sheet and only the sheets it places, and theirs, are kept.
export function readAltium(files: { name: string; bytes: ArrayBuffer }[], title: string): Design {
  const pcb = files.find((f) => /\.pcbdoc$/i.test(f.name))
  const sch = files.filter((f) => /\.schdoc$/i.test(f.name))
  const project = files.find((f) => /\.prjpcb$/i.test(f.name))
  const projectText = project ? new TextDecoder().decode(project.bytes) : ''
  const parameters = project ? projectParameters(projectText) : {}
  const model = pcb ? readPcbDoc(new Uint8Array(pcb.bytes)) : null
  const settings: AltiumProject = {
    scope: Number(/^HierarchyMode=(\d+)/m.exec(projectText)?.[1] ?? 0),
    channelFormat: /^ChannelDesignatorFormatString=(.*)$/m.exec(projectText)?.[1]?.trim(),
    roomSeparator: /^ChannelRoomLevelSeperator=(.*)$/m.exec(projectText)?.[1]?.trim(),
    designators: boardNames(model),
  }
  const board = model && pcb ? altiumBoard(model, title || pcb.name, parameters) : null
  let documents = sch.map((f) => ({ name: f.name, doc: readSchDoc(new Uint8Array(f.bytes), f.name, parameters) }))
  if (!project && documents.length > 1) {
    const all = altiumSchematic(documents, title)
    const keep = new Set<number>([0])
    for (const i of keep) for (const link of all.sheets[i].links) keep.add(link.sheet)
    documents = documents.filter((_, i) => keep.has(i))
  }
  const schematic = documents.length ? altiumSchematic(documents, title, settings) : null
  return { board, schematic }
}
