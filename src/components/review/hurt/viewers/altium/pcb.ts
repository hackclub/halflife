import type { Cfb } from '../../core/cfb'
import { bool, num, openAltium, parseProps, pcbLength, readLengthPrefixed, type Point, type Props } from './records'

// A PcbDoc's primitives as Altium stores them: mils, y pointing up, layers by Altium's own names (TOP, MID1, PLANE2,
// BOTTOM, TOPOVERLAY, MECHANICAL13…), and net, component and polygon as indexes into their tables (-1 for none).

interface Owned {
  layer: string
  net: number
  component: number
  polygon: number
  keepout: boolean
}
export interface PcbTrack extends Owned {
  x1: number
  y1: number
  x2: number
  y2: number
  width: number
}
export interface PcbArc extends Owned {
  cx: number
  cy: number
  r: number
  start: number
  end: number
  width: number
}
export interface PcbVia {
  x: number
  y: number
  diameter: number
  hole: number
  net: number
  from: string
  to: string
  // A side without tenting has a mask opening: the via's diameter (or its hole's, when fromHole) grown by maskExpansion,
  // or the rule's expansion when that is undefined.
  tentTop: boolean
  tentBottom: boolean
  maskExpansion?: number
  maskFromHole?: boolean
}
export type PadShape = 'round' | 'rect' | 'octagon' | 'roundrect'
export interface PadLayerShape {
  sx: number
  sy: number
  shape: PadShape
  // Corner radius as a fraction of the smaller side, for rounded rectangles.
  corner: number
}
export type MaskMode = 'none' | 'rule' | 'manual'
export interface PcbPad {
  layer: string
  net: number
  component: number
  name: string
  x: number
  y: number
  rotation: number
  top: PadLayerShape
  mid: PadLayerShape
  bottom: PadLayerShape
  hole: number
  holeShape: 'round' | 'square' | 'slot'
  slotLength: number
  slotRotation: number
  holeDx: number
  holeDy: number
  plated: boolean
  pasteMode: MaskMode
  paste: number
  maskMode: MaskMode
  mask: number
  tentTop: boolean
  tentBottom: boolean
}
export interface PcbFill extends Owned {
  x1: number
  y1: number
  x2: number
  y2: number
  rotation: number
}
export type RegionKind = 'copper' | 'pour' | 'pour-cutout' | 'outline' | 'cavity' | 'board-cutout'
export interface PcbRegion extends Owned {
  kind: RegionKind
  outline: Point[]
  holes: Point[][]
}
export interface PcbText {
  layer: string
  x: number
  y: number
  height: number
  strokeWidth: number
  rotation: number
  text: string
  mirrored: boolean
  trueType: boolean
  font: string
  component: number
  isComment: boolean
  isDesignator: boolean
  // A frame: text laid out inside a width x height box whose bottom left is (x, y), justified by `justify` (1-9:
  // left top, left centre, left bottom, centre top… right bottom), inset by `margin`.
  frame?: { width: number; height: number; justify: number; margin: number }
  // Text knocked out of a filled box, grown by `margin` around the text (or filling its frame).
  inverted?: { margin: number }
}
export interface PcbComponent {
  index: number
  // The schematic's designator, and the board's own when they differ (a part in a channel, or annotated on the board).
  designator: string
  physical?: string
  // The schematic part's sheet: the top sheet's name, then the sheet symbols' names down to it.
  path: string
  footprint: string
  libReference: string
  description: string
  comment: string
  layer: string
  x: number
  y: number
  rotation: number
  nameOn: boolean
  commentOn: boolean
}
export interface PcbPolygon {
  layer: string
  net: number
  shelved: boolean
  // A region of an internal plane, with its outline; the plane is that net's copper there.
  split?: Point[]
}
// How a plane joins a same-net hole: directly, through a thermal relief (an air gap ring `gap` wide, `expansion` out
// from the hole, crossed by `entries` spokes `conductor` wide), or not at all.
export interface PlaneConnect {
  style: 'direct' | 'relief' | 'none'
  expansion: number
  gap: number
  conductor: number
  entries: number
}
export interface PcbModel {
  kind: 'pcb'
  // Saved as text rather than binary, as EasyEDA's exports are.
  ascii: boolean
  outline: Point[]
  // Board6's layer table: Altium layer id to its name and the next layer down the stack, and the plane nets.
  layerNames: Record<number, string>
  layerNext: Record<number, number>
  planeNets: Record<number, string>
  planePullback: Record<number, number>
  rules: {
    planeClearance: number
    mask: number
    paste: number
    planeConnect: { pads: PlaneConnect; vias: PlaneConnect }
  }
  tracks: PcbTrack[]
  arcs: PcbArc[]
  vias: PcbVia[]
  pads: PcbPad[]
  fills: PcbFill[]
  regions: PcbRegion[]
  texts: PcbText[]
  components: PcbComponent[]
  polygons: PcbPolygon[]
  nets: string[]
  warnings: string[]
}

export const LAYER_IDS: Record<number, string> = {
  1: 'TOP',
  32: 'BOTTOM',
  33: 'TOPOVERLAY',
  34: 'BOTTOMOVERLAY',
  35: 'TOPPASTE',
  36: 'BOTTOMPASTE',
  37: 'TOPSOLDER',
  38: 'BOTTOMSOLDER',
  55: 'DRILLGUIDE',
  56: 'KEEPOUT',
  73: 'DRILLDRAWING',
  74: 'MULTILAYER',
}
for (let i = 2; i <= 31; i++) LAYER_IDS[i] = `MID${i - 1}`
for (let i = 39; i <= 54; i++) LAYER_IDS[i] = `PLANE${i - 38}`
for (let i = 57; i <= 72; i++) LAYER_IDS[i] = `MECHANICAL${i - 56}`
// Mechanical layers past 16 exist only as V7 ids; they're numbered 1000 + n here.
export const MECHANICAL_V7 = 1000
for (let n = 17; n <= 1024; n++) LAYER_IDS[MECHANICAL_V7 + n] = `MECHANICAL${n}`
export const LAYER_ID_OF = Object.fromEntries(Object.entries(LAYER_IDS).map(([id, name]) => [name, Number(id)]))
const layerName = (id: number) => LAYER_IDS[id] ?? `LAYER${id}`

const UNIT = 10000
const NONE = 0xffff
const POINT_LIMIT = 2_000_000
const DIRECT: PlaneConnect = { style: 'direct', expansion: 20, gap: 10, conductor: 10, entries: 4 }
const defaultRules = (): PcbModel['rules'] => ({
  planeClearance: 20,
  mask: 4,
  paste: 0,
  planeConnect: { pads: DIRECT, vias: DIRECT },
})
// Altium's newer layer ids, in which mechanical layer n is 0x01020000 + n; older ids stop at mechanical 16.
const V7_MECHANICAL = 0x01020000
// Pad size-and-shape subrecord: inner sizes (29 x 2 x 4), inner shapes (29), 1, hole shape (1), slot size (4),
// slot rotation (8), hole offsets (32 x 2 x 4), 1, then 32 alternative shapes and 32 corner radius percentages.
const SIZE_AND_SHAPE_LENGTH = 596
const HOLE_SHAPE_OFFSET = 262
const HOLE_OFFSETS = 275
const ALT_SHAPE_OFFSET = 532
const ALT_ROUNDRECT = 9
const ANSI = new TextDecoder('windows-1252')
const UTF16 = new TextDecoder('utf-16le')

class Reader {
  readonly view: DataView
  o = 0
  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }
  get left() {
    return this.bytes.length - this.o
  }
  u8() {
    if (this.o >= this.bytes.length) throw new RangeError('Record ended early.')
    return this.bytes[this.o++]
  }
  u16() {
    const v = this.view.getUint16(this.o, true)
    this.o += 2
    return v
  }
  u32() {
    const v = this.view.getUint32(this.o, true)
    this.o += 4
    return v
  }
  i32At(at: number) {
    return this.view.getInt32(at, true)
  }
  f64() {
    const v = this.view.getFloat64(this.o, true)
    this.o += 8
    return v
  }
  mil() {
    const v = this.view.getInt32(this.o, true)
    this.o += 4
    return v / UNIT
  }
  skip(n: number) {
    this.o += n
  }
  shortString() {
    const n = this.u8()
    const s = ANSI.decode(this.bytes.subarray(this.o, this.o + n))
    this.o += n
    return s
  }
  props() {
    const n = this.u32()
    if (n > this.left) throw new RangeError('Record ended early.')
    const p = parseProps(this.bytes.subarray(this.o, this.o + n))
    this.o += n
    return p
  }
  sub() {
    const n = this.u32()
    if (n > this.left) throw new RangeError('Record ended early.')
    const r = new Reader(this.bytes.subarray(this.o, this.o + n))
    this.o += n
    return r
  }
}

function eachRecord(
  stream: Uint8Array | null,
  expected: number,
  read: (r: Reader) => void,
  model: PcbModel,
  label: string,
) {
  if (!stream?.length) return
  const r = new Reader(stream)
  while (r.left > 5) {
    if (r.u8() !== expected) return void model.warnings.push(`${label} has a record type the viewer does not know.`)
    try {
      read(r)
    } catch {
      return void model.warnings.push(`${label} has a damaged record, so the rest of it was skipped.`)
    }
  }
}

// An outline of straight edges and arcs: each vertex starts an edge, and KINDn = 1 makes that edge an arc about
// (CXn, CYn).
export function vertexOutline(props: Props): Point[] {
  const out: Point[] = []
  for (let i = 0; props.has(`VX${i}`) && i < 100000; i++) {
    const x = pcbLength(props, `VX${i}`)
    const y = pcbLength(props, `VY${i}`)
    out.push({ x, y })
    if (num(props, `KIND${i}`) !== 1 || !props.has(`CX${i}`)) continue
    const cx = pcbLength(props, `CX${i}`)
    const cy = pcbLength(props, `CY${i}`)
    const radius = props.get(`R${i}`) ?? ''
    const r =
      /^[\d.]+$/.test(radius) && /mil$/i.test(props.get(`CX${i}`) ?? '') ? Number(radius) : pcbLength(props, `R${i}`)
    arcBetween(out, cx, cy, r, num(props, `SA${i}`), num(props, `EA${i}`), { x, y })
  }
  return out
}

// Appends the inner points of the arc from whichever end lies at `from` to the other end.
function arcBetween(out: Point[], cx: number, cy: number, r: number, sa: number, ea: number, from: Point) {
  const at = (deg: number) => ({
    x: cx + r * Math.cos((deg * Math.PI) / 180),
    y: cy + r * Math.sin((deg * Math.PI) / 180),
  })
  const distance = (p: Point) => Math.hypot(p.x - from.x, p.y - from.y)
  let sweep = ea - sa
  if (sweep <= 0) sweep += 360
  let start = sa
  if (distance(at(sa)) > distance(at(ea))) {
    start = ea
    sweep = -sweep
  }
  if (Math.abs(sweep) < 1e-6 || !(r > 0)) return
  const steps = Math.max(4, Math.ceil(Math.abs(sweep) / 6))
  for (let k = 1; k < steps; k++) out.push(at(start + (sweep * k) / steps))
}

function emptyModel(): PcbModel {
  return {
    kind: 'pcb',
    ascii: false,
    outline: [],
    layerNames: {},
    layerNext: {},
    planeNets: {},
    planePullback: {},
    rules: defaultRules(),
    tracks: [],
    arcs: [],
    vias: [],
    pads: [],
    fills: [],
    regions: [],
    texts: [],
    components: [],
    polygons: [],
    nets: [],
    warnings: [],
  }
}

function readBoard(m: PcbModel, board: Props) {
  m.outline = vertexOutline(board)
  for (const [key, value] of board) {
    const layer = /^LAYER(\d+)(NAME|NEXT)$/.exec(key)
    if (layer) {
      if (layer[2] === 'NAME') m.layerNames[Number(layer[1])] = value
      else m.layerNext[Number(layer[1])] = Number(value)
      continue
    }
    const v7 = /^LAYERV7_(\d+)NAME$/.exec(key)
    if (v7) m.layerNames[MECHANICAL_V7 + 17 + Number(v7[1])] = value
    const plane = /^PLANE(\d+)NETNAME$/.exec(key)
    if (plane) m.planeNets[Number(plane[1]) + 38] = value
    const pullback = /^PLANE(\d+)PULLBACK$/.exec(key)
    if (pullback) {
      const target = LAYER_ID_OF[(board.get(`${key}.LAYER`) ?? `PLANE${pullback[1]}`).toUpperCase()]
      if (target) m.planePullback[target] = pcbLength(board, key)
    }
  }
}

function readRules(m: PcbModel, rules: Props[]) {
  const pick = (kind: string) =>
    rules
      .filter((r) => r.get('RULEKIND') === kind && (!r.has('ENABLED') || bool(r, 'ENABLED')))
      .sort(
        (a, b) =>
          Number(b.get('SCOPE1EXPRESSION') === 'All') - Number(a.get('SCOPE1EXPRESSION') === 'All') ||
          num(b, 'PRIORITY') - num(a, 'PRIORITY'),
      )[0]
  const clearance = pick('PlaneClearance')
  if (clearance?.has('CLEARANCE')) m.rules.planeClearance = pcbLength(clearance, 'CLEARANCE')
  const mask = pick('SolderMaskExpansion')
  if (mask?.has('EXPANSION')) m.rules.mask = pcbLength(mask, 'EXPANSION')
  const paste = pick('PasteMaskExpansion')
  if (paste?.has('EXPANSION')) m.rules.paste = pcbLength(paste, 'EXPANSION')

  // Plane connections: the first enabled rule by priority whose scope covers all pads, or all vias.
  const connects = rules
    .filter((r) => r.get('RULEKIND') === 'PlaneConnect' && (!r.has('ENABLED') || bool(r, 'ENABLED')))
    .sort((a, b) => num(a, 'PRIORITY') - num(b, 'PRIORITY'))
  const covers = (r: Props, what: RegExp) =>
    [r.get('SCOPE1EXPRESSION') ?? 'All', r.get('SCOPE2EXPRESSION') ?? 'All'].every(
      (e) => e.trim() === 'All' || what.test(e.trim()),
    )
  const connect = (r: Props | undefined): PlaneConnect => {
    if (!r) return DIRECT
    const style = (r.get('PLANECONNECTSTYLE') ?? 'Direct').toLowerCase()
    return {
      style: style === 'relief' ? 'relief' : style === 'noconnect' ? 'none' : 'direct',
      expansion: pcbLength(r, 'RELIEFEXPANSION', 20),
      gap: pcbLength(r, 'RELIEFAIRGAP', 10),
      conductor: pcbLength(r, 'RELIEFCONDUCTORWIDTH', 10),
      entries: num(r, 'RELIEFENTRIES', 4) === 2 ? 2 : 4,
    }
  }
  m.rules.planeConnect = {
    pads: connect(connects.find((r) => covers(r, /^(IsPad|InPadClass\('All Pads'\))$/i))),
    vias: connect(connects.find((r) => covers(r, /^IsVia$/i))),
  }
}

function readRuleRecords(stream: Uint8Array | null) {
  const out: Props[] = []
  if (!stream) return out
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
  for (let o = 0; o + 6 <= stream.length && out.length < 10000; ) {
    const n = view.getUint32(o + 2, true)
    out.push(parseProps(stream.subarray(o + 6, Math.min(stream.length, o + 6 + n))))
    o += 6 + n
  }
  return out
}

function component(p: Props, index: number): PcbComponent {
  return {
    index,
    designator: p.get('SOURCEDESIGNATOR') ?? '',
    path: p.get('SOURCEHIERARCHICALPATH') ?? '',
    footprint: p.get('PATTERN') ?? '',
    libReference: p.get('SOURCELIBREFERENCE') ?? '',
    description: p.get('SOURCEDESCRIPTION') ?? '',
    comment: '',
    layer: (p.get('LAYER') ?? 'TOP').toUpperCase(),
    x: pcbLength(p, 'X'),
    y: pcbLength(p, 'Y'),
    rotation: num(p, 'ROTATION'),
    nameOn: bool(p, 'NAMEON'),
    commentOn: bool(p, 'COMMENTON'),
  }
}

const index = (v: number) => (v === NONE ? -1 : v)

// A primitive's V7 layer id at `at`, when it names a mechanical layer past 16 (the old one-byte id can't).
function v7Layer(s: Reader, at: number, layer: string) {
  if (s.bytes.length < at + 4) return layer
  const id = s.view.getUint32(at, true)
  return id > V7_MECHANICAL + 16 && id <= V7_MECHANICAL + 1024 ? `MECHANICAL${id - V7_MECHANICAL}` : layer
}

function header(s: Reader): Owned {
  const layer = layerName(s.u8())
  s.skip(1)
  const keepout = s.u8() === 2
  const net = index(s.u16())
  const polygon = index(s.u16())
  const component = index(s.u16())
  s.skip(4)
  return { layer, net, component, polygon, keepout }
}

function padShape(id: number): PadShape {
  return id === 2 ? 'rect' : id === 3 ? 'octagon' : 'round'
}

function maskMode(id: number | string): MaskMode {
  if (typeof id === 'string') return /^manual/i.test(id) ? 'manual' : /^none/i.test(id) ? 'none' : 'rule'
  return id === 2 ? 'manual' : id === 0 ? 'none' : 'rule'
}

function readPad(r: Reader): PcbPad {
  const nameRecord = r.sub()
  const name = nameRecord.bytes.length ? nameRecord.shortString() : ''
  r.sub()
  r.sub()
  r.sub()
  const s = r.sub()
  const flags = s.bytes[1] ?? 0
  const { layer, net, component } = header(s)
  const x = s.mil()
  const y = s.mil()
  const size = () => ({ sx: s.mil(), sy: s.mil() })
  const topSize = size()
  const midSize = size()
  const bottomSize = size()
  const hole = s.mil()
  const topShape = padShape(s.u8())
  const midShape = padShape(s.u8())
  const bottomShape = padShape(s.u8())
  const rotation = s.f64()
  const plated = s.u8() !== 0
  s.skip(1)
  s.skip(1)
  let pasteMode: MaskMode = 'rule'
  let maskModeValue: MaskMode = 'rule'
  let paste = 0
  let mask = 0
  if (s.left >= 23 + 8 + 7 + 2) {
    s.skip(23)
    paste = s.mil()
    mask = s.mil()
    s.skip(7)
    pasteMode = maskMode(s.u8())
    maskModeValue = maskMode(s.u8())
  }
  const pad: PcbPad = {
    layer,
    net,
    component,
    name,
    x,
    y,
    rotation,
    top: { ...topSize, shape: topShape, corner: 0 },
    mid: { ...midSize, shape: midShape, corner: 0 },
    bottom: { ...bottomSize, shape: bottomShape, corner: 0 },
    hole,
    holeShape: 'round',
    slotLength: 0,
    slotRotation: 0,
    holeDx: 0,
    holeDy: 0,
    plated,
    pasteMode,
    paste,
    maskMode: maskModeValue,
    mask,
    tentTop: (flags & 0x20) !== 0,
    tentBottom: (flags & 0x40) !== 0,
  }
  if (r.left >= 4) {
    const extra = r.sub()
    const b = extra.bytes
    if (b.length >= SIZE_AND_SHAPE_LENGTH) {
      const holeShape = b[HOLE_SHAPE_OFFSET]
      pad.holeShape = holeShape === 2 ? 'slot' : holeShape === 1 ? 'square' : 'round'
      pad.slotLength = extra.i32At(HOLE_SHAPE_OFFSET + 1) / UNIT
      pad.slotRotation = extra.view.getFloat64(HOLE_SHAPE_OFFSET + 5, true)
      pad.holeDx = extra.i32At(HOLE_OFFSETS) / UNIT
      pad.holeDy = extra.i32At(HOLE_OFFSETS + 32 * 4) / UNIT
      const corner = (slot: number, into: PadLayerShape) => {
        if (b[ALT_SHAPE_OFFSET + slot] !== ALT_ROUNDRECT) return
        into.shape = 'roundrect'
        into.corner = Math.min(100, b[ALT_SHAPE_OFFSET + 32 + slot]) / 200
      }
      corner(0, pad.top)
      corner(1, pad.mid)
      corner(31, pad.bottom)
    }
  }
  return pad
}

function readRegions(m: PcbModel, stream: Uint8Array | null, label: string, extended: boolean) {
  eachRecord(
    stream,
    11,
    (r) => {
      const s = r.sub()
      const owned = header(s)
      s.skip(1)
      const holeCount = s.u16()
      s.skip(2)
      const props = s.props()
      const v7 = /^MECHANICAL(\d+)$/i.exec(props.get('V7_LAYER') ?? '')
      if (v7 && Number(v7[1]) > 16) owned.layer = `MECHANICAL${Number(v7[1])}`
      const ring = (count: number, ext: boolean) => {
        const pts: Point[] = []
        for (let i = 0; i < count && s.left > 0; i++) {
          if (!ext) {
            pts.push({ x: s.f64() / UNIT, y: s.f64() / UNIT })
            continue
          }
          const round = s.u8() !== 0
          const at = { x: s.mil(), y: s.mil() }
          const cx = s.mil()
          const cy = s.mil()
          const radius = s.mil()
          const a1 = s.f64()
          const a2 = s.f64()
          if (!round) {
            pts.push(at)
            continue
          }
          const start = pts.length
          const from = (deg: number) => ({
            x: cx + radius * Math.cos((deg * Math.PI) / 180),
            y: cy + radius * Math.sin((deg * Math.PI) / 180),
          })
          const near =
            Math.hypot(from(a1).x - at.x, from(a1).y - at.y) <= Math.hypot(from(a2).x - at.x, from(a2).y - at.y)
          pts.push(near ? from(a1) : from(a2))
          arcBetween(pts, cx, cy, radius, a1, a2, pts[start])
          pts.push(near ? from(a2) : from(a1))
        }
        return pts
      }
      const outline = ring(extended ? s.u32() + 1 : s.u32(), extended)
      const holes: Point[][] = []
      for (let i = 0; i < holeCount && s.left >= 4; i++) holes.push(ring(s.u32(), false))
      m.regions.push({ ...owned, kind: regionKind(props, owned.polygon), outline, holes })
    },
    m,
    label,
  )
}

function regionKind(props: Props, polygon: number): RegionKind {
  if (bool(props, 'ISBOARDCUTOUT')) return 'board-cutout'
  switch (num(props, 'KIND')) {
    case 1:
      return 'pour-cutout'
    case 2:
      return 'outline'
    case 3:
    case 4:
      return 'cavity'
    case 5:
      return 'board-cutout'
    default:
      return polygon >= 0 ? 'pour' : 'copper'
  }
}

function readBinary(file: Cfb): PcbModel {
  const m = emptyModel()
  const data = (name: string) => file.read(`${name}/Data`)

  const board = readLengthPrefixed(data('Board6'))
  if (board[0]) readBoard(m, board[0])
  readRules(m, readRuleRecords(data('Rules6')))
  m.nets = readLengthPrefixed(data('Nets6')).map((p) => p.get('NAME') ?? '')
  m.components = readLengthPrefixed(data('Components6')).map(component)
  m.polygons = readLengthPrefixed(data('Polygons6')).map(polygon)
  const wideStrings = readWideStrings(data('WideStrings6'))

  eachRecord(
    data('Tracks6'),
    4,
    (r) => {
      const s = r.sub()
      const h = header(s)
      m.tracks.push({
        ...h,
        layer: v7Layer(s, 41, h.layer),
        x1: s.mil(),
        y1: s.mil(),
        x2: s.mil(),
        y2: s.mil(),
        width: s.mil(),
      })
    },
    m,
    'Tracks6',
  )
  eachRecord(
    data('Arcs6'),
    1,
    (r) => {
      const s = r.sub()
      const h = header(s)
      m.arcs.push({
        ...h,
        layer: v7Layer(s, 52, h.layer),
        cx: s.mil(),
        cy: s.mil(),
        r: s.mil(),
        start: s.f64(),
        end: s.f64(),
        width: s.mil(),
      })
    },
    m,
    'Arcs6',
  )
  eachRecord(
    data('Vias6'),
    3,
    (r) => {
      const s = r.sub()
      const flags = s.bytes[1]
      s.skip(3)
      const net = index(s.u16())
      s.skip(8)
      const x = s.mil()
      const y = s.mil()
      const diameter = s.mil()
      const hole = s.mil()
      const from = s.left >= 2 ? layerName(s.u8()) : 'TOP'
      const to = s.left >= 1 ? layerName(s.u8()) : 'BOTTOM'
      const via: PcbVia = {
        x,
        y,
        diameter,
        hole,
        net,
        from,
        to,
        tentTop: (flags & 0x20) !== 0,
        tentBottom: (flags & 0x40) !== 0,
      }
      // Longer records carry the via's own mask expansion, used when its manual flag is set.
      if (s.bytes.length > 74 && s.bytes[66] & 0x02) {
        via.maskExpansion = s.i32At(54) / UNIT
        via.maskFromHole = (s.bytes[67] & 0x01) !== 0
      }
      m.vias.push(via)
    },
    m,
    'Vias6',
  )
  eachRecord(
    data('Fills6'),
    6,
    (r) => {
      const s = r.sub()
      const h = header(s)
      m.fills.push({
        ...h,
        layer: v7Layer(s, 42, h.layer),
        x1: s.mil(),
        y1: s.mil(),
        x2: s.mil(),
        y2: s.mil(),
        rotation: s.f64(),
      })
    },
    m,
    'Fills6',
  )
  eachRecord(data('Pads6'), 2, (r) => m.pads.push(readPad(r)), m, 'Pads6')

  // Shape-based regions carry arcs as arcs; the plain stream has the same regions with arcs cut into segments.
  if (data('ShapeBasedRegions6')?.length) readRegions(m, data('ShapeBasedRegions6'), 'ShapeBasedRegions6', true)
  else readRegions(m, data('Regions6'), 'Regions6', false)

  eachRecord(
    data('Texts6'),
    5,
    (r) => {
      const s = r.sub()
      s.skip(7)
      const component = index(s.u16())
      s.skip(4)
      const x = s.mil()
      const y = s.mil()
      const height = s.mil()
      s.skip(2)
      const rotation = s.f64()
      const mirrored = s.u8() !== 0
      const strokeWidth = s.mil()
      const isComment = s.left > 0 && s.u8() !== 0
      const isDesignator = s.left > 0 && s.u8() !== 0
      let trueType = false
      let font = ''
      let wide = -1
      let frame: PcbText['frame']
      let inverted: PcbText['inverted']
      const b = s.bytes
      const n = b.length
      if (n >= 123) {
        trueType = b[43] === 1
        font = UTF16.decode(b.subarray(46, 110)).split('\0')[0]
        const margin = s.i32At(111) / UNIT
        wide = s.view.getUint32(115, true)
        const width = n >= 137 ? s.i32At(124) / UNIT : 0
        const boxHeight = n >= 137 ? s.i32At(128) / UNIT : 0
        const isFrame = n >= 240 ? b[230] !== 0 : width !== 0 && boxHeight !== 0
        const offsetBorder = n >= 240 && b[231] !== 0
        const justified = n >= 252 && b[240] !== 0
        if (isFrame && width > 0 && boxHeight > 0)
          frame = {
            width,
            height: boxHeight,
            justify: justified ? b[132] : 3,
            margin: offsetBorder && n >= 137 ? s.i32At(133) / UNIT : margin,
          }
        // Altium only knocks TrueType text out of a box.
        if (trueType && (b[110] !== 0 || b[123] !== 0)) inverted = { margin }
      }
      const layer = v7Layer(s, 226, layerName(b[0]))
      const t = r.sub()
      const text = wideStrings.get(wide) ?? (t.bytes.length ? t.shortString() : '')
      m.texts.push({
        layer,
        font,
        frame,
        inverted,
        component,
        x,
        y,
        height,
        strokeWidth,
        rotation,
        mirrored,
        trueType,
        text,
        isComment,
        isDesignator,
      })
    },
    m,
    'Texts6',
  )
  return m
}

function polygon(p: Props): PcbPolygon {
  const out: PcbPolygon = {
    layer: (p.get('LAYER') ?? '').toUpperCase(),
    net: num(p, 'NET', -1),
    shelved: bool(p, 'SHELVED'),
  }
  if (/split plane/i.test(p.get('POLYGONTYPE') ?? '')) out.split = vertexOutline(p)
  return out
}

// Text too wide for its record's 8-bit string: an index, a byte length and UTF-16 text, for each string.
function readWideStrings(stream: Uint8Array | null) {
  const out = new Map<number, string>()
  if (!stream) return out
  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength)
  for (let o = 0; o + 8 <= stream.length && out.size < 100_000; ) {
    const index = view.getUint32(o, true)
    const length = view.getUint32(o + 4, true)
    o += 8
    if (length > stream.length - o) break
    out.set(index, length > 2 ? UTF16.decode(stream.subarray(o, o + length - 2)) : '')
    o += length
  }
  return out
}

function wideString(value: string | undefined) {
  if (!value) return ''
  const codes = value.split(',').map(Number)
  return codes.every((c) => Number.isInteger(c) && c >= 0 && c < 0x10000)
    ? String.fromCharCode(...codes.slice(0, 4096))
    : ''
}

function readAscii(records: Props[]): PcbModel {
  const m = emptyModel()
  m.ascii = true
  const board = new Map<string, string>()
  for (const r of records) if (r.get('RECORD') === 'Board') for (const [k, v] of r) if (!board.has(k)) board.set(k, v)
  readBoard(m, board)
  readRules(
    m,
    records.filter((r) => r.get('RECORD') === 'Rule'),
  )
  const L = (r: Props) => (r.get('LAYER') ?? '').toUpperCase()
  const owned = (r: Props): Owned => ({
    layer: L(r),
    net: num(r, 'NET', -1),
    component: num(r, 'COMPONENT', -1),
    polygon: num(r, 'POLYGON', -1),
    keepout: bool(r, 'KEEPOUT'),
  })
  let pointBudget = POINT_LIMIT
  const ring = (r: Props, count: string, x: (i: number) => string, y: (i: number) => string) => {
    const pts: Point[] = []
    const n = Math.max(0, Math.min(num(r, count), 100000, pointBudget))
    pointBudget -= n
    for (let i = 0; i < n; i++) pts.push({ x: num(r, x(i)) / UNIT, y: num(r, y(i)) / UNIT })
    return pts
  }
  const padLayer = (r: Props, prefix: string, crpct: string): PadLayerShape => {
    const shape = (r.get(`${prefix}SHAPE`) ?? r.get('SHAPE') ?? 'ROUND').toUpperCase()
    return {
      sx: pcbLength(r, `${prefix}XSIZE`, pcbLength(r, 'XSIZE')),
      sy: pcbLength(r, `${prefix}YSIZE`, pcbLength(r, 'YSIZE')),
      shape: shape.startsWith('RECT')
        ? 'rect'
        : shape.startsWith('OCT')
          ? 'octagon'
          : shape.startsWith('ROUNDEDRECT')
            ? 'roundrect'
            : 'round',
      corner: Math.min(100, num(r, crpct, 50)) / 200,
    }
  }
  let next = 0
  for (const r of records) {
    switch (r.get('RECORD')) {
      case 'Net':
        m.nets.push(r.get('NAME') ?? '')
        break
      case 'Polygon':
        m.polygons.push(polygon(r))
        break
      case 'Track':
        m.tracks.push({
          ...owned(r),
          x1: pcbLength(r, 'X1'),
          y1: pcbLength(r, 'Y1'),
          x2: pcbLength(r, 'X2'),
          y2: pcbLength(r, 'Y2'),
          width: pcbLength(r, 'WIDTH'),
        })
        break
      case 'Arc':
        m.arcs.push({
          ...owned(r),
          cx: pcbLength(r, 'LOCATION.X'),
          cy: pcbLength(r, 'LOCATION.Y'),
          r: pcbLength(r, 'RADIUS'),
          start: num(r, 'STARTANGLE'),
          end: num(r, 'ENDANGLE'),
          width: pcbLength(r, 'WIDTH'),
        })
        break
      case 'Via':
        m.vias.push({
          x: pcbLength(r, 'X'),
          y: pcbLength(r, 'Y'),
          diameter: pcbLength(r, 'DIAMETER'),
          hole: pcbLength(r, 'HOLESIZE'),
          net: num(r, 'NET', -1),
          from: (r.get('STARTLAYER') ?? 'TOP').toUpperCase(),
          to: (r.get('ENDLAYER') ?? 'BOTTOM').toUpperCase(),
          tentTop: bool(r, 'TENTINGTOP'),
          tentBottom: bool(r, 'TENTINGBOTTOM'),
          ...(maskMode(r.get('SOLDERMASKEXPANSIONMODE') ?? 'Rule') === 'manual'
            ? { maskExpansion: pcbLength(r, 'SOLDERMASKEXPANSION_MANUAL') }
            : bool(r, 'CUSE') && r.has('CSE')
              ? { maskExpansion: pcbLength(r, 'CSE') }
              : {}),
        })
        break
      case 'Pad': {
        const holeType = num(r, 'HOLETYPE')
        m.pads.push({
          layer: L(r),
          net: num(r, 'NET', -1),
          component: num(r, 'COMPONENT', -1),
          name: r.get('NAME') ?? '',
          x: pcbLength(r, 'X'),
          y: pcbLength(r, 'Y'),
          rotation: num(r, 'ROTATION'),
          top: padLayer(r, 'TOP', 'TOPLAYERCRPCT'),
          mid: padLayer(r, 'MID', 'MIDLAYER1CRPCT'),
          bottom: padLayer(r, 'BOT', 'BOTTOMLAYERCRPCT'),
          hole: pcbLength(r, 'HOLESIZE'),
          holeShape: holeType === 2 ? 'slot' : holeType === 1 ? 'square' : 'round',
          slotLength: pcbLength(r, 'HOLEWIDTH'),
          slotRotation: num(r, 'HOLEROTATION'),
          holeDx: pcbLength(r, 'HOLEOFFSETX0', pcbLength(r, 'PADXOFFSET0')),
          holeDy: pcbLength(r, 'HOLEOFFSETY0', pcbLength(r, 'PADYOFFSET0')),
          plated: !r.has('PLATED') || bool(r, 'PLATED'),
          pasteMode: maskMode(r.get('PASTEMASKEXPANSIONMODE') ?? 'Rule'),
          paste: pcbLength(r, 'PASTEMASKEXPANSION_MANUAL'),
          maskMode: maskMode(r.get('SOLDERMASKEXPANSIONMODE') ?? 'Rule'),
          mask: pcbLength(r, 'SOLDERMASKEXPANSION_MANUAL'),
          tentTop: bool(r, 'TENTINGTOP'),
          tentBottom: bool(r, 'TENTINGBOTTOM'),
        })
        break
      }
      case 'Fill':
        m.fills.push({
          ...owned(r),
          x1: pcbLength(r, 'X1'),
          y1: pcbLength(r, 'Y1'),
          x2: pcbLength(r, 'X2'),
          y2: pcbLength(r, 'Y2'),
          rotation: num(r, 'ROTATION'),
        })
        break
      case 'Region': {
        let outline = ring(
          r,
          'MAINCONTOURVERTEXCOUNT',
          (i) => `MVX${i}`,
          (i) => `MVY${i}`,
        )
        if (!r.has('MVX0')) outline = vertexOutline(r)
        const holes: Point[][] = []
        for (let h = 0; r.has(`HOLE${h}VERTEXCOUNT`) && h < 10000; h++) {
          const short = r.has(`H${h}VX0`)
          holes.push(
            ring(
              r,
              `HOLE${h}VERTEXCOUNT`,
              (i) => (short ? `H${h}VX${i}` : `HVX${h}_${i}`),
              (i) => (short ? `H${h}VY${i}` : `HVY${h}_${i}`),
            ),
          )
        }
        const o = owned(r)
        m.regions.push({ ...o, kind: regionKind(r, o.polygon), outline, holes })
        break
      }
      case 'Text':
        m.texts.push({
          layer: L(r),
          x: pcbLength(r, 'X'),
          y: pcbLength(r, 'Y'),
          height: pcbLength(r, 'HEIGHT'),
          strokeWidth: pcbLength(r, 'WIDTH'),
          rotation: num(r, 'ROTATION'),
          mirrored: bool(r, 'MIRROR'),
          trueType: /^1$|truetype/i.test(r.get('FONTKIND') ?? '') || bool(r, 'USETTFONTS'),
          font: r.get('FONTNAME') ?? '',
          ...(bool(r, 'INVERTED') ? { inverted: { margin: pcbLength(r, 'INVERTEDTTTEXTBORDER') } } : {}),
          text: wideString(r.get('WIDESTRING')) || (r.get('TEXT') ?? ''),
          component: num(r, 'COMPONENT', -1),
          isComment: bool(r, 'COMMENT'),
          isDesignator: bool(r, 'DESIGNATOR'),
        })
        break
      case 'Component':
        m.components.push(component(r, r.has('ID') ? num(r, 'ID') : next++))
        break
    }
  }
  return m
}

export function readPcbDoc(bytes: Uint8Array): PcbModel {
  const container = openAltium(bytes)
  const model = container.kind === 'cfb' ? readBinary(container.file) : readAscii(container.records)
  const byIndex = new Map(model.components.map((c) => [c.index, c]))
  for (const t of model.texts) {
    const comp = byIndex.get(t.component)
    if (comp && t.isComment && !comp.comment) comp.comment = t.text
    if (comp && t.isDesignator && t.text && !t.text.startsWith('.') && t.text !== comp.designator)
      comp.physical = t.text
  }
  // Poured copper takes its polygon's net when it doesn't carry one itself.
  for (const r of model.regions) if (r.net < 0 && r.polygon >= 0) r.net = model.polygons[r.polygon]?.net ?? -1
  for (const t of [...model.tracks, ...model.arcs])
    if (t.net < 0 && t.polygon >= 0) t.net = model.polygons[t.polygon]?.net ?? -1
  model.texts = model.texts.flatMap((t) => {
    const comp = byIndex.get(t.component)
    if (comp && ((t.isComment && !comp.commentOn) || (t.isDesignator && !comp.nameOn))) return []
    const text = t.text
      .replace(/^\.Designator$/i, comp?.physical ?? comp?.designator ?? '')
      .replace(/^\.Comment$/i, comp?.comment ?? '')
    return text ? [{ ...t, text }] : []
  })
  return model
}
