import { strokeText } from '../../vendor/kicanvas-extract.js'
import {
  emptyBounds,
  hasArea,
  shapeBounds,
  type Bounds,
  type SchPin,
  type SchShape,
  type SchSymbol,
  type Schematic,
  type Shape,
  type Sheet,
  type SheetLabel,
  type SheetLink,
} from '../model'
import { SCHEMATIC_COLORS as C } from '../palette'

// KiCad 4 and 5 schematics: the EESchema text format, with each sheet in its own .sch file and the symbols it places
// drawn from the project's -cache.lib. Coordinates are mils with y down; library drawings are mils with y up.

const MM = 0.0254
const WIRE = 0.1524
const BUS = 0.3048
const LINE = 0.1524

type Matrix = [number, number, number, number]

interface LibPin {
  name: string
  number: string
  x: number
  y: number
  length: number
  dir: string
  numberSize: number
  nameSize: number
  unit: number
  convert: number
  type: string
  hidden: boolean
}

interface LibSymbol {
  power: boolean
  offset: number
  drawNumbers: boolean
  drawNames: boolean
  items: string[][]
  pins: LibPin[]
}

interface Field {
  n: number
  text: string
  name?: string
  vertical: boolean
  x: number
  y: number
  size: number
  visible: boolean
  h: string
  v: string
}

interface Comp {
  lib: string
  ref: string
  unit: number
  convert: number
  stamp: string
  x: number
  y: number
  m: Matrix
  fields: Field[]
  refs: Map<string, string>
}

interface SheetPinSpec {
  name: string
  side: string
  x: number
  y: number
  size: number
}

interface SheetBox {
  name: string
  file: string
  stamp: string
  x: number
  y: number
  w: number
  h: number
  nameSize: number
  fileSize: number
  pins: SheetPinSpec[]
}

interface Text {
  kind: string
  x: number
  y: number
  orient: number
  size: number
  text: string
}

interface Doc {
  paper: { width: number; height: number } | null
  comps: Comp[]
  lines: { kind: 'wire' | 'bus' | 'entry'; pts: number[] }[]
  junctions: [number, number][]
  noConnects: [number, number][]
  texts: Text[]
  sheets: SheetBox[]
}

function words(line: string): string[] {
  const out: string[] = []
  const re = /"((?:[^"\\]|\\.)*)"|(\S+)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(line))) out.push(m[1] !== undefined ? m[1].replace(/\\"/g, '"') : m[2]!)
  return out
}

const n = (v: string | undefined, d = 0) => {
  const x = Number(v)
  return Number.isFinite(x) ? x : d
}

export const isLegacySchematic = (text: string) => text.trimStart().startsWith('EESchema Schematic File')
export const isLegacyLibrary = (text: string) => text.trimStart().startsWith('EESchema-LIBRARY')

function readLibrary(text: string, into: Map<string, LibSymbol>) {
  let current: LibSymbol | null = null
  let names: string[] = []
  let drawing = false
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const w = words(line)
    if (w[0] === 'DEF') {
      current = {
        power: w[9] === 'P',
        offset: n(w[4]),
        drawNumbers: w[5] !== 'N',
        drawNames: w[6] !== 'N',
        items: [],
        pins: [],
      }
      names = [w[1]!.replace(/^~/, '')]
    } else if (!current) continue
    else if (w[0] === 'ALIAS') names.push(...w.slice(1))
    else if (w[0] === 'DRAW') drawing = true
    else if (w[0] === 'ENDDRAW') drawing = false
    else if (w[0] === 'ENDDEF') {
      for (const name of names) into.set(name, current)
      current = null
    } else if (drawing && w[0] === 'X')
      current.pins.push({
        name: w[1]!,
        number: w[2]!,
        x: n(w[3]),
        y: n(w[4]),
        length: n(w[5]),
        dir: w[6]!,
        numberSize: n(w[7], 50),
        nameSize: n(w[8], 50),
        unit: n(w[9]),
        convert: n(w[10]),
        type: w[11] ?? 'P',
        hidden: (w[12] ?? '').startsWith('N'),
      })
    else if (drawing) current.items.push(w)
  }
}

function readDoc(text: string): Doc {
  const doc: Doc = { paper: null, comps: [], lines: [], junctions: [], noConnects: [], texts: [], sheets: [] }
  const lines = text.split(/\r?\n/)
  let comp: Comp | null = null
  let sheet: SheetBox | null = null
  let compLine = 0
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const w = words(line)
    const head = w[0]
    if (comp) {
      if (head === '$EndComp') {
        doc.comps.push(comp)
        comp = null
      } else if (head === 'L') {
        comp.lib = w[1] ?? ''
        comp.ref = w[2] ?? ''
      } else if (head === 'U') {
        comp.unit = n(w[1], 1)
        comp.convert = n(w[2], 1)
        comp.stamp = w[3] ?? ''
      } else if (head === 'P') {
        comp.x = n(w[1])
        comp.y = n(w[2])
      } else if (head === 'AR') {
        const path = /Path="([^"]*)"/.exec(line)?.[1]
        const ref = /Ref="([^"]*)"/.exec(line)?.[1]
        if (path && ref) comp.refs.set(path, ref)
      } else if (head === 'F') {
        comp.fields.push({
          n: n(w[1]),
          text: w[2] ?? '',
          vertical: w[3] === 'V',
          x: n(w[4]),
          y: n(w[5]),
          size: n(w[6], 50),
          visible: (w[7] ?? '0000').slice(-1) !== '1',
          h: (w[8] ?? 'C')[0]!,
          v: (w[9] ?? 'CNN')[0]!,
          name: w[10],
        })
      } else if (/^\s/.test(line) && w.length >= 3) {
        compLine++
        if (compLine === 2 && w.length >= 4) comp.m = [n(w[0]), n(w[1]), n(w[2]), n(w[3])]
      }
      continue
    }
    if (sheet) {
      if (head === '$EndSheet') {
        doc.sheets.push(sheet)
        sheet = null
      } else if (head === 'S') {
        sheet.x = n(w[1])
        sheet.y = n(w[2])
        sheet.w = n(w[3])
        sheet.h = n(w[4])
      } else if (head === 'U') sheet.stamp = w[1] ?? ''
      else if (head === 'F0') {
        sheet.name = w[1] ?? ''
        sheet.nameSize = n(w[2], 50)
      } else if (head === 'F1') {
        sheet.file = w[1] ?? ''
        sheet.fileSize = n(w[2], 50)
      } else if (head && /^F\d+$/.test(head))
        sheet.pins.push({ name: w[1] ?? '', side: w[3] ?? 'L', x: n(w[4]), y: n(w[5]), size: n(w[6], 50) })
      continue
    }
    if (head === '$Descr') doc.paper = { width: n(w[2]) * MM, height: n(w[3]) * MM }
    else if (head === '$Comp') {
      comp = {
        lib: '',
        ref: '',
        unit: 1,
        convert: 1,
        stamp: '',
        x: 0,
        y: 0,
        m: [1, 0, 0, -1],
        fields: [],
        refs: new Map(),
      }
      compLine = 0
    } else if (head === '$Sheet')
      sheet = { name: '', file: '', stamp: '', x: 0, y: 0, w: 0, h: 0, nameSize: 50, fileSize: 50, pins: [] }
    else if (head === 'Wire' || head === 'Entry') {
      const pts = words(lines[++i] ?? '').map((v) => n(v))
      if (pts.length >= 4)
        doc.lines.push({ kind: head === 'Entry' ? 'entry' : w[1] === 'Bus' ? 'bus' : 'wire', pts: pts.slice(0, 4) })
    } else if (head === 'Connection') doc.junctions.push([n(w[2]), n(w[3])])
    else if (head === 'NoConn') doc.noConnects.push([n(w[2]), n(w[3])])
    else if (head === 'Text')
      doc.texts.push({
        kind: w[1] ?? 'Notes',
        x: n(w[2]),
        y: n(w[3]),
        orient: n(w[4]),
        size: n(w[5], 50),
        text: (lines[++i] ?? '').replace(/\\n/g, '\n'),
      })
  }
  return doc
}

interface Instance {
  doc: Doc
  file: string
  path: string
  name: string
  names: string[]
  parent: number
  box?: SheetBox
}

const base = (name: string) => name.split('/').pop()!

class Drawer {
  shapes: SchShape[] = []
  symbols: SchSymbol[] = []
  pins: SchPin[] = []
  labels: SheetLabel[] = []
  links: SheetLink[] = []

  push(shape: Shape, color: string, role: SchShape['role'], part?: number, fill?: string) {
    const s: SchShape = { shape, color, role }
    if (fill) s.fill = fill
    if (part !== undefined) {
      s.part = part
      shapeBounds(shape, this.symbols[part]!.bbox)
    }
    this.shapes.push(s)
  }

  line(pts: number[], color: string, w: number, role: SchShape['role'], part?: number) {
    if (pts.length >= 4) this.push({ t: 'line', pts: new Float64Array(pts), w }, color, role, part)
  }

  text(
    text: string,
    x: number,
    y: number,
    size: number,
    color: string,
    role: SchShape['role'],
    options: { angle?: number; h?: 'left' | 'center' | 'right'; v?: 'top' | 'center' | 'bottom' } = {},
    part?: number,
  ) {
    const clean = text.replace(/~\{([^}]*)\}/g, '$1').replace(/^~$/, '')
    if (!clean.trim() || !(size > 0)) return
    const rows = clean.split('\n')
    const step = size * 1.6
    rows.forEach((row, i) => {
      const along = options.angle === 90 ? [step * i, 0] : [0, step * i]
      for (const pts of strokeText(row, x + along[0]!, y + along[1]!, {
        size,
        thickness: size / 8,
        angle: options.angle ?? 0,
        h: options.h ?? 'left',
        v: options.v ?? 'bottom',
      }))
        this.push({ t: 'line', pts, w: size / 8 }, color, role, part)
    })
  }
}

const toWorld = (c: Comp, lx: number, ly: number) =>
  [(c.x + c.m[0] * lx + c.m[1] * ly) * MM, (c.y + c.m[2] * lx + c.m[3] * ly) * MM] as const

// Where text pointing along a direction in the symbol's frame ends up on the page.
function placed(c: Comp, dx: number, dy: number) {
  const wx = c.m[0] * dx + c.m[1] * dy
  const wy = c.m[2] * dx + c.m[3] * dy
  if (Math.abs(wx) >= Math.abs(wy)) return { angle: 0, sign: wx >= 0 ? 1 : -1 }
  return { angle: 90, sign: wy <= 0 ? 1 : -1 }
}

const PIN_DIR: Record<string, [number, number]> = { R: [1, 0], L: [-1, 0], U: [0, 1], D: [0, -1] }

function drawComp(d: Drawer, c: Comp, lib: LibSymbol | undefined, ref: string) {
  const value = c.fields.find((f) => f.n === 1)?.text ?? ''
  const props: [string, string][] = []
  for (const f of c.fields) {
    if (!f.text || f.text === '~') continue
    const key =
      f.n === 0 ? 'Reference' : f.n === 1 ? 'Value' : f.n === 2 ? 'Footprint' : f.n === 3 ? 'Datasheet' : f.name
    if (key) props.push([key, f.n === 0 ? ref : f.text])
  }
  const part = d.symbols.push({ ref, value: value || undefined, bbox: emptyBounds(), props }) - 1
  const pt = (lx: number, ly: number) => toWorld(c, lx, ly)

  if (lib) {
    const ours = (unit: number, convert: number) =>
      (unit === 0 || unit === c.unit) && (convert === 0 || convert === c.convert)
    for (const w of lib.items) {
      const kind = w[0]
      if (kind === 'S') {
        if (!ours(n(w[5]), n(w[6]))) continue
        const [x1, y1, x2, y2] = [n(w[1]), n(w[2]), n(w[3]), n(w[4])]
        const ring = [pt(x1, y1), pt(x2, y1), pt(x2, y2), pt(x1, y2), pt(x1, y1)].flat()
        body(d, ring, n(w[7]), w[8], part, true)
      } else if (kind === 'P') {
        const count = n(w[1])
        if (!ours(n(w[2]), n(w[3]))) continue
        const pts: number[] = []
        for (let i = 0; i < count; i++) pts.push(...pt(n(w[5 + i * 2]), n(w[6 + i * 2])))
        body(d, pts, n(w[4]), w[5 + count * 2], part, false)
      } else if (kind === 'C') {
        if (!ours(n(w[4]), n(w[5]))) continue
        const [x, y] = pt(n(w[1]), n(w[2]))
        const r = n(w[3]) * MM
        const fill = w[7] === 'F' ? C.body : w[7] === 'f' ? C.bodyFill : undefined
        if (fill) d.push({ t: 'circle', x, y, r, w: 0 }, fill, 'symbol', part, fill)
        d.push({ t: 'circle', x, y, r, w: Math.max(n(w[6]) * MM, LINE) }, C.body, 'symbol', part)
      } else if (kind === 'A') {
        if (!ours(n(w[6]), n(w[7]))) continue
        const [cx, cy, r] = [n(w[1]), n(w[2]), n(w[3])]
        let a1 = n(w[4]) / 10
        let a2 = n(w[5]) / 10
        while (a2 - a1 > 180) a2 -= 360
        while (a1 - a2 > 180) a2 += 360
        const steps = Math.max(8, Math.ceil(Math.abs(a2 - a1) / 6))
        const pts: number[] = []
        for (let i = 0; i <= steps; i++) {
          const a = ((a1 + ((a2 - a1) * i) / steps) * Math.PI) / 180
          pts.push(...pt(cx + Math.cos(a) * r, cy + Math.sin(a) * r))
        }
        body(d, pts, n(w[8]), w[9], part, false)
      } else if (kind === 'T') {
        if (!ours(n(w[6]), n(w[7])) || w[5] === '1') continue
        const [x, y] = pt(n(w[2]), n(w[3]))
        const vertical = n(w[1]) === 900
        const dir = placed(c, vertical ? 0 : 1, vertical ? 1 : 0)
        d.text(
          w[8]!.replace(/~/g, ' '),
          x,
          y,
          n(w[4], 50) * MM,
          C.body,
          'symbol',
          { angle: dir.angle, h: 'center', v: 'center' },
          part,
        )
      }
    }
    for (const p of lib.pins) {
      if (!ours(p.unit, p.convert)) continue
      const [x, y] = pt(p.x, p.y)
      const [ux, uy] = PIN_DIR[p.dir] ?? [1, 0]
      if (!p.hidden) {
        const [ex, ey] = pt(p.x + ux * p.length, p.y + uy * p.length)
        d.line([x, y, ex, ey], C.pin, LINE, 'pin', part)
        const dir = placed(c, ux, uy)
        const h = dir.sign > 0 ? 'left' : 'right'
        if (lib.drawNames && p.name !== '~' && !lib.power) {
          if (lib.offset > 0) {
            const [nx, ny] = pt(p.x + ux * (p.length + lib.offset), p.y + uy * (p.length + lib.offset))
            d.text(p.name, nx, ny, p.nameSize * MM, C.pinName, 'pin', { angle: dir.angle, h, v: 'center' }, part)
          } else {
            const [mx, my] = pt(p.x + (ux * p.length) / 2, p.y + (uy * p.length) / 2)
            d.text(
              p.name,
              mx,
              my - (dir.angle ? 0 : 0.3),
              p.nameSize * MM,
              C.pinName,
              'pin',
              { angle: dir.angle, h: 'center', v: 'bottom' },
              part,
            )
          }
        }
        if (lib.drawNumbers && !lib.power) {
          const [mx, my] = pt(p.x + (ux * p.length) / 2, p.y + (uy * p.length) / 2)
          const v = lib.offset > 0 || !lib.drawNames ? 'bottom' : 'top'
          const lift = dir.angle ? [v === 'bottom' ? -0.3 : 0.3, 0] : [0, v === 'bottom' ? -0.3 : 0.3]
          d.text(
            p.number,
            mx + lift[0]!,
            my + lift[1]!,
            p.numberSize * MM,
            C.pinNumber,
            'pin',
            { angle: dir.angle, h: 'center', v },
            part,
          )
        }
      }
      if (lib.power) {
        // KiCad 5 names a power symbol's net after its pin, not its value.
        if (p.type === 'W') d.labels.push({ name: p.name !== '~' ? p.name : value, x, y, scope: 'global' })
        continue
      }
      if (p.hidden && p.type === 'W' && p.name !== '~') d.labels.push({ name: p.name, x, y, scope: 'global' })
      const pin: SchPin = { part, number: p.number, x, y }
      if (p.name !== '~' && p.name !== p.number) pin.name = p.name
      d.pins.push(pin)
    }
  } else {
    const [x, y] = pt(0, 0)
    d.push({ t: 'circle', x, y, r: 1.27, w: LINE }, C.body, 'symbol', part)
  }

  for (const f of c.fields) {
    if (!f.visible || !f.text || f.text === '~' || f.n > 1) continue
    const text = f.n === 0 ? ref : f.text
    if (f.n === 0 && text.startsWith('#')) continue
    const local = f.vertical ? [0, 1] : [1, 0]
    const dir = placed(c, local[0]!, local[1]!)
    const h = f.h === 'C' ? 'center' : (f.h === 'L') === dir.sign > 0 ? 'left' : 'right'
    const v = f.v === 'T' ? 'top' : f.v === 'B' ? 'bottom' : 'center'
    d.text(
      text,
      f.x * MM,
      f.y * MM,
      f.size * MM,
      f.n === 0 ? C.reference : C.value,
      'symbol',
      { angle: dir.angle, h, v },
      part,
    )
  }
}

function body(d: Drawer, pts: number[], width: number, fill: string | undefined, part: number, closed: boolean) {
  if (pts.length < 4) return
  const color = fill === 'F' ? C.body : fill === 'f' ? C.bodyFill : undefined
  if (color && pts.length >= 6) d.push({ t: 'poly', rings: [new Float64Array(pts)] }, color, 'symbol', part, color)
  d.line(closed ? pts : pts, C.body, Math.max(width * MM, LINE), 'symbol', part)
}

// Label text sits on the side away from the wire it names.
function label(d: Drawer, t: Text) {
  const x = t.x * MM
  const y = t.y * MM
  const size = t.size * MM
  const angle = t.orient === 1 || t.orient === 3 ? 90 : 0
  if (t.kind === 'Notes') {
    d.text(t.text, x, y, size, C.note, 'note', { angle, h: t.orient === 2 || t.orient === 3 ? 'right' : 'left' })
    return
  }
  const name = t.text.trim()
  if (t.kind === 'Label') {
    const h = t.orient === 0 || t.orient === 1 ? 'left' : 'right'
    const lift = angle ? [-0.25, 0] : [0, -0.25]
    d.text(name, x + lift[0]!, y + lift[1]!, size, C.labelLocal, 'label', { angle, h, v: 'bottom' })
    d.labels.push({ name, x, y, scope: 'local' })
    return
  }
  // Global and hierarchical labels: orient 0 points left, so the text runs left from the wire's end.
  const color = t.kind === 'GLabel' ? C.labelGlobal : C.labelHier
  const away = t.orient === 0 ? -1 : t.orient === 2 ? 1 : t.orient === 1 ? -1 : 1
  const gap = size * 0.9
  const h = away < 0 ? 'right' : 'left'
  const width = Math.max(name.length, 1) * size * 0.85 + gap * 1.4
  if (angle === 0) {
    d.text(name, x + away * gap, y, size, color, 'label', { h, v: 'center' })
    const far = x + away * width
    const half = size * 0.75
    d.line(
      [x, y, x + away * half, y - half, far, y - half, far, y + half, x + away * half, y + half, x, y],
      color,
      LINE,
      'label',
    )
  } else {
    const dy = away
    d.text(name, x, y + dy * gap, size, color, 'label', { angle: 90, h: dy < 0 ? 'left' : 'right', v: 'center' })
    const far = y + dy * width
    const half = size * 0.75
    d.line(
      [x, y, x - half, y + dy * half, x - half, far, x + half, far, x + half, y + dy * half, x, y],
      color,
      LINE,
      'label',
    )
  }
  d.labels.push({ name, x, y, scope: t.kind === 'GLabel' ? 'global' : 'hier' })
}

function drawSheet(inst: Instance, libs: Map<string, LibSymbol>, children: Map<SheetBox, number>): Sheet {
  const d = new Drawer()
  const { doc } = inst
  if (doc.paper) {
    const { width: w, height: h } = doc.paper
    const m = 10
    d.line([m, m, w - m, m, w - m, h - m, m, h - m, m, m], C.frame, LINE, 'frame')
  }
  for (const l of doc.lines) {
    const pts = l.pts.map((v) => v * MM)
    if (l.kind === 'bus') d.line(pts, C.bus, BUS, 'bus')
    else d.line(pts, l.kind === 'entry' ? C.wire : C.wire, WIRE, l.kind === 'entry' ? 'bus' : 'wire')
  }
  for (const [x, y] of doc.junctions)
    d.push({ t: 'circle', x: x * MM, y: y * MM, r: 0.508, w: 0 }, C.junction, 'junction', undefined, C.junction)
  for (const [x, y] of doc.noConnects) {
    const s = 25 * MM
    d.line([x * MM - s, y * MM - s, x * MM + s, y * MM + s], C.noConnect, LINE, 'note')
    d.line([x * MM - s, y * MM + s, x * MM + s, y * MM - s], C.noConnect, LINE, 'note')
  }
  for (const t of doc.texts) label(d, t)
  for (const c of doc.comps) {
    const ref = c.refs.get(`${inst.path}/${c.stamp}`) ?? c.ref
    drawComp(d, c, libs.get(c.lib.replace(':', '_')) ?? libs.get(c.lib) ?? libs.get(c.lib.split(':').pop()!), ref)
  }
  for (const box of doc.sheets) {
    const [x, y, w, h] = [box.x * MM, box.y * MM, box.w * MM, box.h * MM]
    d.line([x, y, x + w, y, x + w, y + h, x, y + h, x, y], C.sheet, LINE * 2, 'sheet')
    d.text(box.name, x, y - 0.4, box.nameSize * MM, C.sheetName, 'sheet')
    d.text(`File: ${box.file}`, x, y + h + 0.4, box.fileSize * MM, C.sheetFile, 'sheet', { v: 'top' })
    const pins = box.pins.map((p) => {
      const px = p.x * MM
      const py = p.y * MM
      const size = p.size * MM
      const inward = p.side === 'L' ? 1 : p.side === 'R' ? -1 : 0
      if (inward)
        d.text(p.name, px + inward * size * 0.8, py, size, C.labelHier, 'sheet', {
          h: inward > 0 ? 'left' : 'right',
          v: 'center',
        })
      else
        d.text(p.name, px, py + (p.side === 'T' ? 1 : -1) * size * 0.8, size, C.labelHier, 'sheet', {
          angle: 90,
          h: p.side === 'T' ? 'right' : 'left',
          v: 'center',
        })
      return { name: p.name, x: px, y: py }
    })
    const sheet = children.get(box)
    if (sheet !== undefined)
      d.links.push({ bbox: { minX: x, minY: y, maxX: x + w, maxY: y + h }, sheet, name: box.name, pins })
  }
  const bounds: Bounds = emptyBounds()
  for (const s of d.shapes) shapeBounds(s.shape, bounds)
  for (const s of d.symbols) if (!hasArea(s.bbox)) s.bbox = { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const sheet: Sheet = {
    name: inst.name,
    parent: inst.parent,
    path: inst.path || '/',
    file: inst.file,
    paper: doc.paper,
    shapes: d.shapes,
    symbols: d.symbols,
    pins: d.pins,
    links: d.links,
    bounds,
    namePath: inst.names,
  }
  if (d.labels.length) sheet.labels = d.labels
  return sheet
}

export function readLegacySchematic(files: { name: string; text: string }[], title: string): Schematic | null {
  const docs = new Map<string, Doc>()
  const libs = new Map<string, LibSymbol>()
  for (const f of files) {
    if (isLegacySchematic(f.text)) docs.set(base(f.name), readDoc(f.text))
    else if (isLegacyLibrary(f.text)) readLibrary(f.text, libs)
  }
  if (!docs.size) return null
  const referenced = new Set([...docs.values()].flatMap((doc) => doc.sheets.map((s) => base(s.file))))
  const tops = [...docs.keys()].filter((name) => !referenced.has(name))
  const root = tops.find((name) => name.replace(/\.sch$/, '') === title) ?? tops[0] ?? [...docs.keys()][0]!

  const instances: Instance[] = []
  const childOf = new Map<number, Map<SheetBox, number>>()
  const walk = (file: string, path: string, name: string, names: string[], parent: number, depth: number) => {
    const doc = docs.get(file)
    if (!doc || depth > 16) return -1
    const index = instances.push({ doc, file, path, name, names, parent }) - 1
    const children = new Map<SheetBox, number>()
    childOf.set(index, children)
    for (const box of doc.sheets) {
      const child = walk(base(box.file), `${path}/${box.stamp}`, box.name, [...names, box.name], index, depth + 1)
      if (child >= 0) children.set(box, child)
    }
    return index
  }
  walk(root, '', root.replace(/\.sch$/, ''), [], -1, 0)

  const sheets = instances.map((inst, i) => drawSheet(inst, libs, childOf.get(i)!))
  const notes: string[] = []
  if (!libs.size)
    notes.push("This schematic's -cache.lib isn't in the repository, so its symbols are drawn as circles.")
  return { title, sheets, nets: [], notes, padNetNames: true }
}
