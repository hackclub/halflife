import { strokeText } from '../../vendor/kicanvas-extract.js'
import { child, children, flag, number, parseSexpr, point, value, type SNode } from '../../viewers/librepcb/sexpr'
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
  type SchPin,
  type SchShape,
  type SchSymbol,
  type Schematic,
  type Shape,
  type Sheet,
} from '../model'
import { SCHEMATIC_COLORS } from '../palette'
import { LayerTable } from './layers'
import { fillPlanes, type PadSpokes, type PlaneSpec } from './planes'

// LibrePCB keeps y pointing up and turns counter-clockwise; everything is worked out in its own axes and y is flipped
// as shapes go into the model. Its texts use the same stroke font as KiCad, so KiCad's font draws them.

type Matrix = [number, number, number, number, number, number]
type Lookup = (key: string) => string | undefined

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]
const MAX_FILES_PER_KIND = 1500
const NET_LINE_WIDTH = 0.15875
const NET_LABEL_HEIGHT = 2
const PIN_LINE_WIDTH = 0.1524
const JUNCTION_RADIUS = 0.6
const LEGACY_PIN_NAME_GAP = 0.6
const ARC_STEP = Math.PI / 36
const FOOTPRINT_GAP = 3
// Schematic text is drawn by LibrePCB in a sans-serif font whose em is the text's height, so its capitals are about
// this much of it; KiCad's stroke font is sized by its capitals.
const SCHEMATIC_TEXT_SCALE = 0.72

const BOARD_LAYERS: Record<string, string> = {
  top_cu: 'F.Cu',
  bot_cu: 'B.Cu',
  top_legend: 'F.SilkS',
  bot_legend: 'B.SilkS',
  top_placement: 'F.SilkS',
  bot_placement: 'B.SilkS',
  top_documentation: 'F.Fab',
  bot_documentation: 'B.Fab',
  top_package_outlines: 'F.Fab',
  bot_package_outlines: 'B.Fab',
  top_courtyard: 'F.CrtYd',
  bot_courtyard: 'B.CrtYd',
  top_stop_mask: 'F.Mask',
  bot_stop_mask: 'B.Mask',
  top_solder_paste: 'F.Paste',
  bot_solder_paste: 'B.Paste',
  top_glue: 'F.Adhes',
  bot_glue: 'B.Adhes',
  brd_outlines: 'Edge.Cuts',
  brd_cutouts: 'Edge.Cuts',
  brd_plated_cutouts: 'Edge.Cuts',
  brd_documentation: 'Dwgs.User',
  brd_measures: 'Dwgs.User',
  brd_frames: 'Dwgs.User',
  brd_comments: 'Cmts.User',
  brd_guide: 'Eco1.User',
  brd_alignment: 'Eco2.User',
}

const SCHEMATIC_LAYERS: Record<string, [string, SchShape['role']]> = {
  sym_outlines: [SCHEMATIC_COLORS.body, 'symbol'],
  sym_pin_lines: [SCHEMATIC_COLORS.pin, 'pin'],
  sym_pin_names: [SCHEMATIC_COLORS.pinName, 'pin'],
  sym_pin_numbers: [SCHEMATIC_COLORS.pinNumber, 'pin'],
  sym_names: [SCHEMATIC_COLORS.reference, 'text'],
  sym_values: [SCHEMATIC_COLORS.value, 'text'],
  sch_frames: [SCHEMATIC_COLORS.frame, 'frame'],
  sch_net_lines: [SCHEMATIC_COLORS.wire, 'wire'],
  sch_net_labels: [SCHEMATIC_COLORS.labelLocal, 'label'],
  sch_documentation: [SCHEMATIC_COLORS.note, 'note'],
  sch_comments: [SCHEMATIC_COLORS.note, 'note'],
  sch_guide: [SCHEMATIC_COLORS.note, 'note'],
}

const plural = (count: number, word: string, many = `${word}s`) => `${count} ${count === 1 ? word : many}`

// ---- Geometry, in LibrePCB's axes ----

function placement(x: number, y: number, angle: number, mirror: boolean): Matrix {
  const r = (angle * Math.PI) / 180
  const c = Math.cos(r)
  const s = Math.sin(r)
  const m = mirror ? -1 : 1
  return [c * m, s * m, -s, c, x, y]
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

function apply(m: Matrix, x: number, y: number): [number, number] {
  return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]
}

const isMirrored = (m: Matrix) => m[0] * m[3] - m[1] * m[2] < 0

function at(node: SNode, mirror = false): Matrix {
  const [x, y] = point(node)
  return placement(x, y, number(node, 'rotation'), mirror)
}

// Points between (x1, y1) and (x2, y2) along an arc turning `angle` degrees counter-clockwise, the end included.
function arcPoints(x1: number, y1: number, x2: number, y2: number, angle: number, out: number[]) {
  if (!angle || (x1 === x2 && y1 === y2)) return void out.push(x2, y2)
  const t = (angle * Math.PI) / 180
  const chord = Math.hypot(x2 - x1, y2 - y1)
  const d = chord / 2 / Math.tan(t / 2)
  const cx = (x1 + x2) / 2 - ((y2 - y1) / chord) * d
  const cy = (y1 + y2) / 2 + ((x2 - x1) / chord) * d
  const r = Math.hypot(x1 - cx, y1 - cy)
  const start = Math.atan2(y1 - cy, x1 - cx)
  const n = Math.max(2, Math.ceil(Math.abs(t) / ARC_STEP))
  for (let i = 1; i < n; i++) out.push(cx + r * Math.cos(start + (t * i) / n), cy + r * Math.sin(start + (t * i) / n))
  out.push(x2, y2)
}

function vertexPath(vertices: SNode[]) {
  const pts: number[] = []
  vertices.forEach((v, i) => {
    const [x, y] = point(v)
    if (i === 0) pts.push(x, y)
    else arcPoints(pts[pts.length - 2], pts[pts.length - 1], x, y, number(vertices[i - 1], 'angle'), pts)
  })
  return pts
}

// Local points through a matrix and into the model's axes.
function place(m: Matrix, pts: number[]) {
  const out = new Float64Array(pts.length)
  for (let i = 0; i < pts.length; i += 2) {
    const [x, y] = apply(m, pts[i], pts[i + 1])
    out[i] = x
    out[i + 1] = -y
  }
  return out
}

const isClosed = (pts: number[]) =>
  pts.length >= 6 && Math.hypot(pts[0] - pts[pts.length - 2], pts[1] - pts[pts.length - 1]) < 1e-6

function roundedRect(w: number, h: number, r: number): number[] {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  const x = w / 2
  const y = h / 2
  if (r <= 1e-9) return [-x, -y, x, -y, x, y, -x, y]
  const pts: number[] = []
  const corners: [number, number, number][] = [
    [x - r, -y + r, -Math.PI / 2],
    [x - r, y - r, 0],
    [-x + r, y - r, Math.PI / 2],
    [-x + r, -y + r, Math.PI],
  ]
  for (const [cx, cy, a0] of corners)
    for (let i = 0; i <= 6; i++) {
      const a = a0 + (Math.PI / 2) * (i / 6)
      pts.push(cx + Math.cos(a) * r, cy + Math.sin(a) * r)
    }
  return pts
}

function octagon(w: number, h: number): number[] {
  const k = (Math.min(w, h) / 2) * (1 - Math.tan(Math.PI / 8))
  const x = w / 2
  const y = h / 2
  return [x, y - k, x - k, y, -x + k, y, -x, y - k, -x, -y + k, -x + k, -y, x - k, -y, x, -y + k]
}

// ---- Text ----

const FLIP_H = { left: 'right', center: 'center', right: 'left' } as const
const FLIP_V = { top: 'bottom', center: 'center', bottom: 'top' } as const

type H = keyof typeof FLIP_H
type V = keyof typeof FLIP_V

function align(node: SNode | undefined, name = 'align', fallback: [H, V] = ['left', 'bottom']): [H, V] {
  const [h, v] = child(node, name)?.args ?? []
  return [h in FLIP_H ? (h as H) : fallback[0], v in FLIP_V ? (v as V) : fallback[1]]
}

// Text placed at (x, y) in a parent's frame. A mirrored parent mirrors where text sits, not the letters; readable text
// is turned half way round, with its alignment, when it would read upside down, as LibrePCB does.
function textLines(
  text: string,
  m: Matrix,
  x: number,
  y: number,
  options: {
    height: number
    angle: number
    h: H
    v: V
    readable: boolean
    mirror?: boolean
    thickness?: number
    // The em of a font whose text box, like Qt's, has room above the capitals and below the baseline.
    em?: number
  },
) {
  if (!text.trim()) return []
  const [wx, wy] = apply(m, x, y)
  const mirrored = isMirrored(m)
  const frame = (Math.atan2(mirrored ? -m[1] : m[1], mirrored ? -m[0] : m[0]) * 180) / Math.PI
  let angle = mirrored ? frame + 180 - options.angle : frame + options.angle
  let h = mirrored ? FLIP_H[options.h] : options.h
  let v = options.v
  angle = ((((angle + 180) % 360) + 360) % 360) - 180
  if (options.mirror) angle = -angle
  if (options.readable && (angle > 90 || angle <= -90)) {
    angle += 180
    h = FLIP_H[h]
    v = FLIP_V[v]
  }
  if (options.mirror) angle = -angle
  let tx = wx
  let ty = -wy
  if (options.em) {
    const shift = v === 'top' ? -0.36 * options.em : v === 'bottom' ? 0.14 * options.em : 0
    const a = (angle * Math.PI) / 180
    tx -= Math.sin(a) * shift
    ty -= Math.cos(a) * shift
  }
  return strokeText(text, tx, ty, {
    size: options.height,
    thickness: options.thickness ?? options.height / 8,
    angle,
    h,
    v,
    mirror: options.mirror,
  })
}

function substitute(text: string, lookup: Lookup | null, depth = 0): string {
  if (!lookup || !text.includes('{{')) return text
  return text.replace(/\{\{([\s\S]*?)\}\}/g, (_, body: string) => {
    for (const option of body.split(/\s+or\s+/i)) {
      const key = option.trim()
      const quoted = /^"(.*)"$|^'(.*)'$/.exec(key)
      if (quoted) return quoted[1] ?? quoted[2]
      const found = lookup(key.toUpperCase())
      if (found) return depth < 4 ? substitute(found, lookup, depth + 1) : found
    }
    return ''
  })
}

function chain(...lookups: (Lookup | Record<string, string>)[]): Lookup {
  return (key) => {
    for (const l of lookups) {
      const v = typeof l === 'function' ? l(key) : l[key]
      if (v) return v
    }
    return undefined
  }
}

function attributes(node: SNode | undefined) {
  const out: Record<string, string> = {}
  for (const a of children(node, 'attribute')) {
    const key = a.args[0]?.toUpperCase()
    if (key && !(key in out)) out[key] = value(a, 'value') ?? ''
  }
  return out
}

// ---- The project's library and circuit ----

class Library {
  #cache = new Map<string, SNode | null>()
  #missing = new Set<string>()

  constructor(private readonly files: Map<string, string>) {}

  get(kind: 'cmp' | 'dev' | 'pkg' | 'sym', uuid: string | undefined, required = true) {
    if (!uuid) return undefined
    const file = { cmp: 'component', dev: 'device', pkg: 'package', sym: 'symbol' }[kind]
    const path = `library/${kind}/${uuid}/${file}.lp`
    if (!this.#cache.has(path)) {
      const text = this.files.get(path)
      this.#cache.set(path, text === undefined ? null : (parseSexpr(text).children[0] ?? null))
    }
    const node = this.#cache.get(path) ?? undefined
    if (!node && required) this.#missing.add(path)
    return node
  }

  get missing() {
    return this.#missing.size
  }
}

interface CircuitPart {
  node: SNode
  name: string
  value: string
  lookup: Lookup
  attributes: [string, string][]
  component?: SNode
  device?: SNode
  package?: SNode
  // Component signal to net uuid.
  signals: Map<string, string>
}

function circuitParts(circuit: SNode | undefined, library: Library, project: Record<string, string>) {
  const parts = new Map<string, CircuitPart>()
  for (const node of children(circuit, 'component')) {
    const component = library.get('cmp', value(node, 'lib_component'))
    const device = children(node, 'device')
      .map((option) => library.get('dev', option.args[0], false))
      .find(Boolean)
    const assembly = children(node, 'device').find((option) => option.args[0] === device?.args[0])
    const pkg = device ? library.get('pkg', value(device, 'package')) : undefined
    const mpn = child(assembly, 'part')
    const own: Record<string, string> = {
      NAME: value(node, 'name') ?? '',
      DEVICE: value(device, 'name') ?? '',
      PACKAGE: value(pkg, 'name') ?? '',
      MPN: mpn?.args[0] ?? '',
      MANUFACTURER: value(mpn, 'manufacturer') ?? '',
    }
    const lookup = chain(own, attributes(mpn), attributes(node), attributes(device), attributes(component), project)
    const shown = substitute(value(node, 'value') ?? '', lookup)
    const listed: [string, string][] = []
    if (own.DEVICE) listed.push(['Device', own.DEVICE])
    if (own.PACKAGE) listed.push(['Package', own.PACKAGE])
    if (own.MPN) listed.push(['MPN', own.MPN])
    if (own.MANUFACTURER) listed.push(['Manufacturer', own.MANUFACTURER])
    for (const [key, v] of Object.entries({ ...attributes(component), ...attributes(node) }))
      if (v) listed.push([key, substitute(v, lookup)])
    parts.set(node.args[0], {
      node,
      name: own.NAME,
      value: shown,
      lookup: chain({ VALUE: shown }, lookup),
      attributes: listed,
      component,
      device,
      package: pkg,
      signals: new Map(
        children(node, 'signal').flatMap((s) => {
          const net = value(s, 'net')
          return net && net !== 'none' ? [[s.args[0], net] as [string, string]] : []
        }),
      ),
    })
  }
  return parts
}

// ---- Boards ----

interface PadOwner {
  part: number
  flipped: boolean
  names: Map<string, string>
  nets: Map<string, number>
}

class BoardBuilder {
  table = new LayerTable()
  items: Item[] = []
  holes: Hole[] = []
  parts: Part[] = []
  notes: string[] = []
  // What plane filling needs beyond the items: the board's closed outlines, its keepout zones and pad centres.
  outlines: Float64Array[] = []
  cutouts: Float64Array[] = []
  keepouts: { layer: string; ring: Float64Array }[] = []
  spokes = new Map<number, PadSpokes>()
  copper: string[]
  silkTop: Set<string>
  silkBottom: Set<string>
  stopMask: [number, number, number]
  paste: [number, number, number]
  viaRing: [number, number, number]

  constructor(
    readonly node: SNode,
    readonly nets: string[],
    readonly netIndex: Map<string, number>,
  ) {
    const inner = Math.max(0, number(child(node, 'layers'), 'inner'))
    this.copper = ['F.Cu', ...Array.from({ length: inner }, (_, i) => `In${i + 1}.Cu`), 'B.Cu']
    this.silkTop = new Set(child(node, 'silkscreen_layers_top')?.args ?? ['top_legend', 'top_names'])
    this.silkBottom = new Set(child(node, 'silkscreen_layers_bot')?.args ?? ['bot_legend', 'bot_names'])
    const rules = child(node, 'design_rules')
    const ratio = (name: string, fallback: [number, number, number]): [number, number, number] => {
      const r = child(rules, name)
      return r
        ? [number(r, 'ratio', fallback[0]), number(r, 'min', fallback[1]), number(r, 'max', fallback[2])]
        : fallback
    }
    this.stopMask = ratio('stopmask_clearance', [0, 0.1, 0.1])
    this.paste = ratio('solderpaste_clearance', [0.1, 0, 1])
    this.viaRing = ratio('via_annular_ring', [0.25, 0.2, 2])
  }

  // A LibrePCB layer id to a KiCad layer name, or null for layers that only exist in the editor.
  layerName(id: string | undefined): string | null {
    if (!id || id.includes('grab_area')) return null
    const inner = /^in(\d+)_cu$/.exec(id)
    if (inner) return `In${inner[1]}.Cu`
    if (/^top_(names|values)$/.test(id)) return this.silkTop.has(id) ? 'F.SilkS' : 'F.Fab'
    if (/^bot_(names|values)$/.test(id)) return this.silkBottom.has(id) ? 'B.SilkS' : 'B.Fab'
    return BOARD_LAYERS[id] ?? (id.startsWith('top_') ? 'F.Fab' : id.startsWith('bot_') ? 'B.Fab' : 'Dwgs.User')
  }

  add(layer: string, id: string, kind: ItemKind, shape: Shape, tags: Partial<Item> = {}) {
    this.items.push({ layer: this.table.get(layer, id), kind, shape, ...tags })
  }

  polygon(node: SNode, m: Matrix, id: string | undefined, tags: Partial<Item> = {}) {
    const layer = this.layerName(id)
    const vertices = children(node, 'vertex')
    if (!layer || vertices.length < 2) return
    const pts = vertexPath(vertices)
    const w = number(node, 'width')
    const placed = place(m, pts)
    const kind: ItemKind = layer.endsWith('.Cu') && !tags.part ? 'zone' : 'graphic'
    if (isClosed(pts) && (id === 'brd_outlines' || id === 'brd_cutouts'))
      (id === 'brd_outlines' ? this.outlines : this.cutouts).push(placed)
    if (flag(node, 'fill') && isClosed(pts)) {
      this.add(layer, id!, kind, { t: 'poly', rings: [placed] }, tags)
      if (w > 0) this.add(layer, id!, kind, { t: 'line', pts: placed, w }, tags)
    } else this.add(layer, id!, layer.endsWith('.Cu') ? 'track' : 'graphic', { t: 'line', pts: placed, w }, tags)
  }

  circle(node: SNode, m: Matrix, id: string | undefined, tags: Partial<Item> = {}) {
    const layer = this.layerName(id)
    if (!layer) return
    const r = number(node, 'diameter') / 2
    const w = number(node, 'width')
    const [x, y] = apply(m, ...point(node))
    const shape: Shape = flag(node, 'fill')
      ? { t: 'circle', x, y: -y, r: r + w / 2, w: 0 }
      : { t: 'circle', x, y: -y, r, w }
    this.add(layer, id!, 'graphic', shape, tags)
  }

  text(node: SNode, lookup: Lookup | null, tags: Partial<Item> = {}, m: Matrix = IDENTITY) {
    const id = value(node, 'layer')
    const layer = this.layerName(id)
    if (!layer) return
    const shown = substitute(value(node, 'value') ?? '', lookup)
    const [h, v] = align(node)
    const [x, y] = point(node)
    const height = number(node, 'height', 1)
    const lines = textLines(shown, m, x, y, {
      height,
      angle: number(node, 'rotation'),
      h,
      v,
      readable: value(node, 'auto_rotate') !== 'false',
      mirror: flag(node, 'mirror'),
      thickness: number(node, 'stroke_width', height / 8),
    })
    const w = number(node, 'stroke_width', height / 8)
    for (const pts of lines) this.add(layer, id!, 'text', { t: 'line', pts, w }, tags)
  }

  // A keepout zone that keeps planes out of the copper layers it names.
  zone(node: SNode, m: Matrix, flipped = false) {
    if (value(node, 'no_planes') !== 'true') return
    const vertices = children(node, 'vertex')
    if (vertices.length < 3) return
    const ring = place(m, vertexPath(vertices))
    const layers: string[] = []
    if (value(node, 'top') === 'true') layers.push(flipped ? 'B.Cu' : 'F.Cu')
    if (value(node, 'inner') === 'true') layers.push(...this.copper.slice(1, -1))
    if (value(node, 'bottom') === 'true') layers.push(flipped ? 'F.Cu' : 'B.Cu')
    for (const layer of layers) this.keepouts.push({ layer, ring })
  }

  // Unplated holes; a hole with more than one vertex is a slot, one hole per straight run.
  hole(node: SNode, m: Matrix, plated: boolean, extra: Partial<Hole> = {}) {
    const r = number(node, 'diameter') / 2
    const vertices = children(node, 'vertex')
    if (r <= 0 || vertices.length === 0) return
    const pts = vertexPath(vertices)
    const placed = place(m, pts)
    if (placed.length === 2) {
      this.holes.push({ x: placed[0], y: placed[1], r, plated, ...extra })
      return
    }
    for (let i = 0; i + 3 < placed.length; i += 2)
      this.holes.push({ x: placed[i], y: placed[i + 1], x2: placed[i + 2], y2: placed[i + 3], r, plated, ...extra })
  }

  #clearance(size: number, [ratio, min, max]: [number, number, number]) {
    return Math.max(min, Math.min(max, ratio * size))
  }

  // A pad's copper on its side, or on every copper layer when it has a hole, with mask and paste openings, and the
  // plated hole that joins its layers. Returns its centre for traces that end on it.
  pad(node: SNode, m: Matrix, owner: PadOwner | null) {
    const local = multiply(m, at(node))
    const w = number(node, 'size', 0, 0)
    const h = number(node, 'size', 0, 1)
    const holes = children(node, 'hole')
    const legacyDrill = number(node, 'drill')
    const sideValue = value(node, 'side') ?? 'top'
    const tht = holes.length > 0 || legacyDrill > 0 || sideValue === 'tht'
    const shapeName = value(node, 'shape') ?? 'roundrect'
    const outline = (grow: number) => {
      if (shapeName === 'custom') return vertexPath(children(node, 'vertex'))
      const gw = w + 2 * grow
      const gh = h + 2 * grow
      if (shapeName === 'octagon') return octagon(gw, gh)
      const ratio =
        shapeName === 'round' ? 1 : shapeName === 'rect' ? 0 : Math.min(1, Math.max(0, number(node, 'radius')))
      return roundedRect(gw, gh, (ratio * Math.min(w, h)) / 2 + grow)
    }
    const key = value(node, 'package_pad') ?? node.args[0]
    const tags: Partial<Item> = {}
    if (owner) {
      tags.part = owner.part
      const name = owner.names.get(key)
      if (name) tags.pad = name
      const net = owner.nets.get(key)
      if (net !== undefined) tags.net = net
    }
    const bottom = (sideValue === 'bottom') !== Boolean(owner?.flipped)
    const sides = tht ? ['F', 'B'] : [bottom ? 'B' : 'F']
    const copper = outline(0)
    if (copper.length >= 6) {
      const ring = place(local, copper)
      const [cx, cy] = apply(local, 0, 0)
      // LibrePCB turns a round pad's spokes 45° so pads in a row can have more of them.
      const round = shapeName === 'round' || (shapeName === 'roundrect' && w === h && number(node, 'radius') >= 1)
      const spokes: PadSpokes = {
        x: cx,
        y: -cy,
        angle: Math.atan2(-local[1], local[0]) + (round ? Math.PI / 4 : 0),
        clearance: number(node, 'clearance'),
      }
      for (const layer of tht ? this.copper : [`${sides[0]}.Cu`]) {
        this.spokes.set(this.items.length, spokes)
        this.add(
          layer,
          layer === 'F.Cu' ? 'top_cu' : layer === 'B.Cu' ? 'bot_cu' : layer,
          'pad',
          { t: 'poly', rings: [ring] },
          tags,
        )
      }
      const maskValue = value(node, 'stop_mask') ?? 'auto'
      if (maskValue !== 'off') {
        const offset = Number.isFinite(Number(maskValue))
          ? Number(maskValue)
          : this.#clearance(Math.min(w, h), this.stopMask)
        const opening = place(local, outline(shapeName === 'custom' ? 0 : offset))
        for (const s of sides)
          this.add(
            `${s}.Mask`,
            s === 'F' ? 'top_stop_mask' : 'bot_stop_mask',
            'pad',
            { t: 'poly', rings: [opening] },
            tags,
          )
      }
      const pasteValue = value(node, 'solder_paste') ?? (tht ? 'off' : 'auto')
      if (pasteValue !== 'off' && !tht) {
        const offset = Number.isFinite(Number(pasteValue))
          ? -Number(pasteValue)
          : -this.#clearance(Math.min(w, h), this.paste)
        const paste = place(local, outline(shapeName === 'custom' ? 0 : offset))
        this.add(
          `${sides[0]}.Paste`,
          sides[0] === 'F' ? 'top_solder_paste' : 'bot_solder_paste',
          'pad',
          { t: 'poly', rings: [paste] },
          tags,
        )
      }
    }
    const holeTags: Partial<Hole> = { reach: Math.min(w, h) / 2 }
    if (tags.part !== undefined) holeTags.part = tags.part
    if (tags.pad !== undefined) holeTags.pad = tags.pad
    if (tags.net !== undefined) holeTags.net = tags.net
    for (const hole of holes) this.hole(hole, local, true, holeTags)
    if (legacyDrill > 0) {
      const [x, y] = apply(local, 0, 0)
      this.holes.push({ x, y: -y, r: legacyDrill / 2, plated: true, ...holeTags })
    }
    return apply(local, 0, 0)
  }

  build(title: string): Board {
    const bounds = emptyBounds()
    const edge = this.table.has('Edge.Cuts') ? this.table.get('Edge.Cuts') : -1
    for (const item of this.items) if (edge < 0 || item.layer === edge) shapeBounds(item.shape, bounds)
    if (!hasArea(bounds)) for (const item of this.items) shapeBounds(item.shape, bounds)
    for (const h of this.holes) grow(bounds, h.x, h.y, h.r)
    for (const part of this.parts) if (part.bbox && !hasArea(part.bbox)) delete part.bbox
    return {
      title,
      layers: this.table.layers,
      items: this.items,
      holes: this.holes,
      parts: this.parts,
      nets: this.nets,
      bounds,
      thickness: number(this.node, 'thickness', 1.6),
      notes: this.notes,
    }
  }
}

function anchorOf(node: SNode | undefined, points: Map<string, [number, number]>) {
  if (!node) return undefined
  const junction = value(node, 'junction') ?? value(node, 'via')
  if (junction) return points.get(junction)
  const owner = value(node, 'symbol') ?? value(node, 'device')
  const end = value(node, 'pin') ?? value(node, 'pad')
  return owner && end ? points.get(`${owner}/${end}`) : undefined
}

function itemBounds(items: Item[], from: number, holes: Hole[], fromHole: number): Bounds {
  const b = emptyBounds()
  for (let i = from; i < items.length; i++) shapeBounds(items[i].shape, b)
  for (let i = fromHole; i < holes.length; i++) grow(b, holes[i].x, holes[i].y, holes[i].r)
  return b
}

function readBoard(
  board: SNode,
  parts: Map<string, CircuitPart>,
  nets: string[],
  netIndex: Map<string, number>,
  project: Record<string, string>,
  library: Library,
): Board {
  const b = new BoardBuilder(board, nets, netIndex)
  const boardName = value(board, 'name') ?? 'Board'
  const boardLookup = chain({ BOARD: boardName }, project)
  const points = new Map<string, [number, number]>()

  for (const device of children(board, 'device')) {
    const part = parts.get(device.args[0])
    const lib = library.get('dev', value(device, 'lib_device')) ?? part?.device
    const pkg = library.get('pkg', value(lib, 'package')) ?? part?.package
    const footprint =
      children(pkg, 'footprint').find((f) => f.args[0] === value(device, 'lib_footprint')) ?? child(pkg, 'footprint')
    const flipped = flag(device, 'flip') || flag(device, 'mirror')
    const m = at(device, flipped)
    const swap = (id: string | undefined) =>
      flipped ? id?.replace(/^(top|bot)_/, (side) => (side === 'top_' ? 'bot_' : 'top_')) : id
    const [x, y] = point(device)
    const index = b.parts.length
    b.parts.push({
      ref: part?.name ?? '',
      value: part?.value || undefined,
      footprint: value(pkg, 'name'),
      side: flipped ? 'bottom' : 'top',
      x,
      y: -y,
      rotation: number(device, 'rotation'),
    })
    const names = new Map(children(pkg, 'pad').map((p) => [p.args[0], value(p, 'name') ?? '']))
    const padNets = new Map<string, number>()
    for (const p of children(lib, 'pad')) {
      const net = part?.signals.get(value(p, 'signal') ?? '')
      const n = net ? netIndex.get(net) : undefined
      if (n !== undefined) padNets.set(p.args[0], n)
    }
    const owner: PadOwner = { part: index, flipped, names, nets: padNets }
    const firstItem = b.items.length
    const firstHole = b.holes.length
    const tags = { part: index }
    for (const node of footprint?.children ?? []) {
      if (node.name === 'pad') points.set(`${device.args[0]}/${node.args[0]}`, b.pad(node, m, owner))
      else if (node.name === 'polygon') b.polygon(node, m, swap(value(node, 'layer')), tags)
      else if (node.name === 'circle') b.circle(node, m, swap(value(node, 'layer')), tags)
      else if (node.name === 'hole') b.hole(node, m, false, { part: index })
      else if (node.name === 'zone') b.zone(node, m, flipped)
    }
    const lookup = chain(part?.lookup ?? {}, boardLookup)
    const texts = children(device, 'stroke_text')
    if (texts.length) for (const text of texts) b.text(text, lookup, tags)
    else
      for (const text of children(footprint, 'stroke_text'))
        b.text(
          {
            ...text,
            children: text.children.map((c) => (c.name === 'layer' ? { ...c, args: [swap(c.args[0]) ?? ''] } : c)),
          },
          lookup,
          tags,
          m,
        )
    b.parts[index].bbox = itemBounds(b.items, firstItem, b.holes, firstHole)
  }

  for (const segment of children(board, 'netsegment')) {
    const netId = value(segment, 'net')
    const net = netId ? netIndex.get(netId) : undefined
    const tags: Partial<Item> = net === undefined ? {} : { net }
    for (const j of children(segment, 'junction')) points.set(j.args[0], point(j))
    for (const v of children(segment, 'via')) {
      const [x, y] = point(v)
      const drillValue = Number(value(v, 'drill'))
      const d = Number.isFinite(drillValue)
        ? drillValue
        : number(child(board, 'design_rules'), 'default_via_drill_diameter', 0.3)
      const sizeValue = Number(value(v, 'size'))
      const size = Number.isFinite(sizeValue)
        ? sizeValue
        : d + 2 * Math.max(b.viaRing[1], Math.min(b.viaRing[2], b.viaRing[0] * d))
      const from = b.layerName(value(v, 'from')) ?? 'F.Cu'
      const to = b.layerName(value(v, 'to')) ?? 'B.Cu'
      const a = Math.max(0, b.copper.indexOf(from))
      const z = b.copper.indexOf(to) < 0 ? b.copper.length - 1 : b.copper.indexOf(to)
      for (const layer of b.copper.slice(Math.min(a, z), Math.max(a, z) + 1))
        b.add(layer, layer, 'via', { t: 'circle', x, y: -y, r: size / 2, w: 0 }, tags)
      if (value(v, 'exposure') === 'on' || flag(v, 'stop_mask'))
        for (const s of ['F', 'B'])
          b.add(`${s}.Mask`, `${s}.Mask`, 'via', { t: 'circle', x, y: -y, r: size / 2, w: 0 }, tags)
      b.holes.push({
        x,
        y: -y,
        r: d / 2,
        reach: size / 2,
        plated: true,
        via: true,
        ...(net === undefined ? {} : { net }),
      })
      points.set(v.args[0], [x, y])
    }
    for (const trace of children(segment, 'trace')) {
      const id = value(trace, 'layer')
      const layer = b.layerName(id)
      const a = anchorOf(child(trace, 'from'), points)
      const z = anchorOf(child(trace, 'to'), points)
      if (!layer || !a || !z) continue
      b.add(
        layer,
        id!,
        'track',
        { t: 'line', pts: new Float64Array([a[0], -a[1], z[0], -z[1]]), w: number(trace, 'width', 0.25) },
        tags,
      )
    }
  }

  const rules = child(board, 'design_rule_check')
  const planes: { node: SNode; spec: PlaneSpec }[] = []
  for (const node of board.children) {
    if (node.name === 'polygon') b.polygon(node, IDENTITY, value(node, 'layer'))
    else if (node.name === 'circle') b.circle(node, IDENTITY, value(node, 'layer'))
    else if (node.name === 'stroke_text') b.text(node, boardLookup)
    else if (node.name === 'hole') b.hole(node, IDENTITY, false)
    else if (node.name === 'zone') b.zone(node, IDENTITY)
    else if (node.name === 'plane') {
      const layer = b.layerName(value(node, 'layer'))
      const vertices = children(node, 'vertex')
      if (!layer?.endsWith('.Cu') || vertices.length < 3) continue
      const pts = vertexPath(vertices)
      if (!isClosed(pts)) pts.push(pts[0], pts[1])
      const netId = value(node, 'net')
      const net = netId ? netIndex.get(netId) : undefined
      // Planes saved before LibrePCB 2 have one clearance for copper, the board edge and holes.
      const clearance = number(node, 'min_copper_clearance', number(node, 'min_clearance', 0.3))
      const optional = (name: string, fallback: number) => {
        const v = number(node, name, fallback)
        return v > 0 ? v : null
      }
      const minWidth = number(node, 'min_width', number(rules, 'min_copper_width', 0.2))
      const style = value(node, 'connect_style')
      planes.push({
        node,
        spec: {
          layer: b.table.get(layer, value(node, 'layer')),
          ...(net === undefined ? {} : { net }),
          outline: place(IDENTITY, pts),
          priority: number(node, 'priority'),
          key: node.args[0] ?? '',
          minWidth,
          clearance,
          boardClearance: optional('min_board_clearance', clearance),
          npthClearance: optional('min_npth_clearance', clearance),
          connect: style === 'thermal' || style === 'none' ? style : 'solid',
          thermalGap: number(node, 'thermal_gap', clearance),
          spokeWidth: number(node, 'thermal_spoke', minWidth),
          keepIslands: (value(node, 'keep_islands') ?? value(node, 'keep_orphans')) === 'true',
        },
      })
    }
  }
  if (planes.length) {
    const keepouts = b.keepouts.filter((k) => b.table.has(k.layer))
    const fills = fillPlanes(
      {
        items: b.items,
        holes: b.holes,
        outlines: b.outlines,
        cutouts: b.cutouts,
        keepouts: keepouts.map((k) => ({ layer: b.table.get(k.layer), ring: k.ring })),
        spokes: b.spokes,
      },
      planes.map((p) => p.spec),
    )
    let failed = 0
    planes.forEach(({ node, spec }, i) => {
      const tags = spec.net === undefined ? {} : { net: spec.net }
      const shapes = fills[i]
      if (shapes) {
        for (const shape of shapes) b.items.push({ layer: spec.layer, kind: 'zone', shape, ...tags })
        return
      }
      // Drawn on a layer of their own: an outline on the copper layer would join whatever it crosses.
      const name = b.table.layers[spec.layer].name
      b.add(
        `${name} planes`,
        `${value(node, 'layer')} plane outlines`,
        'graphic',
        {
          t: 'line',
          pts: spec.outline,
          w: 0.1,
        },
        tags,
      )
      failed++
    })
    if (failed)
      b.notes.push(
        `${plural(failed, 'copper plane', 'copper planes')} couldn't be filled and ${failed === 1 ? 'is' : 'are'} drawn as outlines on ${failed === 1 ? 'its' : 'their'} own layer.`,
      )
  }
  return b.build(boardName)
}

// ---- Schematics ----

class SheetBuilder {
  shapes: SchShape[] = []
  symbols: SchSymbol[] = []
  pins: SchPin[] = []

  add(shape: Shape, color: string, role: SchShape['role'], extra: Partial<SchShape> = {}) {
    this.shapes.push({ shape, color, role, ...extra })
  }

  style(id: string | undefined): [string, SchShape['role']] {
    return (id && SCHEMATIC_LAYERS[id]) || [SCHEMATIC_COLORS.fields, 'text']
  }

  polygon(node: SNode, m: Matrix, extra: Partial<SchShape> = {}) {
    const id = value(node, 'layer')
    if (!id || id.includes('hidden')) return
    const vertices = children(node, 'vertex')
    if (vertices.length < 2) return
    const [color, role] = this.style(id)
    const pts = vertexPath(vertices)
    const placed = place(m, pts)
    const w = number(node, 'width')
    const closed = isClosed(pts)
    if (closed && flag(node, 'fill')) this.add({ t: 'poly', rings: [placed] }, color, role, { ...extra, fill: color })
    else if (closed && flag(node, 'grab_area') && id === 'sym_outlines')
      this.add({ t: 'poly', rings: [placed] }, SCHEMATIC_COLORS.bodyFill, role, {
        ...extra,
        fill: SCHEMATIC_COLORS.bodyFill,
      })
    if (!(closed && flag(node, 'fill')) || w > 0) this.add({ t: 'line', pts: placed, w }, color, role, extra)
  }

  circle(node: SNode, m: Matrix, extra: Partial<SchShape> = {}) {
    const id = value(node, 'layer')
    if (!id || id.includes('hidden')) return
    const [color, role] = this.style(id)
    const r = number(node, 'diameter') / 2
    const w = number(node, 'width')
    const [x, y] = apply(m, ...point(node))
    if (flag(node, 'fill'))
      this.add({ t: 'circle', x, y: -y, r: r + w / 2, w: 0 }, color, role, { ...extra, fill: color })
    else {
      if (flag(node, 'grab_area') && id === 'sym_outlines')
        this.add({ t: 'circle', x, y: -y, r, w: 0 }, SCHEMATIC_COLORS.bodyFill, role, {
          ...extra,
          fill: SCHEMATIC_COLORS.bodyFill,
        })
      this.add({ t: 'circle', x, y: -y, r, w }, color, role, extra)
    }
  }

  text(
    text: string,
    id: string | undefined,
    m: Matrix,
    x: number,
    y: number,
    options: { height: number; angle: number; h: H; v: V; readable?: boolean },
    extra: Partial<SchShape> = {},
  ) {
    if (id?.includes('hidden')) return
    const [color, role] = this.style(id)
    const height = options.height * SCHEMATIC_TEXT_SCALE
    for (const pts of textLines(text, m, x, y, { readable: true, ...options, height, em: options.height }))
      this.add({ t: 'line', pts, w: height / 8 }, color, role, extra)
  }

  textNode(node: SNode, lookup: Lookup | null, m: Matrix = IDENTITY, extra: Partial<SchShape> = {}) {
    const [h, v] = align(node)
    const [x, y] = point(node)
    this.text(
      substitute(value(node, 'value') ?? '', lookup),
      value(node, 'layer'),
      m,
      x,
      y,
      {
        height: number(node, 'height', 2.5),
        angle: number(node, 'rotation'),
        h,
        v,
        readable: value(node, 'auto_rotate') !== 'false',
      },
      extra,
    )
  }

  // A pin's line runs from its connection point towards the symbol body; its name sits where the symbol puts it.
  pin(node: SNode, m: Matrix, name: string | null, numbers: string, extra: Partial<SchShape> = {}) {
    const local = multiply(m, at(node))
    const length = number(node, 'length')
    if (length > 0)
      this.add(
        { t: 'line', pts: place(local, [0, 0, length, 0]), w: PIN_LINE_WIDTH },
        SCHEMATIC_COLORS.pin,
        'pin',
        extra,
      )
    if (name) {
      const legacy = !child(node, 'name_position')
      const [nx, ny] = legacy ? [length + LEGACY_PIN_NAME_GAP, 0] : point(node, 'name_position')
      const [h, v] = align(node, 'name_align', ['left', 'center'])
      this.text(
        name,
        'sym_pin_names',
        local,
        nx,
        ny,
        { height: number(node, 'name_height', 2.5), angle: number(node, 'name_rotation'), h, v },
        extra,
      )
    }
    if (numbers && length > 0)
      this.text(
        numbers,
        'sym_pin_numbers',
        local,
        length / 2,
        0.3,
        { height: 1, angle: 0, h: 'center', v: 'bottom' },
        extra,
      )
    return apply(local, 0, 0)
  }

  build(name: string, path: string): Sheet {
    const bounds = emptyBounds()
    for (const s of this.shapes) shapeBounds(s.shape, bounds)
    for (const s of this.symbols) if (!hasArea(s.bbox)) s.bbox = { minX: 0, minY: 0, maxX: 0, maxY: 0 }
    return {
      name,
      parent: -1,
      path,
      file: path,
      paper: null,
      shapes: this.shapes,
      symbols: this.symbols,
      pins: this.pins,
      links: [],
      bounds,
    }
  }
}

function padNumbers(part: CircuitPart | undefined) {
  const names = new Map<string, string>()
  for (const p of children(part?.package, 'pad')) names.set(p.args[0], value(p, 'name') ?? '')
  const bySignal = new Map<string, string[]>()
  for (const p of children(part?.device, 'pad')) {
    const signal = value(p, 'signal')
    const name = names.get(p.args[0])
    if (!signal || signal === 'none' || !name) continue
    bySignal.set(signal, [...(bySignal.get(signal) ?? []), name])
  }
  return bySignal
}

function readSchematic(
  sheet: SNode,
  path: string,
  index: number,
  count: number,
  parts: Map<string, CircuitPart>,
  netIndex: Map<string, number>,
  nets: string[],
  project: Record<string, string>,
  library: Library,
): Sheet {
  const b = new SheetBuilder()
  const sheetName = value(sheet, 'name') ?? `Sheet ${index + 1}`
  const sheetLookup = chain(
    { SHEET: sheetName, PAGE: String(index + 1), PAGES: String(count), PAGE_X_OF_Y: `Page ${index + 1} of ${count}` },
    project,
  )
  const points = new Map<string, [number, number]>()

  for (const symbol of children(sheet, 'symbol')) {
    const part = parts.get(value(symbol, 'component') ?? '')
    const variant =
      children(part?.component, 'variant').find((v) => v.args[0] === value(part?.node, 'lib_variant')) ??
      child(part?.component, 'variant')
    const gate = children(variant, 'gate').find((g) => g.args[0] === value(symbol, 'lib_gate'))
    const lib = library.get('sym', value(gate, 'symbol'))
    const m = at(symbol, flag(symbol, 'mirror'))
    const suffix = value(gate, 'suffix') ?? ''
    const name = `${part?.name ?? ''}${suffix}`
    const lookup = chain({ NAME: name }, part?.lookup ?? {}, sheetLookup)
    const signals = new Map(children(part?.component, 'signal').map((s) => [s.args[0], value(s, 'name') ?? '']))
    const gatePins = new Map(children(gate, 'pin').map((p) => [p.args[0], p]))
    const pads = padNumbers(part)
    const index = b.symbols.length
    const first = b.shapes.length
    const extra = { part: index }
    b.symbols.push({ ref: name, value: part?.value || undefined, bbox: emptyBounds(), props: part?.attributes ?? [] })
    for (const node of lib?.children ?? []) {
      if (node.name === 'polygon') b.polygon(node, m, extra)
      else if (node.name === 'circle') b.circle(node, m, extra)
      else if (node.name === 'pin') {
        const mapping = gatePins.get(node.args[0])
        const signal = value(mapping, 'signal')
        const shown = value(mapping, 'text') ?? 'pin'
        const pinName = value(node, 'name') ?? ''
        const label =
          shown === 'none' ? null : shown === 'signal' && signal && signal !== 'none' ? signals.get(signal) : pinName
        const numbers = signal ? (pads.get(signal) ?? []).join(',') : ''
        const [px, py] = b.pin(node, m, label ?? null, numbers, extra)
        points.set(`${symbol.args[0]}/${node.args[0]}`, [px, py])
        const netId = signal ? part?.signals.get(signal) : undefined
        const net = netId ? netIndex.get(netId) : undefined
        b.pins.push({
          part: index,
          number: numbers || pinName,
          name: pinName,
          x: px,
          y: -py,
          ...(net === undefined ? {} : { net }),
        })
      }
    }
    const texts = children(symbol, 'text')
    if (texts.length) for (const text of texts) b.textNode(text, lookup, IDENTITY, extra)
    else for (const text of children(lib, 'text')) b.textNode(text, lookup, m, extra)
    const bbox = emptyBounds()
    for (let i = first; i < b.shapes.length; i++) shapeBounds(b.shapes[i].shape, bbox)
    b.symbols[index].bbox = bbox
  }

  for (const segment of children(sheet, 'netsegment')) {
    const netId = value(segment, 'net') ?? ''
    const net = netIndex.get(netId)
    const netName = net === undefined ? '' : nets[net]
    const extra: Partial<SchShape> = net === undefined ? {} : { net }
    const links = new Map<string, number>()
    for (const j of children(segment, 'junction')) points.set(j.args[0], point(j))
    for (const l of children(segment, 'line')) {
      const from = child(l, 'from')
      const to = child(l, 'to')
      for (const end of [from, to]) {
        const id = value(end, 'junction')
        if (id) links.set(id, (links.get(id) ?? 0) + 1)
      }
      const a = anchorOf(from, points)
      const z = anchorOf(to, points)
      if (!a || !z) continue
      b.add(
        { t: 'line', pts: new Float64Array([a[0], -a[1], z[0], -z[1]]), w: number(l, 'width', NET_LINE_WIDTH) },
        SCHEMATIC_COLORS.wire,
        'wire',
        extra,
      )
    }
    for (const [id, n] of links) {
      const p = points.get(id)
      if (n >= 3 && p)
        b.add({ t: 'circle', x: p[0], y: -p[1], r: JUNCTION_RADIUS, w: 0 }, SCHEMATIC_COLORS.junction, 'junction', {
          ...extra,
          fill: SCHEMATIC_COLORS.junction,
        })
    }
    for (const l of children(segment, 'label')) {
      const [x, y] = point(l)
      const mirror = flag(l, 'mirror')
      b.text(
        netName,
        'sch_net_labels',
        IDENTITY,
        x,
        y,
        { height: NET_LABEL_HEIGHT, angle: number(l, 'rotation'), h: mirror ? 'right' : 'left', v: 'bottom' },
        extra,
      )
    }
  }

  for (const node of sheet.children) {
    if (node.name === 'polygon') b.polygon(node, IDENTITY)
    else if (node.name === 'circle') b.circle(node, IDENTITY)
    else if (node.name === 'text') b.textNode(node, sheetLookup)
  }
  return b.build(sheetName, path)
}

// ---- Entry points ----

function listed(files: Map<string, string>, index: string, tag: string, pattern: RegExp) {
  const text = files.get(index)
  const paths = text
    ? children(parseSexpr(text).children[0], tag).map((node) => node.args[0])
    : [...files.keys()].filter((p) => pattern.test(p)).sort()
  return paths
    .filter((p) => files.has(p))
    .slice(0, MAX_FILES_PER_KIND)
    .flatMap((path) => {
      const node = parseSexpr(files.get(path)!).children[0]
      return node ? [{ path, node }] : []
    })
}

// File names are relative to the project's root folder. `board` picks which board to read, by its board.lp path.
export function readLibrePcbProject(files: Map<string, string>, title: string, board?: string): Design {
  const library = new Library(files)
  const metadata = files.get('project/metadata.lp')
  const meta = metadata ? parseSexpr(metadata).children[0] : undefined
  const name = value(meta, 'name') ?? title
  const project: Record<string, string> = {
    PROJECT: name,
    AUTHOR: value(meta, 'author') ?? '',
    VERSION: value(meta, 'version') ?? '',
    ...attributes(meta),
  }
  const circuitText = files.get('circuit/circuit.lp')
  const circuit = circuitText ? parseSexpr(circuitText).children[0] : undefined
  const nets: string[] = []
  const netIndex = new Map<string, number>()
  for (const net of children(circuit, 'net')) {
    netIndex.set(net.args[0], nets.length)
    nets.push(value(net, 'name') ?? '')
  }
  const parts = circuitParts(circuit, library, project)
  const schematics = listed(files, 'schematics/schematics.lp', 'schematic', /^schematics\/[^/]+\/schematic\.lp$/)
  const boards = listed(files, 'boards/boards.lp', 'board', /^boards\/[^/]+\/board\.lp$/)
  if (schematics.length === 0 && boards.length === 0)
    throw new Error('This LibrePCB project has no schematics or boards in it.')

  const chosen = boards.find((b) => b.path === board) ?? boards[0]
  const design: Design = {
    board: chosen ? readBoard(chosen.node, parts, nets, netIndex, project, library) : null,
    schematic: schematics.length
      ? {
          title: name,
          sheets: schematics.map(({ node, path }, i) =>
            readSchematic(node, path, i, schematics.length, parts, netIndex, nets, project, library),
          ),
          nets,
          notes: [],
        }
      : null,
  }
  if (library.missing > 0) {
    const note = `${plural(library.missing, 'library element is', 'library elements are')} missing from the project's library folder, so some parts are not drawn.`
    ;(design.board?.notes ?? design.schematic?.notes)?.unshift(note)
  }
  return design
}

// A symbol or package on its own: a symbol is one schematic sheet, a package's footprints sit side by side on one board.
export function readLibrePcbElement(text: string): Design {
  const root = parseSexpr(text).children[0]
  const name = value(root, 'name') ?? ''
  if (root?.name === 'librepcb_symbol') {
    const b = new SheetBuilder()
    for (const node of root.children) {
      if (node.name === 'polygon') b.polygon(node, IDENTITY)
      else if (node.name === 'circle') b.circle(node, IDENTITY)
      else if (node.name === 'text') b.textNode(node, null)
      else if (node.name === 'pin') b.pin(node, IDENTITY, value(node, 'name') ?? '', '')
    }
    const bbox = emptyBounds()
    for (const shape of b.shapes) shapeBounds(shape.shape, bbox)
    b.symbols.push({ ref: name, bbox, props: [] })
    const schematic: Schematic = { title: name, sheets: [b.build(name || 'Symbol', '')], nets: [], notes: [] }
    return { board: null, schematic }
  }
  if (root?.name === 'librepcb_package') {
    const b = new BoardBuilder({ name: '', args: [], children: [] }, [], new Map())
    const names = new Map(children(root, 'pad').map((p) => [p.args[0], value(p, 'name') ?? '']))
    let offset = 0
    for (const footprint of children(root, 'footprint')) {
      const firstItem = b.items.length
      const firstHole = b.holes.length
      const index = b.parts.length
      b.parts.push({ ref: value(footprint, 'name') || name, footprint: name, side: 'top', x: 0, y: 0, rotation: 0 })
      const owner: PadOwner = { part: index, flipped: false, names, nets: new Map() }
      const tags = { part: index }
      for (const node of footprint.children) {
        if (node.name === 'pad') b.pad(node, IDENTITY, owner)
        else if (node.name === 'polygon') b.polygon(node, IDENTITY, value(node, 'layer'), tags)
        else if (node.name === 'circle') b.circle(node, IDENTITY, value(node, 'layer'), tags)
        else if (node.name === 'stroke_text') b.text(node, null, tags)
        else if (node.name === 'hole') b.hole(node, IDENTITY, false, { part: index })
      }
      // Each footprint after the first moves right of the one before it.
      const bbox = itemBounds(b.items, firstItem, b.holes, firstHole)
      if (hasArea(bbox)) {
        const dx = offset - bbox.minX
        if (index > 0) shift(b.items, firstItem, b.holes, firstHole, dx)
        offset = bbox.maxX + (index > 0 ? dx : 0) + FOOTPRINT_GAP
        b.parts[index].x = index > 0 ? dx : 0
        b.parts[index].bbox = itemBounds(b.items, firstItem, b.holes, firstHole)
      }
    }
    if (b.parts.length === 0) throw new Error('This LibrePCB package has no footprints.')
    return { board: b.build(name), schematic: null }
  }
  throw new Error('This LibrePCB file has nothing the viewer can draw.')
}

function shift(items: Item[], fromItem: number, holes: Hole[], fromHole: number, dx: number) {
  for (let i = fromItem; i < items.length; i++) {
    const s = items[i].shape
    if (s.t === 'circle') s.x += dx
    else for (const pts of s.t === 'line' ? [s.pts] : s.rings) for (let k = 0; k < pts.length; k += 2) pts[k] += dx
  }
  for (let i = fromHole; i < holes.length; i++) {
    holes[i].x += dx
    if (holes[i].x2 !== undefined) holes[i].x2! += dx
  }
}

export function readLibrePcb(files: { name: string; text: string }[], title: string, board?: string): Design {
  const map = new Map(files.map((f) => [f.name, f.text]))
  if (map.has('circuit/circuit.lp') || [...map.keys()].some((k) => /^(boards|schematics)\//.test(k)))
    return readLibrePcbProject(map, title, board)
  const only = files[0]
  if (!only) throw new Error('This LibrePCB file has nothing the viewer can draw.')
  return readLibrePcbElement(only.text)
}
