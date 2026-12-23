import { strokeText } from '../../vendor/kicanvas-extract.js'
import {
  emptyBounds,
  grow,
  hasArea,
  shapeBounds,
  type Board,
  type Bounds,
  type Design,
  type Hole,
  type Item,
  type ItemKind,
  type Part,
  type SchShape,
  type SchSymbol,
  type Schematic,
  type Shape,
} from '../../pcb/model'
import { LayerTable } from '../../pcb/formats/layers'
import { areaPieces } from '../../pcb/formats/planes'
import { flattenPath } from '../../pcb/formats/svgpath'
import { SCHEMATIC_COLORS } from '../../pcb/palette'
import { parseXml, type XNode } from '../eagle/xml'
import type { FzItem, FzScene, FzWire, Matrix } from './fritzing'

// A Fritzing sketch's PCB and schematic views read into the shared model from the parts' own SVG drawings: each
// drawing's elements, through every transform down to them, become shapes in millimetres. The scene is laid out at
// 90 pixels to the inch.

const MM_PER_PX = 25.4 / 90
const TEXT_SCALE = 0.72
const CONNECTOR = /^(connector\d+)(pin|pad|leg)$/
const SKIPPED = new Set([
  'defs',
  'use',
  'clipPath',
  'mask',
  'symbol',
  'title',
  'desc',
  'metadata',
  'pattern',
  'linearGradient',
  'radialGradient',
  'style',
  'filter',
  'marker',
  'script',
])

const BOARD_LAYERS: Record<string, string> = {
  copper0: 'B.Cu',
  copper1: 'F.Cu',
  silkscreen: 'F.SilkS',
  silkscreen1: 'F.SilkS',
  silkscreen0: 'B.SilkS',
  board: 'Edge.Cuts',
  // Copper fills, which Fritzing saves with the sketch.
  groundplane: 'B.Cu',
  groundplane0: 'B.Cu',
  groundplane1: 'F.Cu',
}
const FLIPPED: Record<string, string> = {
  copper0: 'copper1',
  copper1: 'copper0',
  silkscreen: 'silkscreen0',
  silkscreen1: 'silkscreen0',
  silkscreen0: 'silkscreen',
}

interface Style {
  fill: string
  stroke: string
  strokeWidth: number
  fontSize: number
  anchor: string
  hidden: boolean
}

interface Drawn {
  node: XNode
  // Points in the scene's pixels.
  polylines: { pts: number[]; closed: boolean }[]
  filled: boolean
  stroked: boolean
  // Stroke width in the scene's pixels.
  width: number
  style: Style
  // The layer ids of the groups it sits in, and the connector it belongs to.
  layers: string[]
  connector: string | null
  matrix: Matrix
  text?: { value: string; x: number; y: number; size: number }
}

function multiply(a: Matrix, b: Matrix): Matrix {
  return [
    a[0] * b[0] + a[2] * b[1],
    a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3],
    a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4],
    a[1] * b[4] + a[3] * b[5] + a[5],
  ]
}

const apply = (m: Matrix, x: number, y: number): [number, number] => [
  m[0] * x + m[2] * y + m[4],
  m[1] * x + m[3] * y + m[5],
]

const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]))

function numbers(text: string) {
  return (text.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g) ?? []).map(Number)
}

function parseTransform(text: string | undefined): Matrix {
  let m: Matrix = [1, 0, 0, 1, 0, 0]
  if (!text) return m
  for (const [, name, args] of text.matchAll(/(\w+)\s*\(([^)]*)\)/g)) {
    const a = numbers(args)
    let t: Matrix | null = null
    switch (name) {
      case 'matrix':
        if (a.length >= 6) t = [a[0], a[1], a[2], a[3], a[4], a[5]]
        break
      case 'translate':
        t = [1, 0, 0, 1, a[0] ?? 0, a[1] ?? 0]
        break
      case 'scale':
        t = [a[0] ?? 1, 0, 0, a[1] ?? a[0] ?? 1, 0, 0]
        break
      case 'rotate': {
        const r = ((a[0] ?? 0) * Math.PI) / 180
        const c = Math.cos(r)
        const s = Math.sin(r)
        const cx = a[1] ?? 0
        const cy = a[2] ?? 0
        t = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy]
        break
      }
      case 'skewX':
        t = [1, 0, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 1, 0, 0]
        break
      case 'skewY':
        t = [1, Math.tan(((a[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0]
        break
    }
    if (t) m = multiply(m, t)
  }
  return m
}

function length(value: string | undefined, fallback = 0) {
  const n = parseFloat(value ?? '')
  return Number.isFinite(n) ? n : fallback
}

function styleOf(node: XNode, parent: Style): Style {
  const props: Record<string, string> = { ...node.attrs }
  for (const decl of (node.attrs.style ?? '').split(';')) {
    const at = decl.indexOf(':')
    if (at > 0) props[decl.slice(0, at).trim()] = decl.slice(at + 1).trim()
  }
  return {
    fill: props.fill ?? parent.fill,
    stroke: props.stroke ?? parent.stroke,
    strokeWidth: props['stroke-width'] !== undefined ? length(props['stroke-width'], 1) : parent.strokeWidth,
    fontSize: props['font-size'] !== undefined ? length(props['font-size'], parent.fontSize) : parent.fontSize,
    anchor: props['text-anchor'] ?? parent.anchor,
    hidden:
      parent.hidden ||
      props.display === 'none' ||
      props.visibility === 'hidden' ||
      props.opacity === '0' ||
      (props['fill-opacity'] === '0' && props.stroke === undefined),
  }
}

const painted = (paint: string) => paint !== 'none' && paint !== 'transparent' && !/^url\(/.test(paint)

// An element's outline in its own units: closed rings for shapes, open runs for lines.
function outline(node: XNode): { pts: number[]; closed: boolean }[] {
  const a = node.attrs
  switch (node.name) {
    case 'path':
      return flattenPath(a.d ?? '', 0.2)
    case 'rect': {
      const x = length(a.x)
      const y = length(a.y)
      const w = length(a.width)
      const h = length(a.height)
      if (w <= 0 || h <= 0) return []
      let rx = Math.min(length(a.rx, length(a.ry)), w / 2)
      let ry = Math.min(length(a.ry, rx), h / 2)
      if (rx <= 0 || ry <= 0) rx = ry = 0
      if (!rx) return [{ pts: [x, y, x + w, y, x + w, y + h, x, y + h, x, y], closed: true }]
      const pts: number[] = []
      const corners: [number, number, number][] = [
        [x + w - rx, y + ry, -90],
        [x + w - rx, y + h - ry, 0],
        [x + rx, y + h - ry, 90],
        [x + rx, y + ry, 180],
      ]
      for (const [cx, cy, a0] of corners)
        for (let i = 0; i <= 6; i++) {
          const t = ((a0 + 15 * i) * Math.PI) / 180
          pts.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t))
        }
      pts.push(pts[0], pts[1])
      return [{ pts, closed: true }]
    }
    case 'circle':
    case 'ellipse': {
      const cx = length(a.cx)
      const cy = length(a.cy)
      const rx = node.name === 'circle' ? length(a.r) : length(a.rx)
      const ry = node.name === 'circle' ? rx : length(a.ry)
      if (rx <= 0 || ry <= 0) return []
      const pts: number[] = []
      for (let i = 0; i <= 48; i++) {
        const t = (i / 48) * Math.PI * 2
        pts.push(cx + rx * Math.cos(t), cy + ry * Math.sin(t))
      }
      return [{ pts, closed: true }]
    }
    case 'line':
      return [{ pts: [length(a.x1), length(a.y1), length(a.x2), length(a.y2)], closed: false }]
    case 'polyline':
    case 'polygon': {
      const pts = numbers(a.points ?? '')
      if (pts.length % 2) pts.pop()
      if (pts.length < 4) return []
      if (node.name === 'polygon') pts.push(pts[0], pts[1])
      return [{ pts, closed: node.name === 'polygon' }]
    }
  }
  return []
}

function textOf(node: XNode): string {
  return (node.text + node.children.map(textOf).join('')).replace(/\s+/g, ' ').trim()
}

// Every drawable element of an SVG, in the item's frame on the scene.
function walk(svg: string, item: FzItem, layerIds: Set<string>): Drawn[] {
  const { root } = parseXml(svg)
  const top = root.children.find((c) => c.name === 'svg') ?? root
  const box = numbers(top.attrs.viewBox ?? '')
  const illustrator = /Adobe Illustrator/i.test(svg.slice(0, 8000))
  const sx = box.length === 4 && box[2] > 0 ? item.w / box[2] : illustrator ? 90 / 72 : 1
  const sy = box.length === 4 && box[3] > 0 ? item.h / box[3] : illustrator ? 90 / 72 : 1
  const base = multiply(multiply([1, 0, 0, 1, item.x, item.y], item.matrix), [
    sx,
    0,
    0,
    sy,
    -(box[0] ?? 0) * sx,
    -(box[1] ?? 0) * sy,
  ])
  const out: Drawn[] = []
  const visit = (node: XNode, parentMatrix: Matrix, parentStyle: Style, layers: string[], connector: string | null) => {
    if (SKIPPED.has(node.name)) return
    const matrix = multiply(parentMatrix, parseTransform(node.attrs.transform))
    const style = styleOf(node, parentStyle)
    if (style.hidden) return
    const id = node.attrs.id ?? ''
    const here = layerIds.has(id) ? [...layers, id] : layers
    const owner = CONNECTOR.exec(id)?.[1] ?? connector
    if (node.name === 'text') {
      const value = textOf(node)
      const span = node.children.find((c) => c.name === 'tspan')
      const x = length(node.attrs.x ?? span?.attrs.x)
      const y = length(node.attrs.y ?? span?.attrs.y)
      if (value)
        out.push({
          node,
          polylines: [],
          filled: false,
          stroked: false,
          width: 0,
          style,
          layers: here,
          connector: owner,
          matrix,
          text: { value, x, y, size: style.fontSize },
        })
      return
    }
    const polylines = outline(node)
    if (polylines.length) {
      const scale = scaleOf(matrix)
      out.push({
        node,
        polylines: polylines.map((p) => ({
          pts: p.pts.flatMap((_, i) => (i % 2 ? [] : apply(matrix, p.pts[i], p.pts[i + 1]))),
          closed: p.closed,
        })),
        filled: painted(style.fill) && node.name !== 'line' && node.name !== 'polyline',
        stroked: painted(style.stroke) && style.strokeWidth > 0,
        width: style.strokeWidth * scale,
        style,
        layers: here,
        connector: owner,
        matrix,
      })
    }
    for (const c of node.children) visit(c, matrix, style, here, owner)
  }
  const style: Style = { fill: 'black', stroke: 'none', strokeWidth: 1, fontSize: 12, anchor: 'start', hidden: false }
  const ids = top.attrs.id && layerIds.has(top.attrs.id) ? [top.attrs.id] : []
  for (const c of top.children) visit(c, base, style, ids, null)
  return out
}

const mm = (pts: number[]) => Float64Array.from(pts, (v) => v * MM_PER_PX)

function signedArea(r: number[]) {
  let a = 0
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]
  return a / 2
}

function rings(polylines: { pts: number[] }[]): Shape | null {
  const usable = polylines.filter((p) => p.pts.length >= 6).map((p) => p.pts)
  usable.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))
  return usable.length ? { t: 'poly', rings: usable.map(mm) } : null
}

// A part's label, one stroke-font line per thing it shows, from its top left corner down. Fritzing sizes labels in
// points of a font whose capitals are about 0.7 of its size.
function titleText(item: FzItem, upright = false) {
  const t = item.title
  if (!t) return []
  const m = multiply([1, 0, 0, 1, t.x, t.y], t.matrix)
  const em = (t.size / 72) * 90
  const mirror = m[0] * m[3] - m[1] * m[2] < 0
  const angle = (-Math.atan2(m[1], m[0]) * 180) / Math.PI
  const size = em * scaleOf(m) * MM_PER_PX * TEXT_SCALE
  if (!(size > 0)) return []
  return t.lines.flatMap((line, i) => {
    const [x, y] = apply(m, 0, em * (0.25 + 1.2 * i))
    return strokeText(line, x * MM_PER_PX, y * MM_PER_PX, {
      size,
      thickness: size / 7,
      ...(upright
        ? readable(angle, 'left', 'top', mirror)
        : { angle: mirror ? -angle : angle, h: 'left' as const, v: 'top' as const, mirror }),
    }).map((pts) => ({ pts, w: size / 7 }))
  })
}

// A wire's centre line in scene pixels, a curved one in short straight steps.
function wirePoints(w: FzWire) {
  if (!w.curve) return [w.x1, w.y1, w.x2, w.y2]
  const [ax, ay, bx, by] = w.curve
  const pts: number[] = []
  for (let i = 0; i <= 24; i++) {
    const t = i / 24
    const u = 1 - t
    pts.push(
      u * u * u * w.x1 + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * w.x2,
      u * u * u * w.y1 + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * w.y2,
    )
  }
  return pts
}

// Text in the scene's frame: its size, turn and mirroring come from the transform down to it.
type HAlign = 'left' | 'center' | 'right'
type VAlign = 'top' | 'center' | 'bottom'

// Schematic text kept readable as KiCad keeps it: a flipped symbol's text isn't mirrored but set on the side of its
// baseline that the mirrored text covered, and text that would read upside down is turned round.
function readable(angle: number, h: HAlign, v: VAlign, mirror: boolean) {
  let a = (((angle % 360) + 540) % 360) - 180
  if (mirror) v = v === 'bottom' ? 'top' : v === 'top' ? 'bottom' : v
  if (a > 90 || a <= -90) {
    a += 180
    h = h === 'left' ? 'right' : h === 'right' ? 'left' : h
    v = v === 'bottom' ? 'top' : v === 'top' ? 'bottom' : v
  }
  return { angle: a, h, v, mirror: false }
}

function textLines(d: Drawn, scale = TEXT_SCALE, upright = false) {
  const t = d.text!
  const [x, y] = apply(d.matrix, t.x, t.y)
  const m = d.matrix
  const mirror = m[0] * m[3] - m[1] * m[2] < 0
  const angle = (-Math.atan2(m[1], m[0]) * 180) / Math.PI
  const size = t.size * scaleOf(m) * MM_PER_PX * scale
  if (!(size > 0)) return []
  const h: HAlign = d.style.anchor === 'middle' ? 'center' : d.style.anchor === 'end' ? 'right' : 'left'
  if (upright)
    return strokeText(t.value, x * MM_PER_PX, y * MM_PER_PX, {
      size,
      thickness: size / 7,
      ...readable(angle, h, 'bottom', mirror),
    }).map((pts) => ({ pts, w: size / 7 }))
  return strokeText(t.value, x * MM_PER_PX, y * MM_PER_PX, {
    size,
    thickness: size / 7,
    angle: mirror ? -angle : angle,
    h,
    v: 'bottom',
    mirror,
  }).map((pts) => ({ pts, w: size / 7 }))
}

function itemCorners(item: FzItem, into: Bounds) {
  for (const [px, py] of [
    [0, 0],
    [item.w, 0],
    [0, item.h],
    [item.w, item.h],
  ]) {
    const [x, y] = apply(multiply([1, 0, 0, 1, item.x, item.y], item.matrix), px, py)
    grow(into, x * MM_PER_PX, y * MM_PER_PX)
  }
  return into
}

function partValue(props: Record<string, string> | undefined) {
  if (!props) return undefined
  for (const key of ['resistance', 'capacitance', 'inductance', 'voltage', 'color', 'chip label', 'type'])
    for (const [k, v] of Object.entries(props)) if (k.toLowerCase() === key && v) return v
  return undefined
}

function padName(item: FzItem, connector: string) {
  const name = item.connectors?.[connector]?.trim()
  if (name && name.length <= 12) return name
  return String(Number(/\d+/.exec(connector)?.[0] ?? 0) + 1)
}

// ---- PCB view ----

function readBoard(scene: FzScene, title: string): Board {
  const table = new LayerTable()
  const items: Item[] = []
  const holes: Hole[] = []
  const parts: Part[] = []
  const notes: string[] = []
  const holeAt = new Set<string>()
  const add = (layer: string, kind: ItemKind, shape: Shape | null, tags: Partial<Item> = {}) => {
    if (shape) items.push({ layer: table.get(layer), kind, shape, ...tags })
  }
  let missing = 0

  for (const item of scene.items) {
    if (item.kind === 'board') {
      const corners = itemCorners(item, emptyBounds())
      const m = multiply([1, 0, 0, 1, item.x, item.y], item.matrix)
      const pts = [0, 0, item.w, 0, item.w, item.h, 0, item.h, 0, 0].flatMap((_, i, a) =>
        i % 2 ? [] : apply(m, a[i], a[i + 1]),
      )
      if (hasArea(corners)) add('Edge.Cuts', 'graphic', { t: 'line', pts: mm(pts), w: 0.1 })
      continue
    }
    if (item.kind === 'box') {
      missing++
      const m = multiply([1, 0, 0, 1, item.x, item.y], item.matrix)
      const pts = [0, 0, item.w, 0, item.w, item.h, 0, item.h, 0, 0].flatMap((_, i, a) =>
        i % 2 ? [] : apply(m, a[i], a[i + 1]),
      )
      add('Dwgs.User', 'graphic', { t: 'line', pts: mm(pts), w: 0.15 })
      const [cx, cy] = apply(m, item.w / 2, item.h / 2)
      for (const pts of strokeText(item.label.slice(0, 24), cx * MM_PER_PX, cy * MM_PER_PX, {
        size: 1.2,
        thickness: 0.15,
        h: 'center',
        v: 'center',
      }))
        add('Dwgs.User', 'text', { t: 'line', pts, w: 0.15 })
      continue
    }
    if (item.hole) {
      // Fritzing draws a via or hole from its size: a ring around the drill, centred in the item.
      const across = item.hole.drill + 2 * item.hole.ring
      const half = ((across / 25.4) * 90) / 2
      const [cx, cy] = apply(multiply([1, 0, 0, 1, item.x, item.y], item.matrix), half, half)
      const x = cx * MM_PER_PX
      const y = cy * MM_PER_PX
      const r = item.hole.drill / 2
      if (item.hole.ring > 0)
        for (const layer of ['F.Cu', 'B.Cu'])
          add(layer, item.hole.via ? 'via' : 'pad', { t: 'circle', x, y, r: r + item.hole.ring, w: 0 })
      const hole: Hole = { x, y, r, plated: item.hole.ring > 0 }
      if (item.hole.ring > 0) hole.reach = r + item.hole.ring
      if (item.hole.via) hole.via = true
      holes.push(hole)
      continue
    }
    if (item.kind !== 'image' || !item.svg) continue
    const allowed = new Set(item.layers?.length ? item.layers : Object.keys(BOARD_LAYERS))
    const copperFill = Boolean(item.layer?.startsWith('groundplane'))
    // A part flipped to the bottom keeps its top layers' ids but sits on copper0.
    const flipped =
      !copperFill &&
      (Boolean(item.bottom) || (item.layer === 'copper0' && allowed.has('copper1') && !allowed.has('copper0')))
    const index = parts.length
    const firstItem = items.length
    const firstHole = holes.length
    let drawn: Drawn[]
    try {
      drawn = walk(item.svg, item, new Set(Object.keys(BOARD_LAYERS)))
    } catch {
      continue
    }
    for (const d of drawn) {
      const layers = [
        ...new Set(
          d.layers
            .filter((l) => allowed.has(l) || (flipped && allowed.has(FLIPPED[l])))
            .map((l) => BOARD_LAYERS[flipped ? (FLIPPED[l] ?? l) : l]),
        ),
      ]
      if (!layers.length) continue
      const tags: Partial<Item> = copperFill ? {} : { part: index }
      if (d.connector) tags.pad = padName(item, d.connector)
      if (d.text) {
        for (const { pts, w } of textLines(d))
          for (const layer of layers) if (!layer.endsWith('.Cu')) add(layer, 'text', { t: 'line', pts, w }, tags)
        continue
      }
      for (const layer of layers) {
        const copper = layer.endsWith('.Cu')
        if (layer === 'Edge.Cuts') {
          if (d.filled)
            for (const p of d.polylines)
              add(layer, 'graphic', {
                t: 'line',
                pts: mm(p.closed || p.pts.length < 6 ? p.pts : [...p.pts, p.pts[0], p.pts[1]]),
                w: 0.1,
              })
          else
            for (const p of d.polylines)
              add('Dwgs.User', 'graphic', { t: 'line', pts: mm(p.pts), w: Math.max(0.05, d.width * MM_PER_PX) })
          continue
        }
        const ring =
          copper && d.connector && !d.filled && d.stroked && (d.node.name === 'circle' || d.node.name === 'ellipse')
        if (ring) {
          // A through-hole pad: a copper ring whose inside is the drill.
          const r = length(d.node.attrs.r ?? d.node.attrs.rx) * scaleOf(d.matrix)
          const [cx, cy] = apply(d.matrix, length(d.node.attrs.cx), length(d.node.attrs.cy))
          const outer = (r + d.width / 2) * MM_PER_PX
          const inner = (r - d.width / 2) * MM_PER_PX
          add(layer, 'pad', { t: 'circle', x: cx * MM_PER_PX, y: cy * MM_PER_PX, r: outer, w: 0 }, tags)
          const key = `${cx.toFixed(2)},${cy.toFixed(2)}`
          if (inner > 0.01 && !holeAt.has(key)) {
            holeAt.add(key)
            const hole: Hole = {
              x: cx * MM_PER_PX,
              y: cy * MM_PER_PX,
              r: inner,
              reach: outer,
              plated: true,
              part: index,
            }
            if (tags.pad) hole.pad = tags.pad
            holes.push(hole)
          }
          continue
        }
        const fill = d.layers.some((l) => l.startsWith('groundplane'))
        const kind: ItemKind = fill ? 'zone' : copper ? (d.connector ? 'pad' : 'graphic') : 'graphic'
        if (d.filled && copper) {
          // Each separate piece of copper on its own, so pieces that don't touch aren't joined.
          const shape = rings(d.polylines)
          if (shape?.t === 'poly')
            for (const piece of areaPieces(shape.rings)) add(layer, kind, { t: 'poly', rings: piece }, tags)
        } else if (d.filled) add(layer, kind, rings(d.polylines), tags)
        if (d.stroked)
          for (const p of d.polylines) add(layer, kind, { t: 'line', pts: mm(p.pts), w: d.width * MM_PER_PX }, tags)
      }
    }
    if (copperFill || (items.length === firstItem && holes.length === firstHole)) continue
    for (const { pts, w } of titleText(item))
      add(flipped ? 'B.SilkS' : 'F.SilkS', 'text', { t: 'line', pts, w }, { part: index })
    const bbox = emptyBounds()
    for (let i = firstItem; i < items.length; i++) shapeBounds(items[i].shape, bbox)
    for (let i = firstHole; i < holes.length; i++) grow(bbox, holes[i].x, holes[i].y, holes[i].r)
    if (!hasArea(bbox)) itemCorners(item, bbox)
    const [x, y] = apply(multiply([1, 0, 0, 1, item.x, item.y], item.matrix), item.w / 2, item.h / 2)
    parts.push({
      ref: item.label,
      value: partValue(item.properties),
      footprint: item.properties?.package,
      side: flipped ? 'bottom' : 'top',
      x: x * MM_PER_PX,
      y: y * MM_PER_PX,
      rotation: (-Math.atan2(item.matrix[1], item.matrix[0]) * 180) / Math.PI,
      bbox,
    })
  }

  for (const w of scene.wires) {
    const layer = w.layer === 'copper0trace' ? 'B.Cu' : w.layer === 'copper1trace' ? 'F.Cu' : null
    if (!layer) continue
    add(layer, 'track', {
      t: 'line',
      pts: mm(wirePoints(w)),
      w: w.width * MM_PER_PX,
    })
  }

  if (missing)
    notes.push(
      `${missing === 1 ? 'One part' : `${missing} parts`} on the PCB ${missing === 1 ? 'has' : 'have'} no drawing the viewer can load, so ${missing === 1 ? 'it shows' : 'they show'} as a labelled outline.`,
    )
  const bounds = emptyBounds()
  const edge = table.has('Edge.Cuts') ? table.get('Edge.Cuts') : -1
  for (const it of items) if (edge < 0 || it.layer === edge) shapeBounds(it.shape, bounds)
  if (!hasArea(bounds)) for (const it of items) shapeBounds(it.shape, bounds)
  for (const h of holes) grow(bounds, h.x, h.y, h.r)
  return { title, layers: table.layers, items, holes, parts, nets: [], bounds, notes }
}

// ---- Schematic view ----

function luminance(color: string) {
  const c = color.trim().toLowerCase()
  if (c === 'white') return 1
  if (c === 'black') return 0
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(c)?.[1]
  let r = 0
  let g = 0
  let b = 0
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((ch) => ch + ch).join('') : hex
    r = parseInt(full.slice(0, 2), 16)
    g = parseInt(full.slice(2, 4), 16)
    b = parseInt(full.slice(4, 6), 16)
  } else {
    const rgb = /rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(c)
    if (!rgb) return 0.5
    ;[r, g, b] = [Number(rgb[1]), Number(rgb[2]), Number(rgb[3])]
  }
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255
}

function readSchematic(scene: FzScene, title: string): Schematic {
  const shapes: SchShape[] = []
  const symbols: SchSymbol[] = []
  const notes: string[] = []
  let missing = 0
  for (const item of scene.items) {
    const index = symbols.length
    const symbol: SchSymbol = {
      ref: item.label,
      value: partValue(item.properties),
      bbox: emptyBounds(),
      props: Object.entries(item.properties ?? {}).filter(
        ([k, v]) => k && v && v.length < 200 && !/^(family|editable pin labels|shape)$/i.test(k),
      ),
    }
    const first = shapes.length
    const add = (shape: Shape, color: string, role: SchShape['role'], fill?: string) =>
      shapes.push(fill ? { shape, color, role, fill, part: index } : { shape, color, role, part: index })
    if (item.kind === 'box') {
      missing++
      const m = multiply([1, 0, 0, 1, item.x, item.y], item.matrix)
      const pts = [0, 0, item.w, 0, item.w, item.h, 0, item.h, 0, 0].flatMap((_, i, a) =>
        i % 2 ? [] : apply(m, a[i], a[i + 1]),
      )
      add({ t: 'line', pts: mm(pts), w: 0.15 }, SCHEMATIC_COLORS.note, 'note')
      const [cx, cy] = apply(m, item.w / 2, item.h / 2)
      for (const pts of strokeText(item.label.slice(0, 24), cx * MM_PER_PX, cy * MM_PER_PX, {
        size: 1.27,
        thickness: 0.16,
        h: 'center',
        v: 'center',
      }))
        add({ t: 'line', pts, w: 0.16 }, SCHEMATIC_COLORS.note, 'note')
    } else if (item.kind === 'image' && item.svg) {
      let drawn: Drawn[]
      try {
        drawn = walk(item.svg, item, new Set(['schematic']))
      } catch {
        drawn = []
      }
      const scoped = drawn.some((d) => d.layers.includes('schematic'))
      for (const d of drawn) {
        if (scoped && !d.layers.includes('schematic')) continue
        if (/terminal/i.test(d.node.attrs.id ?? '') || /terminal/i.test(d.node.attrs.class ?? '')) continue
        const pin = Boolean(d.connector) || /pin/i.test(d.node.attrs.class ?? '')
        if (d.text) {
          for (const { pts, w } of textLines(d, TEXT_SCALE, true))
            add({ t: 'line', pts, w }, pin ? SCHEMATIC_COLORS.pinNumber : SCHEMATIC_COLORS.reference, 'text')
          continue
        }
        const color = pin ? SCHEMATIC_COLORS.pin : SCHEMATIC_COLORS.body
        if (d.filled) {
          const light = luminance(d.style.fill) > 0.8
          const shape = rings(d.polylines)
          if (shape)
            add(
              shape,
              light ? SCHEMATIC_COLORS.bodyFill : color,
              pin ? 'pin' : 'symbol',
              light ? SCHEMATIC_COLORS.bodyFill : color,
            )
        }
        if (d.stroked && luminance(d.style.stroke) < 0.9)
          for (const p of d.polylines)
            add({ t: 'line', pts: mm(p.pts), w: Math.max(0.05, d.width * MM_PER_PX) }, color, pin ? 'pin' : 'symbol')
      }
      for (const { pts, w } of titleText(item, true)) add({ t: 'line', pts, w }, SCHEMATIC_COLORS.reference, 'text')
    } else continue
    for (let i = first; i < shapes.length; i++) shapeBounds(shapes[i].shape, symbol.bbox)
    if (!hasArea(symbol.bbox)) itemCorners(item, symbol.bbox)
    symbols.push(symbol)
  }
  for (const w of scene.wires)
    shapes.push({
      shape: { t: 'line', pts: mm(wirePoints(w)), w: Math.min(0.4, Math.max(0.15, w.width * MM_PER_PX)) },
      color: SCHEMATIC_COLORS.wire,
      role: 'wire',
    })
  if (missing)
    notes.push(
      `${missing === 1 ? 'One part' : `${missing} parts`} in the schematic ${missing === 1 ? 'has' : 'have'} no drawing the viewer can load, so ${missing === 1 ? 'it shows' : 'they show'} as a labelled outline.`,
    )
  const bounds = emptyBounds()
  for (const s of shapes) shapeBounds(s.shape, bounds)
  return {
    title,
    sheets: [
      { name: title || 'Schematic', parent: -1, path: '', paper: null, shapes, symbols, pins: [], links: [], bounds },
    ],
    nets: [],
    notes,
  }
}

export function readFritzing(scenes: { pcb?: FzScene; schematic?: FzScene }, title: string): Design {
  return {
    board: scenes.pcb ? readBoard(scenes.pcb, title) : null,
    schematic: scenes.schematic ? readSchematic(scenes.schematic, title) : null,
  }
}
