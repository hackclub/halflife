import { strokeText } from '../../vendor/kicanvas-extract.js'
import { child, children, parseXml, path, type XNode } from '../../viewers/eagle/xml'
import {
  emptyBounds,
  grow,
  hasArea,
  shapeBounds,
  type Board,
  type BoardLayer,
  type Design,
  type Hole,
  type Item,
  type ItemKind,
  type LayerKind,
  type Part,
  type SchPin,
  type SchShape,
  type SchSymbol,
  type Schematic,
  type Shape,
  type Sheet,
  type SheetLink,
  type Side,
} from '../model'
import { SCHEMATIC_COLORS } from '../palette'
import { pourPolygons, type Pour, type PourPad } from './eaglePour'

// Eagle XML boards, schematics and libraries read into the shared model. Eagle works in millimetres with y pointing up,
// so every point is flipped on the way out; layers are mapped onto KiCad's names so the board takes KiCad's colours.

export interface EaglePart {
  name: string
  value: string
  device: string
  package: string
  library: string
}

export interface EagleInfo {
  kind: 'board' | 'schematic' | 'library'
  version: string
  parts: EaglePart[]
}

export interface EagleDesign extends Design {
  eagle: EagleInfo
}

type Matrix = [number, number, number, number, number, number]

interface Rot {
  angle: number
  mirror: boolean
  spin: boolean
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const NO_ROT: Rot = { angle: 0, mirror: false, spin: false }
const ARC_STEP = 6
const MAX_LIBRARY_ITEMS = 1500
const MAX_MODULE_DEPTH = 8
const MAX_MODULE_SHEETS = 400
const MAX_FRAME_COLUMNS = 127
const MAX_FRAME_ROWS = 26
const PIN_LENGTH: Record<string, number> = { point: 0, short: 2.54, middle: 5.08, long: 7.62 }
const JUNCTION_RADIUS = 0.45
const PORT_LENGTH = 5.08
const MIL = 0.0254

const num = (node: XNode, key: string, fallback = 0) => {
  const v = Number(node.attrs[key])
  return Number.isFinite(v) ? v : fallback
}
const upper = (node: XNode) => (node.attrs.name ?? '').toUpperCase()
const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`

function parseRot(value: string | undefined): Rot {
  const m = value ? /^([SM]*)R(-?[\d.]+)$/.exec(value) : null
  if (!m) return NO_ROT
  return { angle: ((Number(m[2]) % 360) + 360) % 360, mirror: m[1].includes('M'), spin: m[1].includes('S') }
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

// Eagle mirrors x first, then rotates anticlockwise, then moves.
function placement(x: number, y: number, rot: Rot): Matrix {
  const r = (rot.angle * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  const m = rot.mirror ? -1 : 1
  return rot.mirror ? [-c, s, s, c, x, y] : [c, s, -s, c, x, y]
}

const isMirrored = (m: Matrix) => m[0] * m[3] - m[1] * m[2] < 0

function angleOf(m: Matrix) {
  const a = (Math.atan2(m[1], isMirrored(m) ? -m[0] : m[0]) * 180) / Math.PI
  return ((a % 360) + 360) % 360
}

// Points come out in the model's axes: y down.
function push(out: number[], m: Matrix, x: number, y: number) {
  out.push(m[0] * x + m[2] * y + m[4], -(m[1] * x + m[3] * y + m[5]))
}

// The points after (x1, y1) along a straight or curved Eagle wire; curve is the arc's anticlockwise sweep in degrees.
function arcTo(out: number[], m: Matrix, x1: number, y1: number, x2: number, y2: number, curve: number) {
  const chord = Math.hypot(x2 - x1, y2 - y1)
  if (!curve || chord < 1e-9) return push(out, m, x2, y2)
  const t = (curve * Math.PI) / 180
  const d = chord / 2 / Math.tan(t / 2)
  const cx = (x1 + x2) / 2 - ((y2 - y1) / chord) * d
  const cy = (y1 + y2) / 2 + ((x2 - x1) / chord) * d
  const start = Math.atan2(y1 - cy, x1 - cx)
  const r = Math.hypot(x1 - cx, y1 - cy)
  const steps = Math.max(2, Math.ceil(Math.abs(curve) / ARC_STEP))
  for (let i = 1; i < steps; i++) {
    const a = start + (t * i) / steps
    push(out, m, cx + r * Math.cos(a), cy + r * Math.sin(a))
  }
  push(out, m, x2, y2)
}

function polygonRing(node: XNode, m: Matrix) {
  const vertices = children(node, 'vertex')
  if (vertices.length < 2) return null
  const out: number[] = []
  vertices.forEach((v, i) => {
    const next = vertices[(i + 1) % vertices.length]
    if (i === 0) push(out, m, num(v, 'x'), num(v, 'y'))
    arcTo(out, m, num(v, 'x'), num(v, 'y'), num(next, 'x'), num(next, 'y'), num(v, 'curve'))
  })
  out.length -= 2
  return new Float64Array(out)
}

function closed(ring: Float64Array) {
  const out = new Float64Array(ring.length + 2)
  out.set(ring)
  out[ring.length] = ring[0]
  out[ring.length + 1] = ring[1]
  return out
}

// A rectangle of w by h centred on the origin with corners of radius r, in local coordinates.
function roundRect(m: Matrix, w: number, h: number, r: number, dx = 0): Float64Array {
  const out: number[] = []
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  if (r < 1e-6) {
    for (const [x, y] of [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ])
      push(out, m, x + dx, y)
    return new Float64Array(out)
  }
  const corners: [number, number, number][] = [
    [w / 2 - r, -h / 2 + r, -Math.PI / 2],
    [w / 2 - r, h / 2 - r, 0],
    [-w / 2 + r, h / 2 - r, Math.PI / 2],
    [-w / 2 + r, -h / 2 + r, Math.PI],
  ]
  const steps = r > 0.5 ? 12 : 6
  for (const [cx, cy, a0] of corners)
    for (let i = 0; i <= steps; i++) {
      const a = a0 + (Math.PI / 2) * (i / steps)
      push(out, m, cx + dx + r * Math.cos(a), cy + r * Math.sin(a))
    }
  return new Float64Array(out)
}

function octagon(m: Matrix, w: number, h: number): Float64Array {
  // A regular octagon's corners are cut back 1 - 1/√2 of its half width along each side; a long one stretches along x.
  const c = (Math.min(w, h) / 2) * (2 - Math.SQRT2)
  const hw = w / 2
  const hh = h / 2
  const out: number[] = []
  for (const [x, y] of [
    [hw, -hh + c],
    [hw, hh - c],
    [hw - c, hh],
    [-hw + c, hh],
    [-hw, hh - c],
    [-hw, -hh + c],
    [-hw + c, -hh],
    [hw - c, -hh],
  ])
    push(out, m, x, y)
  return new Float64Array(out)
}

// ---------------------------------------------------------------------------------------------------------------
// Text, in KiCad's stroke font.

const ALIGN: Record<string, [number, number]> = {
  'bottom-left': [0, 0],
  'bottom-center': [1, 0],
  'bottom-right': [2, 0],
  'center-left': [0, 1],
  center: [1, 1],
  'center-right': [2, 1],
  'top-left': [0, 2],
  'top-center': [1, 2],
  'top-right': [2, 2],
}
const H = ['left', 'center', 'right'] as const
const V = ['bottom', 'center', 'top'] as const

// Eagle draws text between a pair of ! with a bar over it, as KiCad does for ~{…}.
function markup(text: string) {
  let out = ''
  let over = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\' && text[i + 1] === '!') {
      out += '!'
      i++
    } else if (c === '!') {
      out += over ? '}' : '~{'
      over = !over
    } else out += c
  }
  return over ? `${out}}` : out
}

interface TextStyle {
  size: number
  ratio: number
  align?: string
  // Schematic text never reads mirrored, as in Eagle's schematic editor.
  readable?: boolean
}

function textLines(text: string, x: number, y: number, rot: Rot, m: Matrix, style: TextStyle) {
  if (!text.trim()) return null
  const em = isMirrored(m)
  let angle = (((angleOf(m) + (em ? -rot.angle : rot.angle)) % 360) + 360) % 360
  let mirror = em !== rot.mirror
  let [h, v] = ALIGN[style.align ?? ''] ?? [0, 0]
  if (mirror && style.readable) {
    mirror = false
    h = 2 - h
  }
  // Eagle keeps text readable from the bottom or right unless it is spun.
  if (!rot.spin && angle > 90.01 && angle <= 270.01) {
    angle = (angle + 180) % 360
    h = 2 - h
    v = 2 - v
  }
  const thickness = Math.max(style.size * (style.ratio / 100), 0.02)
  // Eagle's size includes the stroke; KiCad's does not.
  const size = Math.max(style.size - thickness, style.size * 0.5)
  const ax = m[0] * x + m[2] * y + m[4]
  const ay = m[1] * x + m[3] * y + m[5]
  const lines = strokeText(markup(text), ax, -ay, { size, thickness, angle, h: H[h], v: V[v], mirror })
  return lines.length ? { lines, w: thickness } : null
}

// ---------------------------------------------------------------------------------------------------------------
// Board layers.

interface LayerSpec {
  name: string
  kind: LayerKind
  side: Side
}

const TOP_BOTTOM: Record<number, [string, LayerKind]> = {
  21: ['F.SilkS', 'silk'],
  22: ['B.SilkS', 'silk'],
  25: ['F.SilkS', 'silk'],
  26: ['B.SilkS', 'silk'],
  // Values are left off Eagle's silkscreen output, so they go where KiCad keeps them, on the fab layers.
  27: ['F.Fab', 'fab'],
  28: ['B.Fab', 'fab'],
  29: ['F.Mask', 'mask'],
  30: ['B.Mask', 'mask'],
  31: ['F.Paste', 'paste'],
  32: ['B.Paste', 'paste'],
  35: ['F.Adhes', 'adhesive'],
  36: ['B.Adhes', 'adhesive'],
  51: ['F.Fab', 'fab'],
  52: ['B.Fab', 'fab'],
}
const EDGE = new Set([20, 46])
const RULE_AREAS = new Set([39, 40, 41, 42, 43])
const DOCUMENT = 48
const UNROUTED = 19

const FLIP: Record<number, number> = {}
for (const [a, b] of [
  [1, 16],
  [21, 22],
  [23, 24],
  [25, 26],
  [27, 28],
  [29, 30],
  [31, 32],
  [33, 34],
  [35, 36],
  [37, 38],
  [39, 40],
  [41, 42],
  [51, 52],
]) {
  FLIP[a] = b
  FLIP[b] = a
}
for (let i = 2; i <= 15; i++) FLIP[i] = 17 - i

const DEFAULT_LAYER_NAMES: Record<number, string> = {
  1: 'Top',
  16: 'Bottom',
  17: 'Pads',
  18: 'Vias',
  19: 'Unrouted',
  20: 'Dimension',
  21: 'tPlace',
  22: 'bPlace',
  23: 'tOrigins',
  24: 'bOrigins',
  25: 'tNames',
  26: 'bNames',
  27: 'tValues',
  28: 'bValues',
  29: 'tStop',
  30: 'bStop',
  31: 'tCream',
  32: 'bCream',
  33: 'tFinish',
  34: 'bFinish',
  35: 'tGlue',
  36: 'bGlue',
  37: 'tTest',
  38: 'bTest',
  39: 'tKeepout',
  40: 'bKeepout',
  41: 'tRestrict',
  42: 'bRestrict',
  43: 'vRestrict',
  44: 'Drills',
  45: 'Holes',
  46: 'Milling',
  47: 'Measures',
  48: 'Document',
  49: 'Reference',
  51: 'tDocu',
  52: 'bDocu',
}

const isCopper = (layer: number) => layer >= 1 && layer <= 16

class BoardLayers {
  layers: BoardLayer[] = []
  #byName = new Map<string, number>()
  #byEagle = new Map<number, number>()
  #inner = new Map<number, number>()
  #user = 0
  copper: number[] = []

  constructor(
    private names: Map<number, string>,
    inner: number[],
    bottom: boolean,
  ) {
    inner.forEach((n, i) => this.#inner.set(n, i + 1))
    this.copper = [1, ...inner, ...(bottom ? [16] : [])]
    for (const n of this.copper) this.index(n)
  }

  #spec(n: number): LayerSpec {
    if (n === 1) return { name: 'F.Cu', kind: 'copper', side: 'top' }
    if (n === 16) return { name: 'B.Cu', kind: 'copper', side: 'bottom' }
    const inner = this.#inner.get(n)
    if (inner !== undefined) return { name: `In${inner}.Cu`, kind: 'copper', side: 'inner' }
    const sided = TOP_BOTTOM[n]
    if (sided) return { name: sided[0], kind: sided[1], side: sided[0].startsWith('F.') ? 'top' : 'bottom' }
    if (EDGE.has(n)) return { name: 'Edge.Cuts', kind: 'edge', side: 'none' }
    if (n === DOCUMENT) return { name: 'Dwgs.User', kind: 'user', side: 'none' }
    return { name: '', kind: 'user', side: 'none' }
  }

  label(n: number) {
    return this.names.get(n) ?? DEFAULT_LAYER_NAMES[n] ?? `Layer ${n}`
  }

  // The model's layer for an Eagle layer number, or -1 for inner copper the stack doesn't have.
  index(n: number): number {
    const known = this.#byEagle.get(n)
    if (known !== undefined) return known
    if (n >= 2 && n <= 15 && !this.#inner.has(n)) return -1
    const spec = this.#spec(n)
    if (!spec.name) spec.name = `User.${++this.#user}`
    let index = this.#byName.get(spec.name)
    const label = this.label(n)
    if (index === undefined) {
      index = this.layers.length
      this.layers.push({ ...spec, label })
      this.#byName.set(spec.name, index)
    } else {
      const layer = this.layers[index]
      const labels = (layer.label ?? '').split(', ').filter(Boolean)
      if (!labels.includes(label)) layer.label = [...labels, label].join(', ')
    }
    this.#byEagle.set(n, index)
    return index
  }

  named(name: string, kind: LayerKind, side: Side, label?: string) {
    let index = this.#byName.get(name)
    if (index === undefined) {
      index = this.layers.length
      this.layers.push(label ? { name, kind, side, label } : { name, kind, side })
      this.#byName.set(name, index)
    }
    return index
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Design rules that size pads, vias and their mask and paste openings.

function designParams(board: XNode | undefined) {
  const params = new Map<string, string>()
  for (const p of children(child(board, 'designrules'), 'param')) params.set(p.attrs.name, p.attrs.value)
  return params
}

function length(params: Map<string, string>, key: string, fallback: number) {
  const raw = params.get(key)?.split(/\s+/)[0]
  const m = raw ? /^(-?[\d.]+)(mil|mm|in|mic)?$/.exec(raw) : null
  if (!m) return fallback
  const v = Number(m[1])
  return m[2] === 'mil' ? v * MIL : m[2] === 'in' ? v * 25.4 : m[2] === 'mic' ? v / 1000 : v
}

function ratio(params: Map<string, string>, key: string, fallback: number) {
  const v = Number(params.get(key)?.split(/\s+/)[0])
  return Number.isFinite(v) ? v : fallback
}

type Restring = [number, number, number]

interface Rules {
  padTop: Restring
  padInner: Restring
  padBottom: Restring
  viaOuter: Restring
  viaInner: Restring
  stop: Restring
  cream: Restring
  viaStopLimit: number
  elongationLong: number
  elongationOffset: number
  innerDiameter: boolean
  shapeTop: number
  shapeBottom: number
}

function designRules(params: Map<string, string>): Rules {
  const rule = (r: string, min: string, max: string, dr: number, dmin: number, dmax: number): Restring => [
    ratio(params, r, dr),
    length(params, min, dmin),
    length(params, max, dmax),
  ]
  return {
    padTop: rule('rvPadTop', 'rlMinPadTop', 'rlMaxPadTop', 0.25, 10 * MIL, 20 * MIL),
    padInner: rule('rvPadInner', 'rlMinPadInner', 'rlMaxPadInner', 0.25, 10 * MIL, 20 * MIL),
    padBottom: rule('rvPadBottom', 'rlMinPadBottom', 'rlMaxPadBottom', 0.25, 10 * MIL, 20 * MIL),
    viaOuter: rule('rvViaOuter', 'rlMinViaOuter', 'rlMaxViaOuter', 0.25, 8 * MIL, 20 * MIL),
    viaInner: rule('rvViaInner', 'rlMinViaInner', 'rlMaxViaInner', 0.25, 8 * MIL, 20 * MIL),
    stop: rule('mvStopFrame', 'mlMinStopFrame', 'mlMaxStopFrame', 1, 4 * MIL, 4 * MIL),
    cream: rule('mvCreamFrame', 'mlMinCreamFrame', 'mlMaxCreamFrame', 0, 0, 0),
    viaStopLimit: length(params, 'mlViaStopLimit', 0),
    elongationLong: ratio(params, 'psElongationLong', 100) / 100,
    elongationOffset: ratio(params, 'psElongationOffset', 100) / 100,
    // Which layers take a pad's own diameter rather than the restring alone; inner layers don't by default.
    innerDiameter: (ratio(params, 'useDiameter', 13) & 2) !== 0,
    shapeTop: ratio(params, 'psTop', -1),
    shapeBottom: ratio(params, 'psBottom', -1),
  }
}

const clampRule = (value: number, [r, min, max]: Restring) => Math.min(max, Math.max(min, value * r))
const annulus = (drill: number, rule: Restring) => drill + 2 * clampRule(drill, rule)

// ---------------------------------------------------------------------------------------------------------------
// Libraries.

const indexes = new WeakMap<XNode, Map<string, Map<string, XNode>>>()

function named(parent: XNode | undefined, tag: string, name: string | undefined) {
  if (!parent || name === undefined) return undefined
  let byTag = indexes.get(parent)
  if (!byTag) indexes.set(parent, (byTag = new Map()))
  let index = byTag.get(tag)
  if (!index) {
    index = new Map()
    for (const c of parent.children) if (c.name === tag && !index.has(c.attrs.name)) index.set(c.attrs.name, c)
    byTag.set(tag, index)
  }
  return index.get(name)
}

function indexLibraries(libraries: XNode | undefined) {
  const key = (name: string | undefined, urn: string | undefined) => `${name ?? ''}\u0000${urn ?? ''}`
  const byKey = new Map<string, XNode>()
  const byName = new Map<string, XNode>()
  for (const lib of children(libraries, 'library')) {
    byKey.set(key(lib.attrs.name, lib.attrs.urn), lib)
    if (!byName.has(lib.attrs.name)) byName.set(lib.attrs.name, lib)
  }
  return (name: string | undefined, urn: string | undefined) => byKey.get(key(name, urn)) ?? byName.get(name ?? '')
}

function layerNames(drawing: XNode | undefined) {
  const names = new Map<number, string>()
  for (const l of children(child(drawing, 'layers'), 'layer'))
    if (l.attrs.name) names.set(Number(l.attrs.number), l.attrs.name)
  return names
}

// ---------------------------------------------------------------------------------------------------------------
// Boards.

interface BoardCtx {
  layers: BoardLayers
  items: Item[]
  holes: Hole[]
  rules: Rules
  // Eagle layer numbers are swapped top for bottom inside a mirrored element.
  flip: boolean
  part?: number
  padNets?: Map<string, number>
  resolve: (text: string) => string | null
  // What the polygon pours keep clear of or join: every pad and via, and the restrict areas by copper layer.
  pads: PourPad[]
  restrict: Map<number, Shape[]>
}

function pourPad(
  ctx: BoardCtx,
  layer: number,
  kind: 'pad' | 'via',
  shape: Shape,
  local: Matrix,
  s: PadShape,
  spoke: number,
  thermals: boolean,
  net: number | undefined,
) {
  if (layer < 0) return
  const o: number[] = []
  push(o, local, 0, 0)
  push(o, local, 1, 0)
  const pad: PourPad = {
    layer,
    kind,
    shape,
    x: o[0],
    y: o[1],
    ux: o[2] - o[0],
    uy: o[3] - o[1],
    hx: s.w / 2 + Math.abs(s.dx),
    hy: s.h / 2,
    spoke,
    thermals,
  }
  if (net !== undefined) pad.net = net
  ctx.pads.push(pad)
}

// tRestrict and bRestrict keep polygons off the top and bottom copper.
function restrictArea(ctx: BoardCtx, eagle: number, shape: Shape) {
  const n = ctx.flip ? (FLIP[eagle] ?? eagle) : eagle
  const copper = n === 41 ? 1 : n === 42 ? 16 : 0
  if (!copper || !ctx.layers.copper.includes(copper)) return
  const layer = ctx.layers.index(copper)
  const list = ctx.restrict.get(layer) ?? []
  list.push(shape)
  ctx.restrict.set(layer, list)
}

function layerOf(ctx: BoardCtx, eagle: number) {
  return ctx.layers.index(ctx.flip ? (FLIP[eagle] ?? eagle) : eagle)
}

function emit(ctx: BoardCtx, layer: number, kind: ItemKind, shape: Shape, extra?: Partial<Item>) {
  if (layer < 0) return
  const item: Item = { layer, kind, shape }
  if (ctx.part !== undefined) item.part = ctx.part
  if (extra) Object.assign(item, extra)
  ctx.items.push(item)
}

// Board outlines and rule areas are drawn as outlines, as KiCad draws Edge.Cuts and keepout areas.
const outlineOnly = (eagle: number) => EDGE.has(eagle) || RULE_AREAS.has(eagle)

function boardWire(ctx: BoardCtx, node: XNode, m: Matrix, net?: number) {
  const eagle = num(node, 'layer')
  const layer = layerOf(ctx, eagle)
  const pts: number[] = []
  push(pts, m, num(node, 'x1'), num(node, 'y1'))
  arcTo(pts, m, num(node, 'x1'), num(node, 'y1'), num(node, 'x2'), num(node, 'y2'), num(node, 'curve'))
  const w = Math.max(0, num(node, 'width'))
  const copper = isCopper(eagle) && ctx.layers.layers[layer]?.kind === 'copper'
  const kind: ItemKind = copper && net !== undefined ? 'track' : 'graphic'
  const shape: Shape = { t: 'line', pts: new Float64Array(pts), w }
  emit(ctx, layer, kind, shape, net !== undefined ? { net } : undefined)
  restrictArea(ctx, eagle, shape)
}

function boardPolygon(ctx: BoardCtx, node: XNode, m: Matrix, net?: number) {
  const eagle = num(node, 'layer')
  const layer = layerOf(ctx, eagle)
  const ring = polygonRing(node, m)
  if (!ring) return
  const w = Math.max(0, num(node, 'width'))
  restrictArea(ctx, eagle, { t: 'poly', rings: [ring] })
  if (net !== undefined || (isCopper(eagle) && ctx.part === undefined)) {
    // Eagle saves a copper pour's outline but not the copper it pours, so it is drawn as KiCad draws an unfilled zone.
    emit(ctx, layer, 'zone', { t: 'line', pts: closed(ring), w: 0 }, net !== undefined ? { net } : {})
    return
  }
  if (outlineOnly(eagle)) {
    emit(ctx, layer, 'graphic', { t: 'line', pts: closed(ring), w })
    return
  }
  emit(ctx, layer, 'graphic', { t: 'poly', rings: [ring] })
  if (w > 0) emit(ctx, layer, 'graphic', { t: 'line', pts: closed(ring), w })
}

function boardRect(ctx: BoardCtx, node: XNode, m: Matrix) {
  const eagle = num(node, 'layer')
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => num(node, k))
  const local = multiply(m, placement((x1 + x2) / 2, (y1 + y2) / 2, parseRot(node.attrs.rot)))
  const ring = roundRect(local, Math.abs(x2 - x1), Math.abs(y2 - y1), 0)
  const layer = layerOf(ctx, eagle)
  restrictArea(ctx, eagle, { t: 'poly', rings: [ring] })
  if (outlineOnly(eagle)) emit(ctx, layer, 'graphic', { t: 'line', pts: closed(ring), w: 0 })
  else emit(ctx, layer, 'graphic', { t: 'poly', rings: [ring] })
}

function boardCircle(ctx: BoardCtx, node: XNode, m: Matrix) {
  const eagle = num(node, 'layer')
  const pts: number[] = []
  push(pts, m, num(node, 'x'), num(node, 'y'))
  let w = Math.max(0, num(node, 'width'))
  restrictArea(ctx, eagle, { t: 'circle', x: pts[0], y: pts[1], r: num(node, 'radius'), w })
  if (w === 0 && outlineOnly(eagle)) w = 0.05
  emit(ctx, layerOf(ctx, eagle), 'graphic', { t: 'circle', x: pts[0], y: pts[1], r: num(node, 'radius'), w })
}

function boardText(ctx: BoardCtx, eagle: number, value: string, node: XNode, m: Matrix) {
  const text = textLines(value, num(node, 'x'), num(node, 'y'), parseRot(node.attrs.rot), m, {
    size: num(node, 'size', 1.778),
    ratio: num(node, 'ratio', 8),
    align: node.attrs.align,
  })
  if (!text) return
  const layer = layerOf(ctx, eagle)
  for (const pts of text.lines) emit(ctx, layer, 'text', { t: 'line', pts, w: text.w })
}

// The mask opening grows a pad's outline by Eagle's stop frame; the paste opening shrinks it by the cream frame.
function grown(shape: PadShape, by: number): PadShape {
  return {
    ...shape,
    w: Math.max(0.01, shape.w + 2 * by),
    h: Math.max(0.01, shape.h + 2 * by),
    r: Math.max(0, shape.r + by),
  }
}

interface PadShape {
  kind: 'rect' | 'octagon' | 'circle'
  w: number
  h: number
  r: number
  dx: number
}

function padShape(m: Matrix, s: PadShape): Shape {
  if (s.kind === 'circle') {
    const pts: number[] = []
    push(pts, m, 0, 0)
    return { t: 'circle', x: pts[0], y: pts[1], r: s.w / 2, w: 0 }
  }
  if (s.kind === 'octagon') return { t: 'poly', rings: [octagon(m, s.w, s.h)] }
  return { t: 'poly', rings: [roundRect(m, s.w, s.h, s.r, s.dx)] }
}

function thtShape(shape: string, d: number, rules: Rules, override: number): PadShape {
  if (override === 0) shape = 'square'
  else if (override === 1) shape = 'round'
  else if (override === 2) shape = 'octagon'
  if (shape === 'square') return { kind: 'rect', w: d, h: d, r: 0, dx: 0 }
  if (shape === 'octagon') return { kind: 'octagon', w: d, h: d, r: 0, dx: 0 }
  if (shape === 'long') return { kind: 'rect', w: d * (1 + rules.elongationLong), h: d, r: d / 2, dx: 0 }
  if (shape === 'offset') {
    const e = rules.elongationOffset
    return { kind: 'rect', w: d * (1 + e), h: d, r: d / 2, dx: (d * e) / 2 }
  }
  return { kind: 'circle', w: d, h: d, r: d / 2, dx: 0 }
}

function boardPad(ctx: BoardCtx, node: XNode, m: Matrix) {
  const { rules, layers } = ctx
  const drill = num(node, 'drill')
  const diameter = num(node, 'diameter')
  const name = node.attrs.name ?? ''
  const net = ctx.padNets?.get(name)
  const local = multiply(m, placement(num(node, 'x'), num(node, 'y'), parseRot(node.attrs.rot)))
  const shape = node.attrs.shape ?? 'round'
  const top = thtShape(shape, Math.max(diameter, annulus(drill, rules.padTop)), rules, rules.shapeTop)
  const bottom = thtShape(shape, Math.max(diameter, annulus(drill, rules.padBottom)), rules, rules.shapeBottom)
  const innerD = rules.innerDiameter
    ? Math.max(diameter, annulus(drill, rules.padInner))
    : annulus(drill, rules.padInner)
  const tag = net !== undefined ? { pad: name, net } : { pad: name }
  // A mirrored element's pads are seen from below, so its top shape is on the bottom.
  const [front, back] = ctx.flip ? [bottom, top] : [top, bottom]
  for (const n of layers.copper) {
    const s =
      n === 1 ? front : n === 16 ? back : { kind: 'circle' as const, w: innerD, h: innerD, r: innerD / 2, dx: 0 }
    const copper = padShape(local, s)
    emit(ctx, layers.index(n), 'pad', copper, tag)
    pourPad(ctx, layers.index(n), 'pad', copper, local, s, drill / 2, node.attrs.thermals !== 'no', net)
  }
  if (node.attrs.stop !== 'no') {
    const stop = clampRule(Math.min(top.w, top.h), rules.stop)
    emit(ctx, layers.index(29), 'pad', padShape(local, grown(front, stop)), tag)
    emit(ctx, layers.index(30), 'pad', padShape(local, grown(back, stop)), tag)
  }
  const at: number[] = []
  push(at, local, 0, 0)
  const hole: Hole = {
    x: at[0],
    y: at[1],
    r: drill / 2,
    plated: true,
    reach: Math.min(top.h, bottom.h, innerD) / 2,
    pad: name,
  }
  if (ctx.part !== undefined) hole.part = ctx.part
  if (net !== undefined) hole.net = net
  ctx.holes.push(hole)
}

function boardSmd(ctx: BoardCtx, node: XNode, m: Matrix) {
  const { rules } = ctx
  const eagle = ctx.flip ? (FLIP[num(node, 'layer', 1)] ?? 1) : num(node, 'layer', 1)
  const layer = ctx.layers.index(eagle)
  const dx = num(node, 'dx')
  const dy = num(node, 'dy')
  const name = node.attrs.name ?? ''
  const net = ctx.padNets?.get(name)
  const local = multiply(m, placement(num(node, 'x'), num(node, 'y'), parseRot(node.attrs.rot)))
  const shape: PadShape = {
    kind: 'rect',
    w: dx,
    h: dy,
    r: (num(node, 'roundness') / 100) * (Math.min(dx, dy) / 2),
    dx: 0,
  }
  const tag = net !== undefined ? { pad: name, net } : { pad: name }
  const copper = padShape(local, shape)
  emit(ctx, layer, 'pad', copper, tag)
  const thermals = node.attrs.thermals !== 'no'
  pourPad(ctx, layer, 'pad', copper, local, shape, Math.min(dx, dy) / 2, thermals, net)
  const bottom = eagle === 16
  if (node.attrs.stop !== 'no')
    emit(
      ctx,
      ctx.layers.index(bottom ? 30 : 29),
      'pad',
      padShape(local, grown(shape, clampRule(Math.min(dx, dy), rules.stop))),
      tag,
    )
  if (node.attrs.cream !== 'no')
    emit(
      ctx,
      ctx.layers.index(bottom ? 32 : 31),
      'pad',
      padShape(local, grown(shape, -clampRule(Math.min(dx, dy), rules.cream))),
      tag,
    )
}

function boardHole(ctx: BoardCtx, node: XNode, m: Matrix) {
  const at: number[] = []
  push(at, m, num(node, 'x'), num(node, 'y'))
  const r = num(node, 'drill') / 2
  const hole: Hole = { x: at[0], y: at[1], r, plated: false }
  if (ctx.part !== undefined) hole.part = ctx.part
  ctx.holes.push(hole)
  const stop = clampRule(r * 2, ctx.rules.stop)
  for (const n of [29, 30])
    emit(ctx, ctx.layers.index(n), 'pad', { t: 'circle', x: at[0], y: at[1], r: r + stop, w: 0 })
}

function boardVia(ctx: BoardCtx, node: XNode, net: number) {
  const { rules, layers } = ctx
  const drill = num(node, 'drill')
  const diameter = num(node, 'diameter')
  const [from, to] = (node.attrs.extent ?? '1-16').split('-').map(Number)
  const lo = Math.min(from || 1, to || 16)
  const hi = Math.max(from || 1, to || 16)
  const at: number[] = []
  push(at, IDENTITY, num(node, 'x'), num(node, 'y'))
  const outer = Math.max(diameter, annulus(drill, rules.viaOuter))
  const inner = rules.innerDiameter
    ? Math.max(diameter, annulus(drill, rules.viaInner))
    : annulus(drill, rules.viaInner)
  const local: Matrix = [1, 0, 0, 1, num(node, 'x'), num(node, 'y')]
  const shape = node.attrs.shape ?? 'round'
  let reach = Infinity
  for (const n of layers.copper) {
    if (n < lo || n > hi) continue
    const outerLayer = n === 1 || n === 16
    const d = outerLayer ? outer : inner
    reach = Math.min(reach, d / 2)
    const s: PadShape =
      outerLayer && shape === 'square'
        ? { kind: 'rect', w: d, h: d, r: 0, dx: 0 }
        : outerLayer && shape === 'octagon'
          ? { kind: 'octagon', w: d, h: d, r: 0, dx: 0 }
          : { kind: 'circle', w: d, h: d, r: d / 2, dx: 0 }
    const copper = padShape(local, s)
    emit(ctx, layers.index(n), 'via', copper, { net })
    pourPad(ctx, layers.index(n), 'via', copper, local, s, drill / 2, true, net)
  }
  if (drill > rules.viaStopLimit || node.attrs.alwaysstop === 'yes') {
    const stop = clampRule(outer, rules.stop)
    if (lo === 1)
      emit(ctx, layers.index(29), 'via', { t: 'circle', x: at[0], y: at[1], r: outer / 2 + stop, w: 0 }, { net })
    if (hi === 16)
      emit(ctx, layers.index(30), 'via', { t: 'circle', x: at[0], y: at[1], r: outer / 2 + stop, w: 0 }, { net })
  }
  ctx.holes.push({
    x: at[0],
    y: at[1],
    r: drill / 2,
    plated: true,
    via: true,
    reach: Number.isFinite(reach) ? reach : drill / 2,
    net,
  })
}

function boardPrimitives(ctx: BoardCtx, nodes: XNode[], m: Matrix, skip?: Set<string>) {
  for (const node of nodes) {
    switch (node.name) {
      case 'wire':
        boardWire(ctx, node, m)
        break
      case 'polygon':
        boardPolygon(ctx, node, m)
        break
      case 'rectangle':
        boardRect(ctx, node, m)
        break
      case 'circle':
        boardCircle(ctx, node, m)
        break
      case 'text': {
        const raw = node.text.trim()
        if (raw.startsWith('>') && skip?.has(raw.slice(1).toUpperCase())) break
        const value = ctx.resolve(raw)
        if (value) boardText(ctx, num(node, 'layer'), value, node, m)
        break
      }
      case 'pad':
        boardPad(ctx, node, m)
        break
      case 'smd':
        boardSmd(ctx, node, m)
        break
      case 'hole':
        boardHole(ctx, node, m)
        break
    }
  }
}

function usedInnerLayers(board: XNode | undefined, params: Map<string, string>) {
  const used = new Set<number>()
  for (const n of (params.get('layerSetup')?.match(/\d+/g) ?? []).map(Number)) if (n >= 2 && n <= 15) used.add(n)
  const visit = (node: XNode) => {
    const layer = Number(node.attrs.layer)
    if (layer >= 2 && layer <= 15) used.add(layer)
    for (const c of node.children) visit(c)
  }
  if (board) for (const c of board.children) if (c.name === 'plain' || c.name === 'signals') visit(c)
  return [...used].sort((a, b) => a - b)
}

function attributeText(node: XNode, values: Record<string, string>) {
  const key = upper(node)
  const value = values[key] ?? node.attrs.value ?? ''
  return node.attrs.display === 'name' ? key : node.attrs.display === 'both' ? `${key}=${value}` : value
}

function finishBoard(board: Omit<Board, 'bounds'>): Board {
  const bounds = emptyBounds()
  const edge = board.layers.findIndex((l) => l.name === 'Edge.Cuts')
  for (const item of board.items) if (edge < 0 || item.layer === edge) shapeBounds(item.shape, bounds)
  if (!hasArea(bounds)) {
    for (const item of board.items) shapeBounds(item.shape, bounds)
    for (const h of board.holes) grow(bounds, h.x, h.y, h.r)
  }
  const boxes = board.parts.map(() => emptyBounds())
  for (const item of board.items) if (item.part !== undefined) shapeBounds(item.shape, boxes[item.part])
  const parts: Part[] = board.parts.map((p, i) => (hasArea(boxes[i]) ? { ...p, bbox: boxes[i] } : p))
  return { ...board, parts, bounds }
}

// Everything a polygon pour keeps clear of or joins, and the clearances Eagle's design rules ask for.
function pourInput(
  ctx: BoardCtx,
  xboard: XNode | undefined,
  params: Map<string, string>,
  signals: XNode[],
  pours: Pour[],
) {
  const classes = new Map<number, Map<number, number>>()
  for (const c of children(child(xboard, 'classes'), 'class')) {
    const table = new Map<number, number>()
    for (const clearance of children(c, 'clearance')) table.set(num(clearance, 'class'), num(clearance, 'value'))
    classes.set(num(c, 'number'), table)
  }
  const netClasses = signals.map((signal) => num(signal, 'class'))
  const edge = ctx.layers.layers.findIndex((l) => l.kind === 'edge')
  return {
    pours,
    copper: ctx.items.filter(
      (item) =>
        ctx.layers.layers[item.layer].kind === 'copper' &&
        item.kind !== 'pad' &&
        item.kind !== 'via' &&
        item.kind !== 'zone',
    ),
    pads: ctx.pads,
    edges: edge < 0 ? [] : ctx.items.filter((item) => item.layer === edge).map((item) => item.shape),
    holes: ctx.holes.filter((h) => !h.plated),
    restrict: ctx.restrict,
    rules: {
      wireWire: length(params, 'mdWireWire', 8 * MIL),
      wirePad: length(params, 'mdWirePad', 8 * MIL),
      wireVia: length(params, 'mdWireVia', 8 * MIL),
      copperDimension: length(params, 'mdCopperDimension', 40 * MIL),
      thermalIsolate: length(params, 'slThermalIsolate', 10 * MIL),
      thermalsForVias: ratio(params, 'slThermalsForVias', 0) !== 0,
      // Eagle keeps the clearance between two net classes in the higher-numbered class.
      classClearance: (a: number, b: number) => classes.get(Math.max(a, b))?.get(Math.min(a, b)) ?? 0,
      netClass: (net: number | undefined) => (net === undefined ? 0 : (netClasses[net] ?? 0)),
    },
  }
}

function readBoard(root: XNode, title: string): { board: Board; parts: EaglePart[] } {
  const drawing = path(root, 'eagle', 'drawing')
  const xboard = child(drawing, 'board')
  const params = designParams(xboard)
  const setup = (params.get('layerSetup')?.match(/\d+/g) ?? []).map(Number)
  const layers = new BoardLayers(
    layerNames(drawing),
    usedInnerLayers(xboard, params),
    setup.length === 0 || setup.includes(16),
  )
  const ctx: BoardCtx = {
    layers,
    items: [],
    holes: [],
    rules: designRules(params),
    flip: false,
    resolve: (t) => t,
    pads: [],
    restrict: new Map(),
  }
  const lookup = indexLibraries(child(xboard, 'libraries'))
  const notes: string[] = []
  const parts: Part[] = []
  const table: EaglePart[] = []

  const signals = children(child(xboard, 'signals'), 'signal')
  const nets = signals.map((s) => s.attrs.name ?? '')
  const padNets = new Map<string, Map<string, number>>()
  signals.forEach((signal, net) => {
    for (const ref of children(signal, 'contactref')) {
      const element = ref.attrs.element ?? ''
      let pads = padNets.get(element)
      if (!pads) padNets.set(element, (pads = new Map()))
      pads.set(ref.attrs.pad ?? '', net)
    }
  })

  boardPrimitives(ctx, child(xboard, 'plain')?.children ?? [], IDENTITY)

  let missing = 0
  for (const el of children(child(xboard, 'elements'), 'element')) {
    const name = el.attrs.name ?? ''
    const rot = parseRot(el.attrs.rot)
    const pkg = named(child(lookup(el.attrs.library, el.attrs.library_urn), 'packages'), 'package', el.attrs.package)
    const at: number[] = []
    push(at, IDENTITY, num(el, 'x'), num(el, 'y'))
    const index = parts.length
    parts.push({
      ref: name,
      value: el.attrs.value || undefined,
      footprint: el.attrs.library ? `${el.attrs.library}:${el.attrs.package ?? ''}` : el.attrs.package,
      side: rot.mirror ? 'bottom' : 'top',
      x: at[0],
      y: at[1],
      rotation: rot.angle,
    })
    table.push({
      name,
      value: el.attrs.value ?? '',
      device: '',
      package: el.attrs.package ?? '',
      library: el.attrs.library ?? '',
    })
    const attributes = children(el, 'attribute')
    const values: Record<string, string> = { NAME: name, VALUE: el.attrs.value ?? '' }
    for (const a of attributes) if (a.attrs.value !== undefined) values[upper(a)] = a.attrs.value
    const placed = new Set(attributes.filter((a) => a.attrs.x !== undefined).map(upper))
    const skip = el.attrs.smashed === 'yes' ? new Set(['NAME', 'VALUE', ...placed]) : placed
    ctx.part = index
    ctx.padNets = padNets.get(name)
    ctx.resolve = (t) => (t.startsWith('>') ? (values[t.slice(1).toUpperCase()] ?? '') : t)
    if (pkg) {
      ctx.flip = rot.mirror
      boardPrimitives(ctx, pkg.children, placement(num(el, 'x'), num(el, 'y'), rot), skip)
      ctx.flip = false
    } else missing++
    for (const a of attributes) {
      if (a.attrs.x === undefined || a.attrs.display === 'off') continue
      boardText(ctx, num(a, 'layer'), attributeText(a, values), a, IDENTITY)
    }
    ctx.part = undefined
    ctx.padNets = undefined
    ctx.resolve = (t) => t
  }

  const polygons: { node: XNode; net: number; pour: Pour }[] = []
  signals.forEach((signal, net) => {
    for (const node of signal.children) {
      if (node.name === 'wire') {
        if (num(node, 'layer') === UNROUTED) boardWire(ctx, node, IDENTITY)
        else boardWire(ctx, node, IDENTITY, net)
      } else if (node.name === 'via') boardVia(ctx, node, net)
      else if (node.name === 'polygon') {
        const layer = ctx.layers.index(num(node, 'layer'))
        const ring = polygonRing(node, IDENTITY)
        if (!ring || layer < 0 || ctx.layers.layers[layer].kind !== 'copper') {
          boardPolygon(ctx, node, IDENTITY, net)
          continue
        }
        const pour = node.attrs.pour === 'hatch' ? 'hatch' : node.attrs.pour === 'cutout' ? 'cutout' : 'solid'
        polygons.push({
          node,
          net,
          pour: {
            layer,
            net,
            netClass: num(signal, 'class'),
            ring,
            width: Math.max(0, num(node, 'width')),
            isolate: Math.max(0, num(node, 'isolate')),
            rank: num(node, 'rank', 1),
            kind: pour,
            spacing: num(node, 'spacing', 50 * MIL),
            thermals: node.attrs.thermals !== 'no',
            orphans: node.attrs.orphans === 'yes',
          },
        })
      }
    }
  })

  const fills = polygons.length
    ? pourPolygons(
        pourInput(
          ctx,
          xboard,
          params,
          signals,
          polygons.map((p) => p.pour),
        ),
      )
    : []
  let failed = 0
  polygons.forEach(({ node, net, pour }, i) => {
    const fill = fills[i]
    if (fill?.length) for (const shape of fill) emit(ctx, pour.layer, 'zone', shape, { net })
    else {
      // A polygon that couldn't be poured, or poured nothing, or only cuts others, keeps its outline.
      if (!fill && pour.kind !== 'cutout') failed++
      boardPolygon(ctx, node, IDENTITY, net)
    }
  })

  if (missing)
    notes.push(`${plural(missing, 'part uses a package', 'parts use packages')} missing from the embedded libraries.`)
  if (polygons.length)
    notes.push(
      `Eagle doesn't save the copper its polygons pour, so ${polygons.length === 1 ? 'it is' : 'they are'} poured again here as Eagle would; the copper may differ slightly from Eagle's.`,
    )
  if (failed)
    notes.push(
      `${plural(failed, 'polygon', 'polygons')} couldn't be poured, so ${failed === 1 ? 'it is' : 'they are'} drawn as outlines, as KiCad draws an unfilled zone.`,
    )
  if (!layers.layers.some((l) => l.kind === 'edge')) notes.push('No board outline was found.')
  const board = finishBoard({ title, layers: layers.layers, items: ctx.items, holes: ctx.holes, parts, nets, notes })
  return { board, parts: table }
}

// ---------------------------------------------------------------------------------------------------------------
// Schematics.

const SCHEMATIC_LAYER_COLORS: Record<number, string> = {
  91: SCHEMATIC_COLORS.wire,
  92: SCHEMATIC_COLORS.bus,
  93: SCHEMATIC_COLORS.pin,
  94: SCHEMATIC_COLORS.body,
  95: SCHEMATIC_COLORS.reference,
  96: SCHEMATIC_COLORS.value,
  97: SCHEMATIC_COLORS.fields,
  98: SCHEMATIC_COLORS.fields,
}

interface SheetCtx {
  shapes: SchShape[]
  symbols: SchSymbol[]
  pins: SchPin[]
  links: SheetLink[]
  part?: number
  net?: number
  pinPads?: Map<string, string>
  pinNets?: Map<string, number>
  resolve: (text: string) => string | null
}

function newSheetCtx(resolve: SheetCtx['resolve']): SheetCtx {
  return { shapes: [], symbols: [], pins: [], links: [], resolve }
}

function add(ctx: SheetCtx, shape: Shape, color: string, role: SchShape['role'], fill?: boolean, net?: number) {
  const out: SchShape = fill ? { shape, color, fill: color, role } : { shape, color, role }
  if (ctx.part !== undefined) out.part = ctx.part
  if (net !== undefined) out.net = net
  ctx.shapes.push(out)
}

function layerColor(layer: number, fallback: string = SCHEMATIC_COLORS.note) {
  return SCHEMATIC_LAYER_COLORS[layer] ?? fallback
}

function roleOf(ctx: SheetCtx, layer: number): SchShape['role'] {
  if (ctx.part !== undefined) return layer === 93 ? 'pin' : layer === 94 ? 'symbol' : 'text'
  return layer === 91 ? 'wire' : layer === 92 ? 'bus' : 'note'
}

function sheetText(ctx: SheetCtx, value: string, node: XNode, m: Matrix, color: string, role: SchShape['role']) {
  const text = textLines(value, num(node, 'x'), num(node, 'y'), parseRot(node.attrs.rot), m, {
    size: num(node, 'size', 1.778),
    ratio: num(node, 'ratio', 8),
    align: node.attrs.align,
    readable: true,
  })
  if (!text) return null
  for (const pts of text.lines) add(ctx, { t: 'line', pts, w: text.w }, color, role)
  return text
}

function frame(ctx: SheetCtx, node: XNode, m: Matrix) {
  const color = SCHEMATIC_COLORS.frame
  const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => num(node, k))
  const columns = Math.min(MAX_FRAME_COLUMNS, Math.max(1, Math.floor(Math.abs(num(node, 'columns', 1)))))
  const rows = Math.min(MAX_FRAME_ROWS, Math.max(1, Math.floor(Math.abs(num(node, 'rows', 1)))))
  const corners: number[] = []
  push(corners, m, Math.min(x1, x2), Math.min(y1, y2))
  push(corners, m, Math.max(x1, x2), Math.max(y1, y2))
  // Worked out in the model's axes, y down.
  const lx = Math.min(corners[0], corners[2])
  const hx = Math.max(corners[0], corners[2])
  const ty = Math.min(corners[1], corners[3])
  const by = Math.max(corners[1], corners[3])
  const on = (side: string) => node.attrs[`border-${side}`] !== 'no'
  const inset = Math.min(4, (hx - lx) / 4, (by - ty) / 4)
  const left = on('left') ? lx + inset : lx
  const right = on('right') ? hx - inset : hx
  const top = on('top') ? ty + inset : ty
  const bottom = on('bottom') ? by - inset : by
  const w = 0.254
  const line = (...pts: number[]) => add(ctx, { t: 'line', pts: new Float64Array(pts), w }, color, 'frame')
  line(lx, ty, hx, ty, hx, by, lx, by, lx, ty)
  if (on('left')) line(left, top, left, bottom)
  if (on('right')) line(right, top, right, bottom)
  if (on('top')) line(left, top, right, top)
  if (on('bottom')) line(left, bottom, right, bottom)
  for (let i = 1; i < columns; i++) {
    const x = lx + ((hx - lx) * i) / columns
    if (on('top')) line(x, ty, x, top)
    if (on('bottom')) line(x, bottom, x, by)
  }
  for (let i = 1; i < rows; i++) {
    const y = ty + ((by - ty) * i) / rows
    if (on('left')) line(lx, y, left, y)
    if (on('right')) line(right, y, hx, y)
  }
  const size = inset * 0.5
  const label = (value: string, x: number, y: number) => {
    for (const pts of strokeText(value, x, y, { size, thickness: size / 8, h: 'center', v: 'center' }))
      add(ctx, { t: 'line', pts, w: size / 8 }, color, 'frame')
  }
  const leftToRight = num(node, 'columns', 1) >= 0
  const topToBottom = num(node, 'rows', 1) >= 0
  for (let i = 0; i < columns; i++) {
    const x = lx + ((hx - lx) * (i + 0.5)) / columns
    const value = String(leftToRight ? i + 1 : columns - i)
    if (on('top')) label(value, x, (ty + top) / 2)
    if (on('bottom')) label(value, x, (bottom + by) / 2)
  }
  for (let i = 0; i < rows; i++) {
    const y = ty + ((by - ty) * (i + 0.5)) / rows
    const value = String.fromCharCode(65 + (topToBottom ? i : rows - 1 - i))
    if (on('left')) label(value, (lx + left) / 2, y)
    if (on('right')) label(value, (right + hx) / 2, y)
  }
}

function pin(ctx: SheetCtx, node: XNode, m: Matrix) {
  const length = PIN_LENGTH[node.attrs.length ?? 'long'] ?? 7.62
  const rot = parseRot(node.attrs.rot)
  const local = multiply(m, placement(num(node, 'x'), num(node, 'y'), { ...rot, mirror: false }))
  const fn = node.attrs.function ?? 'none'
  const dot = fn === 'dot' || fn === 'dotclk'
  const clk = fn === 'clk' || fn === 'dotclk'
  const w = 0.1524
  const color = SCHEMATIC_COLORS.pin
  if (length > 0) {
    const pts: number[] = []
    push(pts, local, 0, 0)
    push(pts, local, dot ? length - 0.762 : length, 0)
    add(ctx, { t: 'line', pts: new Float64Array(pts), w }, color, 'pin')
  }
  if (dot) {
    const c: number[] = []
    push(c, local, length - 0.381, 0)
    add(ctx, { t: 'circle', x: c[0], y: c[1], r: 0.381, w }, color, 'pin')
  }
  if (clk) {
    const pts: number[] = []
    push(pts, local, length, 0.6)
    push(pts, local, length + 1.2, 0)
    push(pts, local, length, -0.6)
    add(ctx, { t: 'line', pts: new Float64Array(pts), w }, color, 'pin')
  }
  const name = node.attrs.name ?? ''
  const visible = node.attrs.visible ?? 'both'
  const pad = ctx.pinPads?.get(name)
  const shown = name.replace(/@.*$/, '')
  const style = (size: number, align: string): TextStyle => ({ size, ratio: 8, align, readable: true })
  if (visible === 'both' || visible === 'pin') {
    const text = textLines(shown, length + (clk ? 1.8 : 0.762), 0, NO_ROT, local, style(1.778, 'center-left'))
    for (const pts of text?.lines ?? []) add(ctx, { t: 'line', pts, w: text!.w }, SCHEMATIC_COLORS.pinName, 'pin')
  }
  if (pad && (visible === 'both' || visible === 'pad') && length > 0) {
    const text = textLines(pad, 1.524, 0.4, NO_ROT, local, style(1.27, 'bottom-left'))
    for (const pts of text?.lines ?? []) add(ctx, { t: 'line', pts, w: text!.w }, SCHEMATIC_COLORS.pinNumber, 'pin')
  }
  if (ctx.part !== undefined) {
    const at: number[] = []
    push(at, local, 0, 0)
    const entry: SchPin = { part: ctx.part, number: pad ?? shown, name: shown, x: at[0], y: at[1] }
    const net = ctx.pinNets?.get(name)
    if (net !== undefined) entry.net = net
    ctx.pins.push(entry)
  }
}

function sheetPrimitives(ctx: SheetCtx, nodes: XNode[], m: Matrix, skip?: Set<string>) {
  for (const node of nodes) {
    const layer = num(node, 'layer')
    const color = layerColor(layer, ctx.part !== undefined ? SCHEMATIC_COLORS.body : SCHEMATIC_COLORS.note)
    const role = roleOf(ctx, layer)
    switch (node.name) {
      case 'wire': {
        const pts: number[] = []
        push(pts, m, num(node, 'x1'), num(node, 'y1'))
        arcTo(pts, m, num(node, 'x1'), num(node, 'y1'), num(node, 'x2'), num(node, 'y2'), num(node, 'curve'))
        add(ctx, { t: 'line', pts: new Float64Array(pts), w: Math.max(0, num(node, 'width')) }, color, role)
        break
      }
      case 'polygon': {
        const ring = polygonRing(node, m)
        if (!ring) break
        add(ctx, { t: 'poly', rings: [ring] }, color, role, true)
        const w = num(node, 'width')
        if (w > 0) add(ctx, { t: 'line', pts: closed(ring), w }, color, role)
        break
      }
      case 'rectangle': {
        const [x1, y1, x2, y2] = ['x1', 'y1', 'x2', 'y2'].map((k) => num(node, k))
        const local = multiply(m, placement((x1 + x2) / 2, (y1 + y2) / 2, parseRot(node.attrs.rot)))
        add(ctx, { t: 'poly', rings: [roundRect(local, Math.abs(x2 - x1), Math.abs(y2 - y1), 0)] }, color, role, true)
        break
      }
      case 'circle': {
        const at: number[] = []
        push(at, m, num(node, 'x'), num(node, 'y'))
        const w = Math.max(0, num(node, 'width'))
        add(ctx, { t: 'circle', x: at[0], y: at[1], r: num(node, 'radius'), w }, color, role, w === 0)
        break
      }
      case 'text': {
        const raw = node.text.trim()
        if (raw.startsWith('>') && skip?.has(raw.slice(1).toUpperCase())) break
        const value = ctx.resolve(raw)
        if (value) sheetText(ctx, value, node, m, color, ctx.part !== undefined ? 'text' : 'note')
        break
      }
      case 'frame':
        frame(ctx, node, m)
        break
      case 'pin':
        pin(ctx, node, m)
        break
    }
  }
}

function deviceName(part: XNode, deviceset = part.attrs.deviceset ?? '') {
  const name = deviceset.includes('*') ? deviceset.replace('*', part.attrs.technology ?? '') : deviceset
  const device = part.attrs.device ?? ''
  return name.includes('?') ? name.replace('?', device) : name + device
}

function deviceValue(part: XNode, deviceset: XNode | undefined) {
  return part.attrs.value ?? deviceName(part, deviceset?.attrs.name)
}

// Net labels: Eagle's cross-reference labels sit in a flag, like KiCad's global labels.
function netLabel(ctx: SheetCtx, node: XNode, name: string, bus: boolean, net: number | undefined) {
  const xref = node.attrs.xref === 'yes'
  const color = bus ? SCHEMATIC_COLORS.bus : xref ? SCHEMATIC_COLORS.labelGlobal : SCHEMATIC_COLORS.labelLocal
  const size = num(node, 'size', 1.778)
  const text = textLines(name, num(node, 'x'), num(node, 'y'), parseRot(node.attrs.rot), IDENTITY, {
    size,
    ratio: num(node, 'ratio', 8),
    align: xref ? 'center-left' : node.attrs.align,
    readable: true,
  })
  if (!text) return
  for (const pts of text.lines) add(ctx, { t: 'line', pts, w: text.w }, color, 'label', false, net)
  if (!xref) return
  const b = emptyBounds()
  for (const pts of text.lines) shapeBounds({ t: 'line', pts, w: 0 }, b)
  const pad = size * 0.35
  const pts = [
    b.minX - pad,
    b.minY - pad,
    b.maxX + pad,
    b.minY - pad,
    b.maxX + pad,
    b.maxY + pad,
    b.minX - pad,
    b.maxY + pad,
  ]
  add(ctx, { t: 'line', pts: new Float64Array([...pts, pts[0], pts[1]]), w: 0.1524 }, color, 'label', false, net)
}

interface SchematicScope {
  parts: Map<string, XNode>
  // Turns a part's name into the name it has in the design: module instances prefix or renumber their parts.
  rename: (name: string) => string
}

interface PendingModule {
  inst: XNode
  module: XNode
  parent: number
  link: SheetLink
  scope: SchematicScope
  depth: number
}

interface SchematicRead {
  sheets: Sheet[]
  nets: string[]
  netIndex: Map<string, number>
  lookup: ReturnType<typeof indexLibraries>
  modules: Map<string, XNode>
  missing: number
  instances: number
  pending: PendingModule[]
}

function netId(read: SchematicRead, name: string) {
  let id = read.netIndex.get(name)
  if (id === undefined) {
    id = read.nets.length
    read.nets.push(name)
    read.netIndex.set(name, id)
  }
  return id
}

function moduleBox(ctx: SheetCtx, inst: XNode, module: XNode) {
  const dx = num(module, 'dx', 20)
  const dy = num(module, 'dy', 20)
  const x = num(inst, 'x')
  const y = num(inst, 'y')
  const m = placement(x, y, parseRot(inst.attrs.rot))
  const ring = roundRect(m, dx, dy, 0)
  const color = SCHEMATIC_COLORS.sheet
  add(ctx, { t: 'line', pts: closed(ring), w: 0.254 }, color, 'sheet')
  const label = (text: string, ly: number, c: string, align: string) => {
    const t = textLines(text, -dx / 2, ly, NO_ROT, m, { size: 1.778, ratio: 8, align, readable: true })
    for (const pts of t?.lines ?? []) add(ctx, { t: 'line', pts, w: t!.w }, c, 'sheet')
  }
  label(inst.attrs.name ?? '', dy / 2 + 0.8, SCHEMATIC_COLORS.sheetName, 'bottom-left')
  label(module.attrs.name ?? '', -dy / 2 - 0.8, SCHEMATIC_COLORS.sheetFile, 'top-left')
  for (const port of children(child(module, 'ports'), 'port')) {
    const coord = num(port, 'coord')
    const side = port.attrs.side ?? 'left'
    const [px, py, align] =
      side === 'left'
        ? [-dx / 2, coord, 'center-left']
        : side === 'right'
          ? [dx / 2, coord, 'center-right']
          : side === 'top'
            ? [coord, dy / 2, 'top-center']
            : [coord, -dy / 2, 'bottom-center']
    const inset = side === 'left' ? 0.8 : side === 'right' ? -0.8 : 0
    const lift = side === 'top' ? -0.8 : side === 'bottom' ? 0.8 : 0
    const t = textLines(port.attrs.name ?? '', px + inset, py + lift, NO_ROT, m, {
      size: 1.27,
      ratio: 8,
      align,
      readable: true,
    })
    for (const pts of t?.lines ?? []) add(ctx, { t: 'line', pts, w: t!.w }, SCHEMATIC_COLORS.labelHier, 'sheet')
    // Each port is a short pin out of the box; the net's wire ends at its tip.
    const [ox, oy] = side === 'left' ? [-1, 0] : side === 'right' ? [1, 0] : side === 'top' ? [0, 1] : [0, -1]
    const pts: number[] = []
    push(pts, m, px, py)
    push(pts, m, px + ox * PORT_LENGTH, py + oy * PORT_LENGTH)
    add(ctx, { t: 'line', pts: new Float64Array(pts), w: 0.1524 }, SCHEMATIC_COLORS.pin, 'sheet')
  }
  const bbox = shapeBounds({ t: 'poly', rings: [ring] })
  const link: SheetLink = { bbox, sheet: -1, name: inst.attrs.name ?? module.attrs.name ?? 'Module' }
  ctx.links.push(link)
  return link
}

function readSheet(
  read: SchematicRead,
  sheet: XNode,
  scope: SchematicScope,
  info: { name: string; path: string; parent: number; number: number; total: number },
  depth: number,
) {
  const sheetValues: Record<string, string> = {
    SHEET: `${info.number}/${info.total}`,
    SHEETNR: String(info.number),
    SHEETS: String(info.total),
    SHEET_TOTAL: String(info.total),
    SHEETNR_TOTAL: String(info.total),
    DRAWING_NAME: '',
    LAST_DATE_TIME: '',
    PLOT_DATE_TIME: '',
  }
  const sheetResolve = (t: string) => (t.startsWith('>') ? (sheetValues[t.slice(1).toUpperCase()] ?? t) : t)
  const ctx = newSheetCtx(sheetResolve)
  const index = read.sheets.length
  // Reserve the sheet's place so module sheets read later come after it.
  read.sheets.push(null as unknown as Sheet)

  // Which net each pin is on, from the sheet's nets.
  const pinNets = new Map<string, number>()
  for (const net of children(child(sheet, 'nets'), 'net')) {
    const id = netId(read, net.attrs.name ?? '')
    for (const segment of children(net, 'segment'))
      for (const ref of children(segment, 'pinref'))
        pinNets.set(`${ref.attrs.part}\u0000${ref.attrs.gate}\u0000${ref.attrs.pin}`, id)
  }

  sheetPrimitives(ctx, child(sheet, 'plain')?.children ?? [], IDENTITY)

  for (const inst of children(child(sheet, 'instances'), 'instance')) {
    read.instances++
    const part = scope.parts.get(inst.attrs.part ?? '')
    const lib = read.lookup(part?.attrs.library, part?.attrs.library_urn)
    const deviceset = named(child(lib, 'devicesets'), 'deviceset', part?.attrs.deviceset)
    const gates = children(child(deviceset, 'gates'), 'gate')
    const gate = named(child(deviceset, 'gates'), 'gate', inst.attrs.gate)
    const symbol = named(child(lib, 'symbols'), 'symbol', gate?.attrs.symbol)
    if (!part || !symbol) {
      read.missing++
      continue
    }
    const device = named(child(deviceset, 'devices'), 'device', part.attrs.device ?? '')
    const pinPads = new Map<string, string>()
    for (const c of children(child(device, 'connects'), 'connect'))
      if (c.attrs.gate === inst.attrs.gate) pinPads.set(c.attrs.pin, (c.attrs.pad ?? '').split(/\s+/).join(','))
    const partName = scope.rename(part.attrs.name ?? '')
    const ref = partName + (gates.length > 1 ? (inst.attrs.gate ?? '') : '')
    const value = deviceValue(part, deviceset)
    const values: Record<string, string> = {
      ...sheetValues,
      NAME: ref,
      PART: partName,
      GATE: inst.attrs.gate ?? '',
      VALUE: value,
    }
    const props: [string, string][] = []
    for (const a of children(part, 'attribute')) values[upper(a)] = a.attrs.value ?? ''
    const tech = children(child(device, 'technologies'), 'technology').find(
      (t) => t.attrs.name === (part.attrs.technology ?? ''),
    )
    for (const a of children(tech, 'attribute')) values[upper(a)] ??= a.attrs.value ?? ''
    props.push(['Device', deviceName(part)])
    if (device?.attrs.package) props.push(['Package', device.attrs.package])
    if (part.attrs.library) props.push(['Library', part.attrs.library])
    if (gates.length > 1) props.push(['Gate', inst.attrs.gate ?? ''])
    for (const [key, v] of Object.entries(values))
      if (v && !(key in sheetValues) && !['NAME', 'PART', 'GATE', 'VALUE'].includes(key)) props.push([key, v])

    const symbolIndex = ctx.symbols.length
    ctx.symbols.push({ ref, value: value || undefined, bbox: emptyBounds(), props })
    const before = ctx.shapes.length
    const attributes = children(inst, 'attribute')
    const placed = new Set(attributes.filter((a) => a.attrs.x !== undefined).map(upper))
    const skip = inst.attrs.smashed === 'yes' ? new Set(['NAME', 'VALUE', 'PART', 'GATE', ...placed]) : placed
    ctx.part = symbolIndex
    ctx.pinPads = device?.attrs.package ? pinPads : undefined
    const partKey = part.attrs.name ?? ''
    ctx.pinNets = new Map()
    for (const [key, net] of pinNets) {
      const [p, g, pinName] = key.split('\u0000')
      if (p === partKey && g === inst.attrs.gate) ctx.pinNets.set(pinName, net)
    }
    ctx.resolve = (t) => (t.startsWith('>') ? (values[t.slice(1).toUpperCase()] ?? '') : t)
    sheetPrimitives(ctx, symbol.children, placement(num(inst, 'x'), num(inst, 'y'), parseRot(inst.attrs.rot)), skip)
    for (const a of attributes) {
      if (a.attrs.x === undefined || a.attrs.display === 'off') continue
      const layer = num(a, 'layer', 95)
      sheetText(ctx, attributeText(a, values), a, IDENTITY, layerColor(layer, SCHEMATIC_COLORS.fields), 'text')
    }
    ctx.part = undefined
    ctx.pinPads = undefined
    ctx.pinNets = undefined
    ctx.resolve = sheetResolve
    const bbox = ctx.symbols[symbolIndex].bbox
    for (let i = before; i < ctx.shapes.length; i++) shapeBounds(ctx.shapes[i].shape, bbox)
  }

  for (const group of ['nets', 'busses'] as const) {
    const bus = group === 'busses'
    for (const net of children(child(sheet, group), bus ? 'bus' : 'net')) {
      const name = net.attrs.name ?? ''
      const id = bus ? undefined : netId(read, name)
      for (const segment of children(net, 'segment')) {
        for (const node of segment.children) {
          if (node.name === 'wire') {
            const pts: number[] = []
            push(pts, IDENTITY, num(node, 'x1'), num(node, 'y1'))
            arcTo(pts, IDENTITY, num(node, 'x1'), num(node, 'y1'), num(node, 'x2'), num(node, 'y2'), num(node, 'curve'))
            const w = Math.max(num(node, 'width'), bus ? 0.3 : 0.1524)
            add(
              ctx,
              { t: 'line', pts: new Float64Array(pts), w },
              bus ? SCHEMATIC_COLORS.bus : SCHEMATIC_COLORS.wire,
              bus ? 'bus' : 'wire',
              false,
              id,
            )
          } else if (node.name === 'junction') {
            const at: number[] = []
            push(at, IDENTITY, num(node, 'x'), num(node, 'y'))
            add(
              ctx,
              { t: 'circle', x: at[0], y: at[1], r: JUNCTION_RADIUS, w: 0 },
              SCHEMATIC_COLORS.junction,
              'junction',
              true,
              id,
            )
          } else if (node.name === 'label') netLabel(ctx, node, name, bus, id)
        }
      }
    }
  }

  for (const inst of children(child(sheet, 'moduleinsts'), 'moduleinst')) {
    const module = read.modules.get(inst.attrs.module ?? '')
    if (!module) continue
    const link = moduleBox(ctx, inst, module)
    if (depth < MAX_MODULE_DEPTH) read.pending.push({ inst, module, parent: index, link, scope, depth: depth + 1 })
  }

  const bounds = emptyBounds()
  for (const s of ctx.shapes) shapeBounds(s.shape, bounds)
  read.sheets[index] = {
    name: info.name,
    parent: info.parent,
    path: info.path,
    paper: null,
    shapes: ctx.shapes,
    symbols: ctx.symbols,
    pins: ctx.pins,
    links: ctx.links,
    bounds,
  }
}

function moduleScope(module: XNode, inst: XNode, outer: SchematicScope): SchematicScope {
  const parts = new Map<string, XNode>()
  for (const p of children(child(module, 'parts'), 'part')) parts.set(p.attrs.name, p)
  const offset = num(inst, 'offset')
  const prefix = inst.attrs.name ?? ''
  return {
    parts,
    rename: (name) => {
      if (offset > 0) {
        const m = /^(.*?)(\d+)$/.exec(name)
        if (m) return outer.rename(`${m[1]}${Number(m[2]) + offset}`)
      }
      return outer.rename(`${prefix}:${name}`)
    },
  }
}

function sheetName(sheet: XNode, n: number) {
  const description = child(sheet, 'description')
    ?.text.trim()
    .replace(/<[^>]*>/g, '')
    .trim()
  return description || `Sheet ${n}`
}

function readSchematic(root: XNode, title: string): { schematic: Schematic; parts: EaglePart[] } {
  const xschematic = path(root, 'eagle', 'drawing', 'schematic')
  const lookup = indexLibraries(child(xschematic, 'libraries'))
  const parts = new Map<string, XNode>()
  for (const p of children(child(xschematic, 'parts'), 'part')) parts.set(p.attrs.name, p)
  const modules = new Map<string, XNode>()
  for (const m of children(child(xschematic, 'modules'), 'module')) modules.set(m.attrs.name, m)
  const read: SchematicRead = {
    sheets: [],
    nets: [],
    netIndex: new Map(),
    lookup,
    modules,
    missing: 0,
    instances: 0,
    pending: [],
  }
  const top: SchematicScope = { parts, rename: (name) => name }
  const sheetNodes = children(child(xschematic, 'sheets'), 'sheet')
  sheetNodes.forEach((sheet, i) =>
    readSheet(
      read,
      sheet,
      top,
      { name: sheetName(sheet, i + 1), path: `/${i + 1}`, parent: -1, number: i + 1, total: sheetNodes.length },
      0,
    ),
  )
  const notes: string[] = []
  let skipped = 0
  while (read.pending.length) {
    const job = read.pending.shift()!
    const moduleSheets = children(child(job.module, 'sheets'), 'sheet')
    if (read.sheets.length + moduleSheets.length > MAX_MODULE_SHEETS) {
      skipped++
      continue
    }
    const scope = moduleScope(job.module, job.inst, job.scope)
    const parentPath = read.sheets[job.parent].path
    const instName = job.inst.attrs.name ?? job.module.attrs.name ?? 'Module'
    job.link.sheet = read.sheets.length
    moduleSheets.forEach((sheet, i) => {
      const description = child(sheet, 'description')?.text.trim()
      const name = moduleSheets.length > 1 ? `${instName} ${description || i + 1}` : instName
      readSheet(
        read,
        sheet,
        scope,
        {
          name,
          path: `${parentPath}/${instName}/${i + 1}`,
          parent: job.parent,
          number: i + 1,
          total: moduleSheets.length,
        },
        job.depth,
      )
    })
  }
  // A module with no sheets leaves its box pointing nowhere; send a click to its parent instead.
  for (const sheet of read.sheets)
    for (const link of sheet.links) if (link.sheet < 0) link.sheet = sheet.parent < 0 ? 0 : sheet.parent

  if (read.missing)
    notes.push(`${plural(read.missing, 'symbol is', 'symbols are')} missing from the embedded libraries.`)
  if (skipped) notes.push(`${plural(skipped, 'module instance has', 'module instances have')} too many sheets to show.`)

  const table: EaglePart[] = [...parts.values()].map((part) => {
    const lib = lookup(part.attrs.library, part.attrs.library_urn)
    const deviceset = named(child(lib, 'devicesets'), 'deviceset', part.attrs.deviceset)
    const device = named(child(deviceset, 'devices'), 'device', part.attrs.device ?? '')
    return {
      name: part.attrs.name ?? '',
      value: deviceValue(part, deviceset),
      device: deviceName(part),
      package: device?.attrs.package ?? '',
      library: part.attrs.library ?? '',
    }
  })
  return { schematic: { title, sheets: read.sheets, nets: read.nets, notes }, parts: table }
}

// ---------------------------------------------------------------------------------------------------------------
// Libraries: every package on one board in rows, every symbol on its own sheet.

const LIBRARY_GAP = 2.54
const SYMBOL_VIEW = [60, 40]

function readLibrary(root: XNode, title: string): Design & { parts: EaglePart[] } {
  const drawing = path(root, 'eagle', 'drawing')
  const library = child(drawing, 'library')
  const notes: string[] = []
  const packages = children(child(library, 'packages'), 'package')
  const symbols = children(child(library, 'symbols'), 'symbol')
  if (packages.length > MAX_LIBRARY_ITEMS || symbols.length > MAX_LIBRARY_ITEMS)
    notes.push(`Only the first ${MAX_LIBRARY_ITEMS} packages and symbols are shown.`)

  let board: Board | null = null
  if (packages.length) {
    const used = new Set<number>()
    const visit = (node: XNode) => {
      const layer = Number(node.attrs.layer)
      if (layer >= 2 && layer <= 15) used.add(layer)
      node.children.forEach(visit)
    }
    packages.forEach(visit)
    const layers = new BoardLayers(
      layerNames(drawing),
      [...used].sort((a, b) => a - b),
      true,
    )
    const ctx: BoardCtx = {
      layers,
      items: [],
      holes: [],
      rules: designRules(new Map()),
      flip: false,
      resolve: (t) => t,
      pads: [],
      restrict: new Map(),
    }
    // Draw each package at the origin, then move it into place.
    const drawn = packages.slice(0, MAX_LIBRARY_ITEMS).map((pkg, i) => {
      const items = ctx.items.length
      const holes = ctx.holes.length
      ctx.part = i
      boardPrimitives(ctx, pkg.children, IDENTITY)
      const b = emptyBounds()
      for (let k = items; k < ctx.items.length; k++) shapeBounds(ctx.items[k].shape, b)
      for (let k = holes; k < ctx.holes.length; k++) grow(b, ctx.holes[k].x, ctx.holes[k].y, ctx.holes[k].r)
      if (!hasArea(b)) grow(b, 0, 0, 1)
      return { pkg, items, holes, end: ctx.items.length, endHoles: ctx.holes.length, b }
    })
    ctx.part = undefined
    const area = drawn.reduce(
      (s, d) => s + (d.b.maxX - d.b.minX + LIBRARY_GAP) * (d.b.maxY - d.b.minY + LIBRARY_GAP * 2),
      0,
    )
    const rowWidth = Math.max(Math.sqrt(area) * 1.4, ...drawn.map((d) => d.b.maxX - d.b.minX))
    const labelLayer = layers.named('Cmts.User', 'user', 'none', 'Package names')
    const parts: Part[] = []
    let x = 0
    let y = 0
    let rowHeight = 0
    for (const d of drawn) {
      const w = d.b.maxX - d.b.minX
      const h = d.b.maxY - d.b.minY
      if (x > 0 && x + w > rowWidth) {
        x = 0
        y += rowHeight + LIBRARY_GAP * 2
        rowHeight = 0
      }
      const ox = x - d.b.minX
      const oy = y + LIBRARY_GAP - d.b.minY
      for (let k = d.items; k < d.end; k++) ctx.items[k].shape = moved(ctx.items[k].shape, ox, oy)
      for (let k = d.holes; k < d.endHoles; k++) {
        ctx.holes[k].x += ox
        ctx.holes[k].y += oy
      }
      const name = d.pkg.attrs.name ?? ''
      const size = Math.min(1.27, Math.max(0.5, w / Math.max(name.length, 1)))
      for (const pts of strokeText(name, x, y + LIBRARY_GAP - 0.5, { size, thickness: size / 8 }))
        ctx.items.push({ layer: labelLayer, kind: 'text', shape: { t: 'line', pts, w: size / 8 } })
      parts.push({ ref: name, footprint: name, side: 'top', x: x + w / 2, y: y + LIBRARY_GAP + h / 2, rotation: 0 })
      x += w + LIBRARY_GAP
      rowHeight = Math.max(rowHeight, h + LIBRARY_GAP)
    }
    board = finishBoard({
      title,
      layers: layers.layers,
      items: ctx.items,
      holes: ctx.holes,
      parts,
      nets: [],
      notes: [],
    })
    // The edge of a package library is wherever its packages are.
    board.bounds = emptyBounds()
    for (const item of board.items) shapeBounds(item.shape, board.bounds)
  }

  const sheets: Sheet[] = symbols.slice(0, MAX_LIBRARY_ITEMS).map((symbol, i) => {
    const ctx = newSheetCtx((t) => t)
    ctx.symbols.push({ ref: symbol.attrs.name ?? '', bbox: emptyBounds() })
    ctx.part = 0
    sheetPrimitives(ctx, symbol.children, IDENTITY)
    const bounds = emptyBounds()
    for (const s of ctx.shapes) shapeBounds(s.shape, bounds)
    ctx.symbols[0].bbox = { ...bounds }
    // A symbol on its own opens at the size it would have on a sheet, not filling the view.
    if (hasArea(bounds)) {
      const cx = (bounds.minX + bounds.maxX) / 2
      const cy = (bounds.minY + bounds.maxY) / 2
      grow(bounds, cx - SYMBOL_VIEW[0] / 2, cy - SYMBOL_VIEW[1] / 2)
      grow(bounds, cx + SYMBOL_VIEW[0] / 2, cy + SYMBOL_VIEW[1] / 2)
    }
    return {
      name: symbol.attrs.name ?? `Symbol ${i + 1}`,
      parent: -1,
      path: `/${symbol.attrs.name ?? i + 1}`,
      paper: null,
      shapes: ctx.shapes,
      symbols: ctx.symbols,
      pins: ctx.pins,
      links: [],
      bounds,
    }
  })

  const parts = children(child(library, 'devicesets'), 'deviceset').flatMap((set) =>
    children(child(set, 'devices'), 'device').map((device) => ({
      name: deviceName({
        name: 'part',
        attrs: { deviceset: set.attrs.name ?? '', device: device.attrs.name ?? '' },
        children: [],
        text: '',
      }),
      value: '',
      device: set.attrs.name ?? '',
      package: device.attrs.package ?? '',
      library: '',
    })),
  )
  if (board) board.notes = notes
  return {
    board,
    schematic: sheets.length ? { title, sheets, nets: [], notes: board ? [] : notes } : null,
    parts,
  }
}

function moved(shape: Shape, dx: number, dy: number): Shape {
  const shift = (a: Float64Array) => {
    const out = new Float64Array(a.length)
    for (let i = 0; i < a.length; i += 2) {
      out[i] = a[i] + dx
      out[i + 1] = a[i + 1] + dy
    }
    return out
  }
  if (shape.t === 'circle') return { ...shape, x: shape.x + dx, y: shape.y + dy }
  if (shape.t === 'line') return { ...shape, pts: shift(shape.pts) }
  return { t: 'poly', rings: shape.rings.map(shift) }
}

// ---------------------------------------------------------------------------------------------------------------

function parse(text: string) {
  const { root, complete } = parseXml(text)
  const eagle = child(root, 'eagle')
  if (!eagle) throw new Error('This is not an Eagle XML file.')
  return { root, complete, version: eagle.attrs.version ?? '' }
}

function kindOf(root: XNode): EagleInfo['kind'] {
  const drawing = path(root, 'eagle', 'drawing')
  if (child(drawing, 'board')) return 'board'
  if (child(drawing, 'schematic')) return 'schematic'
  if (child(drawing, 'library')) return 'library'
  throw new Error('This Eagle file has no board, schematic or library in it.')
}

const CUT_OFF = 'This file looks cut off, so the drawing may be incomplete.'

// The first file is the one opened; a board or schematic beside it with the same name is read alongside it.
export function readEagle(files: { name: string; text: string }[]): EagleDesign {
  const [main, ...rest] = files
  if (!main) throw new Error('There is no Eagle file to read.')
  const first = parse(main.text)
  const kind = kindOf(first.root)
  const info: EagleInfo = { kind, version: first.version, parts: [] }
  if (kind === 'library') {
    const { parts, ...design } = readLibrary(first.root, main.name)
    if (!first.complete) (design.board?.notes ?? design.schematic?.notes)?.unshift(CUT_OFF)
    return { ...design, eagle: { ...info, parts } }
  }
  const design: EagleDesign = { board: null, schematic: null, eagle: info }
  let schematicParts: EaglePart[] | null = null
  let boardParts: EaglePart[] | null = null
  for (const [i, file] of [main, ...rest].entries()) {
    let parsed = first
    let fileKind: EagleInfo['kind'] = kind
    if (i > 0) {
      // A companion that can't be read leaves the opened file to show on its own.
      try {
        parsed = parse(file.text)
        fileKind = kindOf(parsed.root)
      } catch {
        continue
      }
    }
    if (fileKind === 'board' && !design.board) {
      const { board, parts } = readBoard(parsed.root, file.name)
      if (!parsed.complete) board.notes.unshift(CUT_OFF)
      design.board = board
      boardParts = parts
    } else if (fileKind === 'schematic' && !design.schematic) {
      const { schematic, parts } = readSchematic(parsed.root, file.name)
      if (!parsed.complete) schematic.notes.unshift(CUT_OFF)
      design.schematic = schematic
      schematicParts = parts
    }
  }
  info.parts = (kind === 'board' ? (boardParts ?? schematicParts) : (schematicParts ?? boardParts)) ?? []
  return design
}
