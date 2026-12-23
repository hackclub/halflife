import { strokeText } from '../../vendor/kicanvas-extract.js'
import {
  emptyBounds,
  grow,
  hasArea,
  shapeBounds,
  type Bounds,
  type SchShape,
  type SchSymbol,
  type Sheet,
  type Shape,
  type SchPin,
  type SheetLabel,
} from '../../pcb/model'
import { SCHEMATIC_COLORS as C } from '../../pcb/palette'
import { bool, coord, num, openAltium, readLengthPrefixed, type Point, type Props } from './records'

// A SchDoc drawn in KiCad's schematic editor colours and stroke font. Altium's schematic unit is 10 mil with y up from
// the bottom of the sheet; sheets come out in millimetres with y down from the top, like KiCad's.

const R = {
  COMPONENT: 1,
  PIN: 2,
  LABEL: 4,
  BEZIER: 5,
  POLYLINE: 6,
  POLYGON: 7,
  ELLIPSE: 8,
  PIE: 9,
  ROUND_RECT: 10,
  ELLIPTICAL_ARC: 11,
  ARC: 12,
  LINE: 13,
  RECTANGLE: 14,
  SHEET_SYMBOL: 15,
  SHEET_ENTRY: 16,
  POWER_PORT: 17,
  PORT: 18,
  NO_ERC: 22,
  NET_LABEL: 25,
  BUS: 26,
  WIRE: 27,
  TEXT_FRAME: 28,
  JUNCTION: 29,
  IMAGE: 30,
  SHEET: 31,
  SHEET_NAME: 32,
  FILE_NAME: 33,
  DESIGNATOR: 34,
  BUS_ENTRY: 37,
  TEMPLATE: 39,
  PARAMETER: 41,
  IMPLEMENTATION_LIST: 44,
  NOTE: 209,
  HARNESS_CONNECTOR: 215,
  HARNESS_ENTRY: 216,
  HARNESS_TYPE: 217,
  SIGNAL_HARNESS: 218,
} as const

const U = 0.254
const POINT_LIMIT = 2_000_000
// KiCad's importer: a font's SIZEn in Altium's 10 mil units, halved.
const TEXT_PER_POINT = 0.127
const PIN_TEXT = 1.27
const PIN_DECORATION = 0.635
const PIN_WIDTH = 0.1524
const WIRE_WIDTH = 0.1524
const BUS_WIDTH = 0.3048
const JUNCTION_RADIUS = 0.4572
const LINE_WIDTHS = [0.1, 0.1524, 0.4, 0.7]
const H_ALIGN = ['left', 'center', 'right'] as const
const V_ALIGN = ['bottom', 'center', 'top'] as const
// Altium's sheet sizes in its 10 mil units.
const SHEET_SIZES: [number, number][] = [
  [1150, 760],
  [1550, 1110],
  [2230, 1570],
  [3150, 2230],
  [4460, 3150],
  [950, 750],
  [1500, 950],
  [2000, 1500],
  [3200, 2000],
  [4200, 3200],
  [1100, 850],
  [1400, 850],
  [1700, 1100],
  [990, 790],
  [1540, 990],
  [2060, 1560],
  [3260, 2060],
  [4280, 3280],
]
// Pin and power port directions for orientations 0 to 3, in Altium's y-up units.
const DIRECTIONS = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
]

export interface SchComponent {
  designator: string
  libReference: string
  description: string
  footprint: string
  parameters: Record<string, string>
}

// Signal harnesses joined into one harness, with what they meet: harness connectors' entries (where wires meet them),
// the harness types of its connectors, ports and sheet entries, its ports, its sheet entries and the net labels on it.
// A connector's entry with a harness type of its own carries another harness, by its index in the sheet's harnesses.
export interface SchHarness {
  types: string[]
  entries: { name: string; x: number; y: number }[]
  nested: { name: string; harness: number }[]
  ports: string[]
  links: { link: number; name: string }[]
  labels: string[]
}

// Buses joined into one, with the ports, sheet entries and net labels on it whose names give its members, which
// Altium pairs by position.
// A harness connector's entry on a bus is known by its point, as "x,y" on the sheet.
export interface SchBus {
  members: { kind: 'port' | 'entry' | 'label' | 'harness'; name: string; link?: number; at?: string }[]
}

export interface SchDocument {
  sheet: Omit<Sheet, 'path' | 'file' | 'links'>
  // Sheet symbols, with the file each one places.
  links: { bbox: Bounds; file: string; name: string; pins: { name: string; x: number; y: number }[] }[]
  harnesses: SchHarness[]
  buses: SchBus[]
  components: SchComponent[]
  notes: string[]
}

// The sheet's records, and the harness records Altium keeps in a stream of their own.
function readRecords(bytes: Uint8Array) {
  const container = openAltium(bytes)
  if (container.kind === 'ascii') return { records: container.records, additional: [] }
  const stream = container.file.read('FileHeader')
  if (!stream) throw new Error('This schematic has no FileHeader stream, so there is nothing to draw.')
  return { records: readLengthPrefixed(stream), additional: readLengthPrefixed(container.file.read('Additional')) }
}

function onPolyline(p: Point, pts: Point[]) {
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1]
    const b = pts[k]
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = dx * dx + dy * dy
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len))
    if (Math.hypot(a.x + dx * t - p.x, a.y + dy * t - p.y) < 0.01) return true
  }
  return false
}

type Io = 'input' | 'output' | 'bidi' | 'passive'
// Altium's IOTYPE: unspecified, output, input, bidirectional.
const IO: Record<number, Io> = { 1: 'output', 2: 'input', 3: 'bidi' }
// KiCad's hierarchical label outlines, along the label away from its connection (u) and across it (v).
const HIER_SHAPES: Record<Io, [number, number][]> = {
  input: [
    [0, 0],
    [1, -1],
    [2, -1],
    [2, 1],
    [1, 1],
  ],
  output: [
    [2, 0],
    [1, 1],
    [0, 1],
    [0, -1],
    [1, -1],
  ],
  bidi: [
    [2, 0],
    [1, -1],
    [0, 0],
    [1, 1],
  ],
  passive: [
    [0, -1],
    [2, -1],
    [2, 1],
    [0, 1],
  ],
}

function wirePoints(r: Props): Point[] {
  const n = Math.max(0, Math.min(num(r, 'LOCATIONCOUNT'), 10000))
  const out: Point[] = []
  for (let i = 1; i <= n; i++) out.push({ x: coord(r, `X${i}`), y: coord(r, `Y${i}`) })
  return out
}

function isRecord(r: Props, id: number) {
  return r.get('RECORD') === String(id)
}

// Bus lines join where one meets another, and each port, sheet entry or net label joins the lines it touches.
function busGroups(lines: Point[][], members: (SchBus['members'][number] & { points: Point[] })[]): SchBus[] {
  const parent = lines.map((_, i) => i)
  const find = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]]
    return a
  }
  lines.forEach((pts, i) => {
    for (const p of [pts[0], pts[pts.length - 1]])
      lines.forEach((other, j) => {
        if (j !== i && onPolyline(p, other)) parent[find(j)] = find(i)
      })
  })
  const groups = new Map<number, SchBus>()
  for (const { points, ...m } of members) {
    const line = lines.findIndex((pts) => points.some((p) => onPolyline(p, pts)))
    if (line < 0) continue
    const root = find(line)
    let g = groups.get(root)
    if (!g) groups.set(root, (g = { members: [] }))
    g.members.push(m)
  }
  return [...groups.values()].filter((g) => g.members.length > 1)
}

export function readSchDoc(
  bytes: Uint8Array,
  name: string,
  projectParameters: Record<string, string> = {},
): SchDocument {
  const read = readRecords(bytes)
  const records = read.records.filter((r) => !r.has('HEADER') || r.has('RECORD'))
  const additional = read.additional.filter((r) => !r.has('HEADER') || r.has('RECORD'))
  const shapes: SchShape[] = []
  const lettering = new WeakSet<SchShape>()
  const pins: SchPin[] = []
  const notes: string[] = []

  const sheetRecord = records.find((r) => isRecord(r, R.SHEET))
  let paper: Sheet['paper'] = null
  let height = 0
  if (sheetRecord) {
    let [w, h] = bool(sheetRecord, 'USECUSTOMSHEET')
      ? [num(sheetRecord, 'CUSTOMX', 1500), num(sheetRecord, 'CUSTOMY', 950)]
      : (SHEET_SIZES[num(sheetRecord, 'SHEETSTYLE')] ?? SHEET_SIZES[0])
    if (num(sheetRecord, 'WORKSPACEORIENTATION') === 1) [w, h] = [h, w]
    height = h
    paper = { width: w * U, height: h * U }
  }
  const fontSizes = new Map<string, number>()
  if (sheetRecord) {
    const count = Math.min(num(sheetRecord, 'FONTIDCOUNT'), 1000)
    for (let i = 1; i <= count; i++) fontSizes.set(String(i), num(sheetRecord, `SIZE${i}`, 10))
  }
  const fontSize = (r: Props) => Math.max(0.6, (fontSizes.get(r.get('FONTID') ?? '1') ?? 10) * TEXT_PER_POINT)

  // Altium units (y up) to sheet millimetres (y down).
  const px = (x: number) => x * U
  const py = (y: number) => (height - y) * U
  const at = (r: Props, k = 'LOCATION'): Point => ({ x: coord(r, `${k}.X`), y: coord(r, `${k}.Y`) })
  const flat = (pts: Point[]) => {
    const out = new Float64Array(pts.length * 2)
    pts.forEach((p, i) => {
      out[i * 2] = px(p.x)
      out[i * 2 + 1] = py(p.y)
    })
    return out
  }
  let pointBudget = POINT_LIMIT
  const points = (r: Props) => {
    const n = Math.max(0, Math.min(num(r, 'LOCATIONCOUNT'), 10000, pointBudget))
    pointBudget -= n
    const out: Point[] = []
    for (let i = 1; i <= n; i++) out.push({ x: coord(r, `X${i}`), y: coord(r, `Y${i}`) })
    return out
  }
  const width = (r: Props) => LINE_WIDTHS[num(r, 'LINEWIDTH', 1)] ?? LINE_WIDTHS[1]

  const emit = (shape: Shape, color: string, role: SchShape['role'], part: number, fill?: string) => {
    const s: SchShape = { shape, color, role }
    if (fill) s.fill = fill
    if (part >= 0) s.part = part
    shapes.push(s)
  }
  const line = (pts: Point[], color: string, w: number, role: SchShape['role'], part: number, close = false) => {
    if (pts.length < 2) return
    emit({ t: 'line', pts: flat(close ? [...pts, pts[0]] : pts), w }, color, role, part)
  }
  const area = (pts: Point[], fill: string, part: number) => {
    if (pts.length >= 3) emit({ t: 'poly', rings: [flat(pts)] }, fill, 'symbol', part, fill)
  }
  const text = (
    p: Point,
    value: string,
    size: number,
    color: string,
    role: SchShape['role'],
    part: number,
    orientation = 0,
    justification = 0,
  ) => {
    if (!value || value === '*') return
    const o = orientation & 3
    let h = justification % 3
    let v = Math.floor(justification / 3) % 3
    if (o >= 2) {
      h = 2 - h
      v = 2 - v
    }
    let lines: Float64Array[]
    try {
      lines = strokeText(value, px(p.x), py(p.y), {
        size,
        angle: (o % 2) * 90,
        h: H_ALIGN[h],
        v: V_ALIGN[v],
      })
    } catch {
      return
    }
    for (const pts of lines) {
      emit({ t: 'line', pts, w: size / 8 }, color, role, part)
      lettering.add(shapes[shapes.length - 1])
    }
  }

  const components = new Map<number, Props>()
  const children = new Map<number, Props[]>()
  const indexOf = new Map<Props, number>()
  records.forEach((r, i) => {
    indexOf.set(r, i)
    if (isRecord(r, R.COMPONENT)) components.set(i, r)
    const owner = r.get('OWNERINDEX')
    if (owner == null) return
    const list = children.get(Number(owner)) ?? []
    list.push(r)
    children.set(Number(owner), list)
  })
  const owner = (r: Props) => Number(r.get('OWNERINDEX') ?? -1)
  const templates = new Set<number>()
  records.forEach((r, i) => isRecord(r, R.TEMPLATE) && templates.add(i))
  const visible = (r: Props) => {
    const comp = components.get(owner(r))
    if (!comp) return true
    const part = num(r, 'OWNERPARTID', -1)
    if (part !== -1 && part !== num(comp, 'CURRENTPARTID', 1)) return false
    return num(r, 'OWNERPARTDISPLAYMODE') === num(comp, 'DISPLAYMODE')
  }
  // "=Name" shows a parameter: the owning symbol's, the sheet's, then the project's.
  const sheetParameters = new Map<string, string>()
  for (const r of records)
    if (isRecord(r, R.PARAMETER) && !components.has(owner(r)) && r.get('NAME'))
      sheetParameters.set(r.get('NAME')!.toUpperCase(), r.get('TEXT') ?? '')
  sheetParameters.set('DOCUMENTNAME', name.replace(/\\/g, '/').split('/').pop()!)
  for (const [key, value] of Object.entries(projectParameters))
    if (!sheetParameters.has(key.toUpperCase())) sheetParameters.set(key.toUpperCase(), value)
  const resolveParameter = (ownerIndex: number, value: string) => {
    if (!value.startsWith('=')) return value
    const key = value.slice(1).toUpperCase()
    const found = components.has(ownerIndex)
      ? children
          .get(ownerIndex)
          ?.find((c) => c.get('NAME')?.toUpperCase() === key)
          ?.get('TEXT')
      : undefined
    return found ?? sheetParameters.get(key) ?? value
  }

  // Symbols in record order; shapes carry their symbol's index.
  const symbolOf = new Map<number, number>()
  const symbols: SchSymbol[] = []
  for (const index of components.keys()) {
    symbolOf.set(index, symbols.length)
    symbols.push({ ref: '', bbox: emptyBounds() })
  }
  // Graphics in a symbol are drawn like KiCad's symbol bodies, graphics on the sheet like its notes, and a sheet
  // template like its drawing frame.
  const inkOf = (r: Props) => {
    const o = owner(r)
    if (components.has(o)) return { color: C.body, part: symbolOf.get(o)!, role: 'symbol' as const }
    if (templates.has(o)) return { color: C.frame, part: -1, role: 'frame' as const }
    return { color: C.note, part: -1, role: 'note' as const }
  }
  // Solid shapes in a symbol: filled in the outline's colour when Altium fills them with it (arrows, dots),
  // otherwise in KiCad's pale body fill.
  const fillOf = (r: Props, ink: ReturnType<typeof inkOf>) => {
    if (!bool(r, 'ISSOLID') || bool(r, 'TRANSPARENT') || ink.role !== 'symbol') return undefined
    return r.get('AREACOLOR') === r.get('COLOR') ? C.body : C.bodyFill
  }

  const links: SchDocument['links'] = []
  // Where wires and buses end, to find which end of a port they meet.
  const endKey = (p: Point) => `${Math.round(p.x * 100)},${Math.round(p.y * 100)}`
  const wireEnds = new Set<string>()
  // Net names on the sheet: net labels local, ports hierarchical, power ports global, until the project says how its
  // sheets are joined.
  const labels: SheetLabel[] = []
  const netLabelsAt: { name: string; p: Point }[] = []
  const harnessPorts: { name: string; type: string; ends: Point[] }[] = []
  const harnessLinks: { name: string; type: string; p: Point; link: number }[] = []
  const busLines: Point[][] = []
  const wireLines: Point[][] = []
  const busPorts: { name: string; ends: Point[] }[] = []
  const busLinks: { name: string; p: Point; link: number }[] = []
  const netLabel = (name: string, p: Point, scope: SheetLabel['scope']) => {
    if (name.trim()) labels.push({ name: name.trim(), x: px(p.x), y: py(p.y), scope })
  }
  for (const r of records)
    if (isRecord(r, R.WIRE) || isRecord(r, R.BUS)) for (const p of wirePoints(r)) wireEnds.add(endKey(p))

  records.forEach((r, index) => {
    if (!visible(r)) return
    const id = Number(r.get('RECORD'))
    switch (id) {
      case R.WIRE: {
        const pts = points(r)
        line(pts, C.wire, WIRE_WIDTH, 'wire', -1)
        if (pts.length >= 2) wireLines.push(pts)
        break
      }
      case R.BUS: {
        const pts = points(r)
        line(pts, C.bus, BUS_WIDTH, 'bus', -1)
        if (pts.length >= 2) busLines.push(pts)
        break
      }
      case R.BUS_ENTRY:
        line([at(r), at(r, 'CORNER')], C.wire, WIRE_WIDTH, 'wire', -1)
        break
      case R.POLYLINE:
      case R.LINE: {
        const ink = inkOf(r)
        line(id === R.LINE ? [at(r), at(r, 'CORNER')] : points(r), ink.color, width(r), ink.role, ink.part)
        break
      }
      case R.POLYGON: {
        const ink = inkOf(r)
        const pts = points(r)
        const fill = fillOf(r, ink)
        if (fill) area(pts, fill, ink.part)
        line(pts, ink.color, width(r), ink.role, ink.part, true)
        break
      }
      case R.BEZIER: {
        const ink = inkOf(r)
        const pts = points(r)
        if (pts.length < 4) break
        const out: Point[] = [pts[0]]
        for (let i = 1; i + 2 < pts.length; i += 3) {
          const [a, b, c, d] = [pts[i - 1], pts[i], pts[i + 1], pts[i + 2]]
          for (let k = 1; k <= 12; k++) {
            const t = k / 12
            const s = 1 - t
            out.push({
              x: s * s * s * a.x + 3 * s * s * t * b.x + 3 * s * t * t * c.x + t * t * t * d.x,
              y: s * s * s * a.y + 3 * s * s * t * b.y + 3 * s * t * t * c.y + t * t * t * d.y,
            })
          }
        }
        line(out, ink.color, width(r), ink.role, ink.part)
        break
      }
      case R.RECTANGLE:
      case R.ROUND_RECT:
      case R.TEXT_FRAME:
      case R.NOTE:
      case R.IMAGE: {
        const ink = inkOf(r)
        const a = at(r)
        const b = at(r, 'CORNER')
        const x0 = Math.min(a.x, b.x)
        const x1 = Math.max(a.x, b.x)
        const y0 = Math.min(a.y, b.y)
        const y1 = Math.max(a.y, b.y)
        let outline: Point[]
        const rx = id === R.ROUND_RECT ? Math.min(coord(r, 'CORNERXRADIUS'), (x1 - x0) / 2) : 0
        const ry = id === R.ROUND_RECT ? Math.min(coord(r, 'CORNERYRADIUS'), (y1 - y0) / 2) : 0
        if (rx > 0 && ry > 0) {
          outline = []
          const corners: [number, number, number][] = [
            [x1 - rx, y0 + ry, -90],
            [x1 - rx, y1 - ry, 0],
            [x0 + rx, y1 - ry, 90],
            [x0 + rx, y0 + ry, 180],
          ]
          for (const [cx, cy, start] of corners)
            for (let k = 0; k <= 6; k++) {
              const t = ((start + 15 * k) * Math.PI) / 180
              outline.push({ x: cx + rx * Math.cos(t), y: cy + ry * Math.sin(t) })
            }
        } else
          outline = [
            { x: x0, y: y0 },
            { x: x1, y: y0 },
            { x: x1, y: y1 },
            { x: x0, y: y1 },
          ]
        const fill = id === R.RECTANGLE || id === R.ROUND_RECT ? fillOf(r, ink) : undefined
        if (fill) area(outline, fill, ink.part)
        line(outline, ink.color, id === R.IMAGE ? 0 : width(r), ink.role, ink.part, true)
        if (id === R.TEXT_FRAME || id === R.NOTE) {
          const size = fontSize(r)
          const lineHeight = size * 1.5
          // Word wrap at the frame's width, taking a stroke-font letter as about 0.8 of the text size.
          const room = Math.max(1, Math.floor(((x1 - x0 - 4) * U) / (size * 0.8)))
          const lines = (r.get('TEXT') ?? '').split('~1').flatMap((paragraph) => {
            if (!bool(r, 'WORDWRAP') || paragraph.length <= room) return [paragraph]
            const out: string[] = []
            let current = ''
            for (const word of paragraph.split(' ')) {
              if (current && current.length + 1 + word.length > room) {
                out.push(current)
                current = word
              } else current = current ? `${current} ${word}` : word
            }
            out.push(current)
            return out
          })
          const fits = bool(r, 'CLIPTORECT') ? Math.max(1, Math.floor(((y1 - y0 - 2) * U) / lineHeight)) : lines.length
          lines
            .slice(0, Math.min(200, fits))
            .forEach((t, i) =>
              text({ x: x0 + 2, y: y1 - 2 - (lineHeight * (i + 1)) / U }, t, size, C.note, 'note', ink.part),
            )
        }
        break
      }
      case R.ELLIPSE:
      case R.ARC:
      case R.ELLIPTICAL_ARC:
      case R.PIE: {
        const ink = inkOf(r)
        const c = at(r)
        const rx = coord(r, 'RADIUS')
        const ry = id === R.ELLIPSE || id === R.ELLIPTICAL_ARC ? coord(r, 'SECONDARYRADIUS') || rx : rx
        if (!(rx > 0)) break
        let start = id === R.ELLIPSE ? 0 : num(r, 'STARTANGLE')
        let end = id === R.ELLIPSE ? 360 : num(r, 'ENDANGLE', 360)
        if (end <= start) end += 360
        if (end - start > 360) [start, end] = [0, 360]
        const steps = Math.max(8, Math.ceil((end - start) / 6))
        const pts: Point[] = []
        for (let k = 0; k <= steps; k++) {
          const t = ((start + ((end - start) * k) / steps) * Math.PI) / 180
          pts.push({ x: c.x + rx * Math.cos(t), y: c.y + ry * Math.sin(t) })
        }
        if (id === R.PIE) pts.push(c, pts[0])
        const fill = id === R.ELLIPSE || id === R.PIE ? fillOf(r, ink) : undefined
        if (fill) area(pts, fill, ink.part)
        line(pts, ink.color, width(r), ink.role, ink.part)
        break
      }
      case R.PIN: {
        const flags = num(r, 'PINCONGLOMERATE')
        if (flags & 0x04) break
        const ink = inkOf(r)
        const o = flags & 0x03
        const dir = DIRECTIONS[o]
        const length = coord(r, 'PINLENGTH')
        const a = at(r)
        const b = { x: a.x + dir.x * length, y: a.y + dir.y * length }
        // KiCad's pin shapes for Altium's edge symbols: a bubble for an inverted pin, a wedge inside the body for a
        // clock, a flag under the pin for active-low inputs and outputs.
        const deco = PIN_DECORATION / U
        const outer = num(r, 'SYMBOL_OUTEREDGE')
        const across = { x: -dir.y, y: dir.x }
        const off = (p: Point, along: number, side: number) => ({
          x: p.x + dir.x * along + across.x * side,
          y: p.y + dir.y * along + across.y * side,
        })
        let start = a
        if (outer === 1) {
          const centre = off(a, deco, 0)
          emit(
            { t: 'circle', x: px(centre.x), y: py(centre.y), r: PIN_DECORATION, w: PIN_WIDTH },
            C.pin,
            'pin',
            ink.part,
          )
          start = off(a, deco * 2, 0)
        } else if (outer === 4)
          line([off(a, deco * 2, 0), off(a, deco * 2, deco), a], C.pin, PIN_WIDTH, 'pin', ink.part)
        else if (outer === 17) line([off(a, 0, deco), off(a, deco * 2, 0)], C.pin, PIN_WIDTH, 'pin', ink.part)
        if (num(r, 'SYMBOL_INNEREDGE') === 3)
          line([off(a, 0, deco), off(a, -deco, 0), off(a, 0, -deco)], C.pin, PIN_WIDTH, 'pin', ink.part)
        if (length > 0) line([start, b], C.pin, PIN_WIDTH, 'pin', ink.part)
        const pinName = (r.get('NAME') ?? '').replace(/\\/g, '')
        const number = r.get('DESIGNATOR') ?? ''
        if (ink.part >= 0) pins.push({ part: ink.part, number, name: pinName || undefined, x: px(b.x), y: py(b.y) })
        const gap = 0.6 / U
        const vertical = o % 2 === 1
        const inward = o === 0 || o === 1
        if (flags & 0x08)
          text(
            { x: a.x - dir.x * gap, y: a.y - dir.y * gap },
            pinName,
            PIN_TEXT,
            C.pinName,
            'pin',
            ink.part,
            vertical ? 1 : 0,
            inward ? 5 : 3,
          )
        if (flags & 0x10) {
          const lift = 0.3 / U
          text(
            { x: (a.x + b.x) / 2 - (vertical ? lift : 0), y: (a.y + b.y) / 2 + (vertical ? 0 : lift) },
            number,
            PIN_TEXT,
            C.pinNumber,
            'pin',
            ink.part,
            vertical ? 1 : 0,
            1,
          )
        }
        break
      }
      case R.JUNCTION: {
        const c = at(r)
        emit({ t: 'circle', x: px(c.x), y: py(c.y), r: JUNCTION_RADIUS, w: 0 }, C.junction, 'junction', -1, C.junction)
        break
      }
      case R.NO_ERC: {
        const c = at(r)
        const d = 0.6096 / U
        line(
          [
            { x: c.x - d, y: c.y - d },
            { x: c.x + d, y: c.y + d },
          ],
          C.noConnect,
          WIRE_WIDTH,
          'wire',
          -1,
        )
        line(
          [
            { x: c.x - d, y: c.y + d },
            { x: c.x + d, y: c.y - d },
          ],
          C.noConnect,
          WIRE_WIDTH,
          'wire',
          -1,
        )
        break
      }
      case R.NET_LABEL:
        netLabel(r.get('TEXT') ?? '', at(r), 'local')
        if (r.get('TEXT')) netLabelsAt.push({ name: r.get('TEXT')!.trim(), p: at(r) })
        text(
          at(r),
          r.get('TEXT') ?? '',
          fontSize(r),
          C.labelLocal,
          'label',
          -1,
          num(r, 'ORIENTATION'),
          num(r, 'JUSTIFICATION'),
        )
        break
      case R.LABEL: {
        const ink = inkOf(r)
        text(
          at(r),
          resolveParameter(owner(r), r.get('TEXT') ?? ''),
          fontSize(r),
          ink.color,
          ink.role === 'symbol' ? 'symbol' : 'text',
          ink.part,
          num(r, 'ORIENTATION'),
          num(r, 'JUSTIFICATION'),
        )
        break
      }
      case R.POWER_PORT:
        powerPort(r)
        break
      case R.PORT:
        port(r)
        break
      case R.SHEET_SYMBOL:
        sheetSymbol(r, index)
        break
      case R.SHEET_NAME:
      case R.FILE_NAME:
        if (!bool(r, 'ISHIDDEN'))
          text(
            at(r),
            r.get('TEXT') ?? '',
            fontSize(r),
            id === R.SHEET_NAME ? C.sheetName : C.sheetFile,
            'sheet',
            -1,
            num(r, 'ORIENTATION'),
          )
        break
      case R.DESIGNATOR: {
        if (bool(r, 'ISHIDDEN')) break
        const comp = components.get(owner(r))
        const suffix =
          comp && num(comp, 'PARTCOUNT', 2) - 1 > 1 ? String.fromCharCode(64 + num(comp, 'CURRENTPARTID', 1)) : ''
        text(
          at(r),
          (r.get('TEXT') ?? '') + suffix,
          fontSize(r),
          C.reference,
          'symbol',
          symbolOf.get(owner(r)) ?? -1,
          num(r, 'ORIENTATION'),
          num(r, 'JUSTIFICATION'),
        )
        break
      }
      case R.PARAMETER: {
        if (bool(r, 'ISHIDDEN') || !r.has('OWNERINDEX') || !r.has('LOCATION.X')) break
        const name = (r.get('NAME') ?? '').toLowerCase()
        const part = symbolOf.get(owner(r)) ?? -1
        text(
          at(r),
          resolveParameter(owner(r), r.get('TEXT') ?? ''),
          fontSize(r),
          part < 0 ? C.note : name === 'comment' || name === 'value' ? C.value : C.fields,
          part < 0 ? 'text' : 'symbol',
          part,
          num(r, 'ORIENTATION'),
          num(r, 'JUSTIFICATION'),
        )
        break
      }
    }
  })

  function powerPort(r: Props) {
    const c = at(r)
    const o = num(r, 'ORIENTATION') & 3
    const dir = DIRECTIONS[o]
    const style = num(r, 'STYLE')
    const along = (d: number, side = 0) => ({ x: c.x + dir.x * d - dir.y * side, y: c.y + dir.y * d + dir.x * side })
    const draw = (pts: Point[], close = false) => line(pts, C.body, WIRE_WIDTH, 'symbol', -1, close)
    let reach = 10
    if (style === 4 || style === 6) {
      draw([c, along(10)])
      draw([along(10, -10), along(10, 10)])
      draw([along(13, -6.5), along(13, 6.5)])
      draw([along(16, -3), along(16, 3)])
      reach = 16
    } else if (style === 5) {
      draw([c, along(10)])
      draw([along(10, -10), along(10, 10), along(20, 0)], true)
      reach = 20
    } else if (style === 0) {
      draw([c, along(6)])
      const pts: Point[] = []
      for (let k = 0; k <= 16; k++) {
        const t = (k / 16) * Math.PI * 2
        pts.push({ x: along(8).x + 2 * Math.cos(t), y: along(8).y + 2 * Math.sin(t) })
      }
      draw(pts)
    } else if (style === 1) {
      draw([c, along(6)])
      draw([along(6, -3), along(10, 0), along(6, 3)], true)
    } else {
      draw([c, along(10)])
      draw([along(10, -6), along(10, 6)])
    }
    const label = r.get('TEXT') ?? ''
    netLabel(label, c, 'global')
    if (bool(r, 'SHOWNETNAME') || !r.has('SHOWNETNAME')) {
      const p = along(reach + 3)
      // Text beyond the symbol's far end: above or below it for vertical ports, beside it for horizontal ones.
      const justification = o === 1 ? 1 : o === 3 ? 7 : o === 0 ? 3 : 5
      text(p, label, fontSize(r), C.value, 'symbol', -1, 0, justification)
    }
  }

  // Ports as KiCad's hierarchical labels: the shape for their direction where a wire meets them, the name beyond it.
  function port(r: Props) {
    const c = at(r)
    const w = coord(r, 'WIDTH') || 40
    const vertical = num(r, 'STYLE') >= 4
    const end = vertical ? { x: c.x, y: c.y - w } : { x: c.x + w, y: c.y }
    const atEnd = !wireEnds.has(endKey(c)) && wireEnds.has(endKey(end))
    const from = atEnd ? end : c
    const to = atEnd ? c : end
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1
    const away = { x: (to.x - from.x) / length, y: (to.y - from.y) / length }
    hierLabel(from, away, IO[num(r, 'IOTYPE')] ?? 'passive', r.get('NAME') ?? '', fontSize(r), 'label')
    if (r.get('HARNESSTYPE'))
      harnessPorts.push({ name: (r.get('NAME') ?? '').trim(), type: r.get('HARNESSTYPE')!, ends: [c, end] })
    else {
      netLabel(r.get('NAME') ?? '', from, 'hier')
      if (r.get('NAME')?.includes('[')) busPorts.push({ name: r.get('NAME')!.trim(), ends: [c, end] })
    }
  }

  // A hierarchical label's shape at `p` (KiCad's templates, in half text heights), running along `away`, then its text.
  function hierLabel(p: Point, away: Point, io: Io, name: string, size: number, role: SchShape['role']) {
    const half = size / 2 / U
    const across = { x: -away.y, y: away.x }
    const shape = HIER_SHAPES[io].map(([u, v]) => ({
      x: p.x + (away.x * u + across.x * v) * half,
      y: p.y + (away.y * u + across.y * v) * half,
    }))
    line(shape, C.labelHier, WIRE_WIDTH, role, -1, true)
    const gap = 2 * half + (size * 0.3) / U
    const vertical = Math.abs(away.y) > Math.abs(away.x)
    const forward = vertical ? away.y > 0 : away.x > 0
    // Justification 3 is left centre, 5 right centre; vertical text reads upwards.
    text(
      { x: p.x + away.x * gap, y: p.y + away.y * gap },
      name,
      size,
      C.labelHier,
      role,
      -1,
      vertical ? 1 : 0,
      forward ? 3 : 5,
    )
  }

  function sheetSymbol(r: Props, index: number) {
    const c = at(r)
    const w = coord(r, 'XSIZE')
    const h = coord(r, 'YSIZE')
    const box = [
      { x: c.x, y: c.y },
      { x: c.x + w, y: c.y },
      { x: c.x + w, y: c.y - h },
      { x: c.x, y: c.y - h },
    ]
    line(box, C.sheet, WIRE_WIDTH * 1.5, 'sheet', -1, true)
    const kids = children.get(index) ?? []
    const entries: { name: string; x: number; y: number }[] = []
    const harnessEntries: { name: string; type: string; p: Point }[] = []
    const busEntries: { name: string; p: Point }[] = []
    for (const e of kids) {
      if (!isRecord(e, R.SHEET_ENTRY)) continue
      const side = num(e, 'SIDE')
      const d = (num(e, 'DISTANCEFROMTOP') + num(e, 'DISTANCEFROMTOP_FRAC1') / 1_000_000) * 10
      const p =
        side === 1
          ? { x: c.x + w, y: c.y - d }
          : side === 2
            ? { x: c.x + d, y: c.y }
            : side === 3
              ? { x: c.x + d, y: c.y - h }
              : { x: c.x, y: c.y - d }
      const inward =
        side === 1 ? { x: -1, y: 0 } : side === 2 ? { x: 0, y: -1 } : side === 3 ? { x: 0, y: 1 } : { x: 1, y: 0 }
      if (e.get('HARNESSTYPE'))
        harnessEntries.push({ name: (e.get('NAME') ?? '').trim(), type: e.get('HARNESSTYPE')!, p })
      else if (e.get('NAME')) {
        const name = e.get('NAME')!.trim()
        entries.push({ name, x: px(p.x), y: py(p.y) })
        if (name.includes('[') || /^repeat\(/i.test(name)) busEntries.push({ name, p })
      }
      // KiCad draws a sheet pin's shape from inside the sheet, so an input points in and an output out.
      const io = IO[num(e, 'IOTYPE')] ?? 'passive'
      hierLabel(
        p,
        inward,
        io === 'input' ? 'output' : io === 'output' ? 'input' : io,
        e.get('NAME') ?? '',
        e.has('FONTID') ? fontSize(e) : fontSize(r),
        'sheet',
      )
    }
    const file = kids.find((k) => isRecord(k, R.FILE_NAME))?.get('TEXT') ?? ''
    const sheetName = kids.find((k) => isRecord(k, R.SHEET_NAME))?.get('TEXT') ?? ''
    if (!file) return
    for (const e of harnessEntries) harnessLinks.push({ ...e, link: links.length })
    for (const e of busEntries) busLinks.push({ ...e, link: links.length })
    links.push({
      bbox: { minX: px(c.x), minY: py(c.y), maxX: px(c.x + w), maxY: py(c.y - h) },
      file,
      name: sheetName || file,
      pins: entries,
    })
  }

  // Harness connectors as boxes with their entries' names inside, signal harnesses as thick bus-coloured lines.
  const extraOwner = (r: Props) => (r.get('OWNERINDEXADDITIONALLIST') === 'T' ? Number(r.get('OWNERINDEX') ?? 0) : -1)
  const connectors: {
    type: string
    primary: Point
    entries: { name: string; p: Point }[]
    nested: { name: string; type: string; p: Point }[]
  }[] = []
  const harnessLines: Point[][] = []
  additional.forEach((r, index) => {
    if (isRecord(r, R.SIGNAL_HARNESS)) {
      const pts = points(r)
      line(pts, C.bus, BUS_WIDTH * 2, 'bus', -1)
      if (pts.length >= 2) harnessLines.push(pts)
      return
    }
    if (!isRecord(r, R.HARNESS_CONNECTOR)) return
    const c = at(r)
    const w = coord(r, 'XSIZE')
    const h = coord(r, 'YSIZE')
    const side = num(r, 'HARNESSCONNECTORSIDE')
    const d = coord(r, 'PRIMARYCONNECTIONPOSITION')
    line(
      [
        { x: c.x, y: c.y },
        { x: c.x + w, y: c.y },
        { x: c.x + w, y: c.y - h },
        { x: c.x, y: c.y - h },
      ],
      C.bus,
      WIRE_WIDTH * 1.5,
      'sheet',
      -1,
      true,
    )
    const primary =
      side === 1
        ? { x: c.x + w, y: c.y - d }
        : side === 2
          ? { x: c.x + d, y: c.y }
          : side === 3
            ? { x: c.x + d, y: c.y - h }
            : { x: c.x, y: c.y - d }
    const connector = {
      type: '',
      primary,
      entries: [] as { name: string; p: Point }[],
      nested: [] as { name: string; type: string; p: Point }[],
    }
    for (const e of additional) {
      if (extraOwner(e) !== index) continue
      if (isRecord(e, R.HARNESS_TYPE)) {
        connector.type = (e.get('TEXT') ?? '').trim()
        if (!bool(e, 'ISHIDDEN')) text(at(e), connector.type, fontSize(e), C.labelHier, 'sheet', -1)
        continue
      }
      if (!isRecord(e, R.HARNESS_ENTRY) || !e.get('NAME')) continue
      const es = num(e, 'SIDE')
      const ed = (num(e, 'DISTANCEFROMTOP') + num(e, 'DISTANCEFROMTOP_FRAC1') / 1_000_000) * 10
      const p =
        es === 1
          ? { x: c.x + w, y: c.y - ed }
          : es === 2
            ? { x: c.x + ed, y: c.y }
            : es === 3
              ? { x: c.x + ed, y: c.y - h }
              : { x: c.x, y: c.y - ed }
      const name = e.get('NAME')!.trim()
      if (e.get('HARNESSTYPE')) connector.nested.push({ name, type: e.get('HARNESSTYPE')!.trim(), p })
      else connector.entries.push({ name, p })
      const size = e.has('FONTID') ? fontSize(e) : fontSize(r)
      if (es <= 1)
        text({ x: p.x + (es === 1 ? -3 : 3), y: p.y }, name, size, C.pinName, 'sheet', -1, 0, es === 1 ? 5 : 3)
      else text({ x: p.x, y: p.y + (es === 2 ? -3 : 3) }, name, size, C.pinName, 'sheet', -1, 1, es === 2 ? 5 : 3)
    }
    connectors.push(connector)
  })

  // Harness lines join where one meets another; connectors, ports and sheet entries join the lines they touch or the
  // harness end they share.
  const harnesses: SchHarness[] = []
  {
    const parent: number[] = []
    const add = () => parent.push(parent.length) - 1
    const find = (a: number): number => {
      while (parent[a] !== a) a = parent[a] = parent[parent[a]]
      return a
    }
    const join = (a: number, b: number) => {
      parent[find(b)] = find(a)
    }
    const lineNodes = harnessLines.map(() => add())
    const ends = new Map<string, number>()
    const touch = (p: Point, node: number) => {
      harnessLines.forEach((pts, i) => onPolyline(p, pts) && join(lineNodes[i], node))
      const k = endKey(p)
      const other = ends.get(k)
      if (other === undefined) ends.set(k, node)
      else join(other, node)
    }
    harnessLines.forEach((pts, i) => {
      for (const p of [pts[0], pts[pts.length - 1]]) touch(p, lineNodes[i])
    })
    const members: {
      node: number
      points: Point[]
      connector?: (typeof connectors)[number]
      port?: (typeof harnessPorts)[number]
      entry?: (typeof harnessLinks)[number]
      nested?: { name: string; type: string; owner: number }
    }[] = [
      ...connectors.map((c) => ({ node: add(), points: [c.primary], connector: c })),
      ...harnessPorts.map((p) => ({ node: add(), points: p.ends, port: p })),
      ...harnessLinks.map((e) => ({ node: add(), points: [e.p], entry: e })),
      // Connectors come first, so a nested entry's owner is its connector's member.
      ...connectors.flatMap((c, owner) =>
        c.nested.map((n) => ({ node: add(), points: [n.p], nested: { ...n, owner } })),
      ),
    ]
    for (const m of members) for (const p of m.points) touch(p, m.node)
    const labelled = netLabelsAt
      .map((l) => ({ name: l.name, node: harnessLines.findIndex((pts) => onPolyline(l.p, pts)) }))
      .filter((l) => l.node >= 0)
    const groups = new Map<number, SchHarness>()
    const groupOf = (node: number) => {
      const root = find(node)
      let g = groups.get(root)
      if (!g) groups.set(root, (g = { types: [], entries: [], nested: [], ports: [], links: [], labels: [] }))
      return g
    }
    for (const m of members) {
      const g = groupOf(m.node)
      const type = m.connector?.type ?? m.port?.type ?? m.entry?.type ?? m.nested?.type
      if (type && !g.types.includes(type)) g.types.push(type)
      if (m.connector) for (const e of m.connector.entries) g.entries.push({ name: e.name, x: px(e.p.x), y: py(e.p.y) })
      if (m.port) g.ports.push(m.port.name)
      if (m.entry) g.links.push({ link: m.entry.link, name: m.entry.name })
    }
    for (const l of labelled) groupOf(lineNodes[l.node]).labels.push(l.name)
    harnesses.push(...groups.values())
    for (const m of members) {
      if (!m.nested) continue
      const inner = harnesses.indexOf(groupOf(m.node))
      const outer = groupOf(members[m.nested.owner].node)
      if (outer !== harnesses[inner]) outer.nested.push({ name: m.nested.name, harness: inner })
    }
  }

  // The drawing frame Altium puts around a sheet with its border on.
  if (paper && sheetRecord && (!sheetRecord.has('BORDERON') || bool(sheetRecord, 'BORDERON'))) {
    const m = num(sheetRecord, 'MARGINWIDTH', 20) || 20
    const w = paper.width / U
    line(
      [
        { x: m, y: m },
        { x: w - m, y: m },
        { x: w - m, y: height - m },
        { x: m, y: height - m },
      ],
      C.frame,
      WIRE_WIDTH,
      'frame',
      -1,
      true,
    )
  }

  // A wire whose end lands partway along another wire joins it, as Altium joins them (bus entries don't).
  const ties: [number, number, number, number][] = []
  const vertexKeys = new Set(wireLines.flatMap((pts) => pts.map(endKey)))
  for (const pts of wireLines)
    for (const p of [pts[0], pts[pts.length - 1]]) {
      if (vertexKeys.has(endKey(p)) && wireLines.some((o) => o !== pts && o.some((q) => endKey(q) === endKey(p))))
        continue
      const other = wireLines.find((o) => o !== pts && onPolyline(p, o))
      if (other) ties.push([px(p.x), py(p.y), px(other[0].x), py(other[0].y)])
    }

  const componentList: SchComponent[] = []
  for (const [index, comp] of components) {
    const kids = children.get(index) ?? []
    const parameters: Record<string, string> = {}
    for (const k of kids) {
      if (!isRecord(k, R.PARAMETER)) continue
      const key = k.get('NAME')
      const value = resolveParameter(index, k.get('TEXT') ?? '')
      if (key && value && value !== '*') parameters[key] = value
    }
    const models = kids
      .filter((k) => isRecord(k, R.IMPLEMENTATION_LIST))
      .flatMap((k) => children.get(indexOf.get(k)!) ?? [])
      .filter((k) => k.get('MODELTYPE') === 'PCBLIB')
    const designatorRecord = kids.find((k) => isRecord(k, R.DESIGNATOR))
    const suffix = num(comp, 'PARTCOUNT', 2) - 1 > 1 ? String.fromCharCode(64 + num(comp, 'CURRENTPARTID', 1)) : ''
    const entry: SchComponent = {
      designator: designatorRecord?.get('TEXT') ?? '',
      libReference: comp.get('LIBREFERENCE') ?? '',
      description: comp.get('COMPONENTDESCRIPTION') ?? '',
      footprint: (models.find((k) => bool(k, 'ISCURRENT')) ?? models[0])?.get('MODELNAME') ?? '',
      parameters,
    }
    componentList.push(entry)
    const symbol = symbols[symbolOf.get(index)!]
    // The part's designator, as the board names it; the unit's letter shows in its properties.
    symbol.ref = entry.designator
    symbol.value = parameters.Value ?? parameters.Comment ?? (entry.libReference || undefined)
    const props: [string, string][] = [['Reference', entry.designator + suffix]]
    if (symbol.value) props.push(['Value', symbol.value])
    if (entry.footprint) props.push(['Footprint', entry.footprint])
    if (entry.libReference) props.push(['Library reference', entry.libReference])
    if (entry.description) props.push(['Description', entry.description])
    for (const [key, value] of Object.entries(parameters))
      if (key !== 'Value' && key !== 'Comment' && !props.some(([k]) => k === key)) props.push([key, value])
    symbol.props = props
  }
  componentList.sort((a, b) => a.designator.localeCompare(b.designator, undefined, { numeric: true }))

  for (const s of shapes) if (s.part !== undefined && !lettering.has(s)) shapeBounds(s.shape, symbols[s.part].bbox)
  for (const symbol of symbols) if (!hasArea(symbol.bbox)) symbol.bbox = { minX: 0, minY: 0, maxX: 0, maxY: 0 }

  const bounds = emptyBounds()
  for (const s of shapes) shapeBounds(s.shape, bounds)
  if (paper) {
    grow(bounds, 0, 0)
    grow(bounds, paper.width, paper.height)
  }
  if (!shapes.length) notes.push(`${name} has nothing the viewer can draw.`)

  return {
    sheet: {
      name: name
        .replace(/\\/g, '/')
        .split('/')
        .pop()!
        .replace(/\.schdoc$/i, ''),
      parent: -1,
      paper,
      shapes,
      symbols,
      pins,
      bounds,
      ...(labels.length ? { labels } : {}),
      ...(ties.length ? { ties } : {}),
    },
    links,
    harnesses,
    buses: busGroups(busLines, [
      ...busPorts.map((b) => ({ kind: 'port' as const, name: b.name, points: b.ends })),
      ...busLinks.map((b) => ({ kind: 'entry' as const, name: b.name, points: [b.p], link: b.link })),
      ...netLabelsAt
        .filter((l) => l.name.includes('['))
        .map((l) => ({ kind: 'label' as const, name: l.name, points: [l.p] })),
      ...connectors.flatMap((c) =>
        c.entries
          .filter((e) => e.name.includes('['))
          .map((e) => ({ kind: 'harness' as const, name: e.name, points: [e.p], at: `${px(e.p.x)},${py(e.p.y)}` })),
      ),
    ]),
    components: componentList,
    notes,
  }
}
