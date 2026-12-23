import type { Board, Sheet } from '../../model'
import { SCHEMATIC_COLORS as C } from '../../palette'
import type { ProArchive, ProDocument, ProRecord } from '../../../viewers/easyeda/pro'
import { BoardBuilder, MIL, SheetBuilder, TEN_MIL, type Tags } from './build'
import { arcAround, ellipseRing, evenOdd, ovalRing, rectRing } from './geometry'

// EasyEDA Pro: one JSON array per line. Boards are in mil and schematics in 10 mil, both with y pointing up.

const POURED_SCALE = 10
const ID = /^[0-9a-f]{15,32}$/i
const MAX_POINTS = 2_000_000

const PRO_LAYERS: Record<number, string> = {
  1: 'F.Cu',
  2: 'B.Cu',
  3: 'F.SilkS',
  4: 'B.SilkS',
  5: 'F.Mask',
  6: 'B.Mask',
  7: 'F.Paste',
  8: 'B.Paste',
  9: 'F.Fab',
  10: 'B.Fab',
  11: 'Edge.Cuts',
  12: '*.Cu',
  13: 'Dwgs.User',
  14: 'User.1',
}

const FLIPPED: Record<number, number> = { 1: 2, 2: 1, 3: 4, 4: 3, 5: 6, 6: 5, 7: 8, 8: 7, 9: 10, 10: 9 }

interface Transform {
  cx: number
  cy: number
  rotation: number
  mirror: boolean
}

const IDENTITY: Transform = { cx: 0, cy: 0, rotation: 0, mirror: false }

function at(t: Transform, x: number, y: number): [number, number] {
  const px = t.mirror ? -x : x
  const rad = (t.rotation * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return [t.cx + px * cos - y * sin, t.cy + px * sin + y * cos]
}

function mapPts(t: Transform, pts: number[], scale = 1) {
  const out: number[] = []
  for (let i = 0; i + 1 < pts.length; i += 2) out.push(...at(t, pts[i] * scale, pts[i + 1] * scale))
  return out
}

function angleOf(t: Transform, local: number) {
  return t.mirror ? t.rotation - local : t.rotation + local
}

function n(rec: unknown[], index: number, fallback = 0) {
  const v = rec[index]
  const parsed = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseFloat(v) : NaN
  return Number.isFinite(parsed) ? parsed : fallback
}

function str(value: unknown) {
  return value == null ? '' : String(value)
}

// Attribute values can be formulas over the part's other attributes, such as ={Manufacturer Part}.
function resolve(value: string | undefined, lookup: (key: string) => unknown): string | undefined {
  if (!value) return undefined
  if (!value.startsWith('=')) return value
  let missing = false
  const out = value.slice(1).replace(/\{([^}]*)\}/g, (_, key: string) => {
    const found = lookup(key)
    if (typeof found !== 'string' || !found || found.startsWith('=')) missing = true
    return typeof found === 'string' ? found : ''
  })
  return missing || !out.trim() ? undefined : out
}

// Points along an arc that turns by sweep degrees from (sx, sy) to (ex, ey), the start left out.
function arcTo(sx: number, sy: number, ex: number, ey: number, sweepDeg: number, out: number[]) {
  const sweep = (sweepDeg * Math.PI) / 180
  const chord = Math.hypot(ex - sx, ey - sy)
  const half = Math.tan(sweep / 2)
  if (!chord || !Number.isFinite(half) || Math.abs(half) < 1e-9 || Math.abs(sweepDeg) >= 360) {
    out.push(ex, ey)
    return
  }
  const d = chord / 2 / half
  const cx = (sx + ex) / 2 - ((ey - sy) / chord) * d
  const cy = (sy + ey) / 2 + ((ex - sx) / chord) * d
  arcAround(cx, cy, sx, sy, sweep, out, [ex, ey])
}

type Special =
  | { t: 'circle'; x: number; y: number; r: number }
  | { t: 'ring'; pts: number[] }
  | { t: 'path'; pts: number[]; closed: boolean }

// A Pro path: x y, then "L" points, "ARC"/"CARC" sweep x y, or a whole ["CIRCLE" …] / ["R" …] / ["ELLIPSE" …] shape.
function shapesOf(data: unknown, budget: { left: number }): Special[] {
  if (!Array.isArray(data)) return []
  const list: unknown[][] =
    typeof data[0] === 'string' || typeof data[0] === 'number'
      ? [data]
      : data.filter((s): s is unknown[] => Array.isArray(s))
  const out: Special[] = []
  for (const shape of list) {
    if (budget.left <= 0) break
    const tag = typeof shape[0] === 'string' ? shape[0].toUpperCase() : ''
    if (tag === 'CIRCLE') out.push({ t: 'circle', x: n(shape, 1), y: n(shape, 2), r: Math.abs(n(shape, 3)) })
    else if (tag === 'R') {
      // ["R", x, y, width, height, rotation, cornerRadius]: (x, y) is the top-left corner with y up.
      const w = n(shape, 3)
      const h = n(shape, 4)
      const rot = n(shape, 5)
      const rad = (rot * Math.PI) / 180
      const cx = n(shape, 1) + (w / 2) * Math.cos(rad) + (h / 2) * Math.sin(rad)
      const cy = n(shape, 2) + (w / 2) * Math.sin(rad) - (h / 2) * Math.cos(rad)
      out.push({ t: 'ring', pts: rectRing(cx, cy, Math.abs(w), Math.abs(h), rot, n(shape, 6)) })
    } else if (tag === 'ELLIPSE')
      out.push({ t: 'ring', pts: ellipseRing(n(shape, 1), n(shape, 2), n(shape, 3), n(shape, 4), 0) })
    else if (typeof shape[0] === 'number' && typeof shape[1] === 'number') {
      const pts = [shape[0], shape[1]]
      let i = 2
      while (i < shape.length && pts.length < budget.left) {
        const token = shape[i]
        if (token === 'ARC' || token === 'CARC' || token === 'arc') {
          const ex = n(shape, i + 2)
          const ey = n(shape, i + 3)
          arcTo(pts[pts.length - 2], pts[pts.length - 1], ex, ey, n(shape, i + 1), pts)
          i += 4
        } else if (typeof token === 'number' && typeof shape[i + 1] === 'number') {
          pts.push(token, shape[i + 1] as number)
          i += 2
        } else if (typeof token === 'string') i += 1
        else break
      }
      budget.left -= pts.length
      const closed = pts.length >= 6 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]
      out.push({ t: 'path', pts, closed })
    }
  }
  return out
}

function proLayer(id: number, custom: Map<number, string>): string | null {
  if (PRO_LAYERS[id]) return PRO_LAYERS[id]
  if (id >= 15 && id <= 46) return `In${id - 14}.Cu`
  return custom.get(id) ?? null
}

function sections(doc: ProDocument) {
  const out: { type: string; uuid: string; title: string; records: ProRecord[] }[] = []
  let current: (typeof out)[number] | null = null
  for (const rec of doc.records) {
    if (rec[0] === 'DOCTYPE' || !current) {
      current = { type: rec[0] === 'DOCTYPE' ? str(rec[1]) : doc.docType, uuid: '', title: '', records: [] }
      out.push(current)
    }
    if (rec[0] === 'HEAD') {
      const head = rec[1] as { uuid?: unknown; title?: unknown } | null
      current.uuid = str(head?.uuid)
      current.title = str(head?.title)
    }
    current.records.push(rec)
  }
  return out
}

export function readProBoard(archive: ProArchive, doc: ProDocument, key: string, title: string): Board {
  const b = new BoardBuilder(title, MIL, true)
  const parts = sections(doc)
  const main = parts.filter((s) => /PCB/i.test(s.type)).pop() ?? parts.find((s) => /FOOTPRINT/i.test(s.type))
  const records = main?.records ?? doc.records
  const embedded = new Map(parts.filter((s) => s !== main && s.uuid).map((s) => [s.uuid, s]))
  const byTitle = new Map<string, ProDocument>()
  for (const fp of archive.footprints.values()) {
    const head = fp.records.find((r) => r[0] === 'HEAD')?.[1] as { title?: unknown } | undefined
    if (typeof head?.title === 'string') byTitle.set(head.title, fp)
  }
  const custom = new Map<number, string>()
  const labels = new Map<number, string>()
  for (const rec of records)
    if (rec[0] === 'LAYER') {
      const id = n(rec, 1)
      labels.set(id, str(rec[3]))
      if (rec[2] === 'CUSTOM') custom.set(id, `User.${custom.size + 2}`)
    }
  const budget = { left: MAX_POINTS }

  const layerOf = (raw: unknown, t: Transform): string | null => {
    let id = n([raw], 0, NaN)
    if (!Number.isFinite(id)) return null
    if (t.mirror) id = FLIPPED[id] ?? id
    const name = proLayer(id, custom)
    if (name && name !== '*.Cu' && !b.hasLayer(name)) b.layer(name, labels.get(id))
    return name
  }

  const pours = new Map<string, { layer: unknown; net: string; path: unknown; width: number }>()
  const poured = new Set<string>()
  const attrs = new Map<string, Map<string, string>>()
  const attrRecords: ProRecord[] = []
  const padNets = new Map<string, string>()
  for (const rec of records) {
    if (rec[0] === 'POUR') pours.set(str(rec[1]), { layer: rec[4], net: str(rec[3]), path: rec[8], width: n(rec, 5) })
    else if (rec[0] === 'POURED') poured.add(str(rec[2]))
    else if (rec[0] === 'PAD_NET') padNets.set(`${str(rec[1])}|${str(rec[2])}`, str(rec[3]))
    else if (rec[0] === 'ATTR') {
      attrRecords.push(rec)
      const parent = str(rec[3])
      const name = str(rec[7])
      if (!parent || !name) continue
      let m = attrs.get(parent)
      if (!m) attrs.set(parent, (m = new Map()))
      m.set(name, str(rec[8]))
    }
  }

  const fillShapes = (layer: string, data: unknown, t: Transform, tags: Tags, scale = 1) => {
    const rings: number[][] = []
    for (const shape of shapesOf(data, budget)) {
      if (shape.t === 'circle') {
        const [x, y] = at(t, shape.x * scale, shape.y * scale)
        b.circle(layer, x, y, shape.r * scale, 0, tags)
      } else if (shape.pts.length >= 6) rings.push(mapPts(t, shape.pts, scale))
    }
    for (const group of evenOdd(rings)) b.poly(layer, group, tags)
  }

  const strokeShapes = (layer: string, data: unknown, t: Transform, width: number, tags: Tags) => {
    for (const shape of shapesOf(data, budget)) {
      if (shape.t === 'circle') {
        const [x, y] = at(t, shape.x, shape.y)
        b.circle(layer, x, y, shape.r, width, tags)
      } else {
        const pts = mapPts(t, shape.pts)
        if (shape.t === 'ring') pts.push(pts[0], pts[1])
        b.line(layer, pts, width, tags)
      }
    }
  }

  const text = (
    layer: string,
    value: string,
    x: number,
    y: number,
    size: number,
    width: number,
    origin: number,
    rotation: number,
    t: Transform,
    tags: Tags,
  ) => {
    if (!value.trim() || layer === '*.Cu') return
    const o = origin - 1
    const known = Number.isInteger(o) && o >= 0 && o < 9
    const column = known ? Math.floor(o / 3) : 0
    const row = known ? o % 3 : 2
    const [px, py] = at(t, x, y)
    b.text(
      layer,
      value,
      b.x(px),
      b.y(py),
      {
        size: Math.max(size, 1) * MIL * 0.8,
        thickness: Math.max(width, 1) * MIL,
        angle: angleOf(t, rotation),
        h: (['left', 'center', 'right'] as const)[column],
        v: (['top', 'center', 'bottom'] as const)[row],
        mirror: layer.startsWith('B.'),
      },
      tags,
    )
  }

  const pad = (rec: ProRecord, t: Transform, part: number | undefined, compId: string) => {
    // ["PAD", id, group, net, layer, number, x, y, rotation, hole|null, shape, special, holeOffsetX, holeOffsetY,
    //  relativeAngle, plated, …]
    const layer = layerOf(rec[4], t)
    if (!layer) return
    const number = str(rec[5])
    const net = str(rec[3]) || padNets.get(`${compId}|${number}`) || undefined
    const tags: Tags = { kind: 'pad', net, part, pad: number || undefined }
    const x = n(rec, 6)
    const y = n(rec, 7)
    const rot = n(rec, 8)
    const shape = Array.isArray(rec[10]) ? (rec[10] as unknown[]) : null
    const hole = Array.isArray(rec[9]) ? (rec[9] as unknown[]) : null
    const [px, py] = at(t, x, y)
    let draw: ((target: string) => void) | null = null
    let reach = 0
    if (shape) {
      const kind = str(shape[0]).toUpperCase()
      const w = Math.abs(n(shape, 1))
      const h = Math.abs(n(shape, 2, w))
      reach = Math.max(w, h) / 2
      if (kind === 'POLYGON') {
        const rings = shapesOf(shape[1], budget)
          .filter((s) => s.t !== 'circle')
          .map((s) => mapPts(t, (s as { pts: number[] }).pts))
        reach = 0
        draw = (target) => b.poly(target, rings, tags)
      } else if (w > 0 && h > 0) {
        let ring: number[] | null = null
        if (kind === 'RECT' || kind === 'ROUNDRECT') {
          const corner =
            kind === 'RECT' ? (Math.min(w, h) * Math.min(Math.max(n(shape, 3), 0), 100)) / 200 : n(shape, 3)
          ring = rectRing(x, y, w, h, rot, corner)
        } else if (Math.abs(w - h) > 1e-3) ring = ovalRing(x, y, w, h, rot)
        if (ring) {
          const mapped = mapPts(t, ring)
          draw = (target) => b.poly(target, [mapped], tags)
        } else draw = (target) => b.circle(target, px, py, w / 2, 0, tags)
      }
    }
    if (draw) {
      draw(layer)
      if (layer === '*.Cu') {
        draw('F.Mask')
        draw('B.Mask')
      } else if (layer === 'F.Cu' || layer === 'B.Cu') {
        const front = layer === 'F.Cu'
        draw(front ? 'F.Mask' : 'B.Mask')
        if (!hole) draw(front ? 'F.Paste' : 'B.Paste')
      }
    }
    if (hole) {
      const w = Math.abs(n(hole, 1))
      const h = Math.abs(n(hole, 2, w))
      const plated = rec[15] !== 0 && rec[15] !== false
      const r = Math.min(w, h) / 2
      const base = { r, plated, part, pad: number || undefined, net, reach: plated && reach > r ? reach : undefined }
      if (Math.abs(w - h) > 1e-3) {
        const half = (Math.max(w, h) - Math.min(w, h)) / 2
        const along = w > h ? [half, 0] : [0, half]
        const rad = (rot * Math.PI) / 180
        const dx = along[0] * Math.cos(rad) - along[1] * Math.sin(rad)
        const dy = along[0] * Math.sin(rad) + along[1] * Math.cos(rad)
        const [ax, ay] = at(t, x - dx, y - dy)
        const [bx, by] = at(t, x + dx, y + dy)
        b.hole({ ...base, x: ax, y: ay, x2: bx, y2: by })
      } else b.hole({ ...base, x: px, y: py })
    }
  }

  const record = (rec: ProRecord, t: Transform, part: number | undefined, compId: string) => {
    if (b.full || budget.left <= 0) return
    const tag = rec[0]
    const tags = (kind: Tags['kind'], net?: unknown): Tags => ({ kind, net: str(net) || undefined, part })
    switch (tag) {
      case 'LINE':
      case 'ARC': {
        // ["LINE", id, group, net, layer, x1, y1, x2, y2, width] and ["ARC", …, x2, y2, sweep, width]
        const layer = layerOf(rec[4], t)
        if (!layer) return
        const pts = [n(rec, 5), n(rec, 6)]
        if (tag === 'ARC') arcTo(pts[0], pts[1], n(rec, 7), n(rec, 8), n(rec, 9), pts)
        else pts.push(n(rec, 7), n(rec, 8))
        const width = n(rec, tag === 'ARC' ? 10 : 9, 1)
        b.line(layer, mapPts(t, pts), width, tags(layer.endsWith('.Cu') ? 'track' : 'graphic', rec[3]))
        return
      }
      case 'VIA': {
        // ["VIA", id, group, net, rule, x, y, holeDiameter, viaDiameter, …]
        const [x, y] = at(t, n(rec, 5), n(rec, 6))
        const r = n(rec, 8) / 2
        b.circle('*.Cu', x, y, r, 0, tags('via', rec[3]))
        if (n(rec, 7) > 0)
          b.hole({ x, y, r: n(rec, 7) / 2, reach: r, plated: true, via: true, net: str(rec[3]) || undefined })
        return
      }
      case 'PAD':
        pad(rec, t, part, compId)
        return
      case 'FILL': {
        // ["FILL", id, group, net, layer, width, style, path]
        const layer = layerOf(rec[4], t)
        if (layer && layer !== '*.Cu') fillShapes(layer, rec[7], t, tags('graphic', rec[3]))
        return
      }
      case 'POLY': {
        // ["POLY", id, group, net, layer, width, path]
        const layer = layerOf(rec[4], t)
        if (layer && layer !== '*.Cu')
          strokeShapes(layer, rec[6], t, Math.max(n(rec, 5, 1), 0), tags('graphic', rec[3]))
        return
      }
      case 'REGION': {
        // ["REGION", id, group, layer, width, [rules], path]: keep-out areas, drawn as outlines.
        if (layerOf(rec[3], t)) strokeShapes('Cmts.User', rec[6], t, Math.max(n(rec, 4, 1), 4), tags('graphic'))
        return
      }
      case 'POURED': {
        // ["POURED", id, pour, ?, filled, [rings …]] in tenths of the board's units.
        const pour = pours.get(str(rec[2]))
        const layer = pour ? layerOf(pour.layer, t) : null
        if (!pour || !layer || layer === '*.Cu') return
        fillShapes(layer, rec[5], t, tags('zone', pour.net), POURED_SCALE)
        return
      }
      case 'STRING': {
        // ["STRING", id, group, layer, x, y, text, font, size, width, bold, italic, origin, rotation, …]
        const layer = layerOf(rec[3], t)
        if (layer)
          text(layer, str(rec[6]), n(rec, 4), n(rec, 5), n(rec, 8, 45), n(rec, 9, 6), n(rec, 12, 3), n(rec, 13), t, {
            part,
          })
        return
      }
      case 'DIMENSION': {
        const layer = layerOf(rec[3], t)
        const pts = Array.isArray(rec[8]) ? (rec[8] as unknown[]).map((v) => n([v], 0)) : []
        if (layer && layer !== '*.Cu') b.line(layer, mapPts(t, pts), 4, tags('graphic'))
        return
      }
      case 'IMAGE':
        image(rec, t, part)
        return
    }
  }

  const image = (rec: ProRecord, t: Transform, part: number | undefined) => {
    // ["IMAGE", id, group, layer, x, y, width, height, rotation, mirror, path]
    const layer = layerOf(rec[3], t)
    if (!layer || layer === '*.Cu') return
    const shapes = shapesOf(rec[10], budget)
    let minX = Infinity
    let maxX = -Infinity
    let minY = Infinity
    let maxY = -Infinity
    for (const s of shapes)
      if (s.t !== 'circle')
        for (let i = 0; i < s.pts.length; i += 2) {
          minX = Math.min(minX, s.pts[i])
          maxX = Math.max(maxX, s.pts[i])
          minY = Math.min(minY, s.pts[i + 1])
          maxY = Math.max(maxY, s.pts[i + 1])
        }
    if (!Number.isFinite(minX)) return
    const sx = n(rec, 6) / (maxX - minX || 1)
    const sy = n(rec, 7) / (maxY - minY || 1)
    const rad = (n(rec, 8) * Math.PI) / 180
    const mirror = rec[9] === 1 || rec[9] === true
    const placed: Transform = { cx: n(rec, 4), cy: n(rec, 5), rotation: 0, mirror: false }
    const rings = shapes
      .filter((s) => s.t !== 'circle')
      .map((s) => {
        const pts = (s as { pts: number[] }).pts
        const out: number[] = []
        for (let i = 0; i < pts.length; i += 2) {
          const dx = (mirror ? maxX - pts[i] : pts[i] - minX) * sx
          const dy = (pts[i + 1] - maxY) * sy
          const [x, y] = at(placed, dx * Math.cos(rad) - dy * Math.sin(rad), dx * Math.sin(rad) + dy * Math.cos(rad))
          out.push(...at(t, x, y))
        }
        return out
      })
    for (const group of evenOdd(rings)) b.poly(layer, group, { part })
  }

  for (const rec of records) record(rec, IDENTITY, undefined, '')

  // Copper areas that were never poured: only their outline, like an unfilled zone.
  let unpoured = 0
  for (const [id, pour] of pours) {
    if (poured.has(id)) continue
    unpoured++
    strokeShapes('Dwgs.User', pour.path, IDENTITY, Math.max(pour.width, 4), {})
  }
  if (unpoured)
    b.notes.push(
      `${unpoured === 1 ? 'A copper area has' : `${unpoured} copper areas have`} no saved pour, so only the outline is drawn, on Dwgs.User.`,
    )

  // Component designators and other shown attributes, placed on the board.
  for (const rec of attrRecords) {
    // ["ATTR", id, group, parent, layer, x, y, key, value, keyVisible, valueVisible, font, size, width, bold, italic,
    //  origin, rotation, …]
    if ((rec[10] !== 1 && rec[10] !== true) || ID.test(str(rec[8]))) continue
    if (typeof rec[5] !== 'number' || typeof rec[6] !== 'number') continue
    const layer = layerOf(rec[4], IDENTITY)
    if (!layer) continue
    text(layer, str(rec[8]), rec[5], rec[6], n(rec, 12, 45), n(rec, 13, 6), n(rec, 16, 3), n(rec, 17), IDENTITY, {})
  }

  let missing = 0
  for (const rec of records) {
    if (b.full || rec[0] !== 'COMPONENT') continue
    // ["COMPONENT", id, group, layer, x, y, rotation, attrs, …]
    const id = str(rec[1])
    const own = attrs.get(id) ?? new Map<string, string>()
    const placed = (rec[7] ?? {}) as Record<string, unknown>
    const device = archive.projectInfo?.devices?.get(own.get('Device') ?? '')
    const fpKey = own.get('Footprint') || device?.get('Footprint') || ''
    const footprint =
      embedded.get(`${key}_${id}`)?.records ??
      archive.footprints.get(fpKey)?.records ??
      byTitle.get(fpKey)?.records ??
      (typeof placed['Origin Footprint'] === 'string' ? byTitle.get(placed['Origin Footprint'])?.records : undefined)
    const bottom = n(rec, 3) === 2
    const t: Transform = { cx: n(rec, 4), cy: n(rec, 5), rotation: n(rec, 6), mirror: bottom }
    const fpTitle = (footprint?.find((r) => r[0] === 'HEAD')?.[1] as { title?: unknown } | undefined)?.title
    const part = b.part({
      ref: own.get('Designator') ?? '',
      value: resolve(
        own.get('Name') || own.get('Value') || str(placed.Value) || device?.get('Name') || device?.get('Value'),
        (k) => own.get(k) ?? placed[k] ?? device?.get(k),
      ),
      footprint: typeof fpTitle === 'string' && fpTitle ? fpTitle : str(placed['Origin Footprint']) || undefined,
      side: bottom ? 'bottom' : 'top',
      x: t.cx,
      y: t.cy,
      rotation: t.rotation,
    })
    if (!footprint) {
      if (own.size || Object.keys(placed).length) missing++
      continue
    }
    for (const fp of footprint) {
      if (fp[0] === 'LAYER' || fp[0] === 'ATTR') continue
      record(fp, t, part, id)
    }
  }
  if (missing)
    b.notes.push(
      `${missing === 1 ? 'One part has' : `${missing} parts have`} no footprint in this file, so ${missing === 1 ? 'it is' : 'they are'} not drawn.`,
    )
  return b.finish()
}

// Schematics

interface FontStyle {
  size: number | null
  valign: number | null
  halign: number | null
}

interface TableInfo {
  x: number
  y: number
  rows: number[]
  cols: number[]
  covered: Set<string>
}

const WIRE = 0.1524
const BODY = 0.254
const TEXT_SIZE = 8
// Pro sizes schematic text by its full height in 10 mil units; KiCad's stroke font is sized by its capital height.
const TEXT_SCALE = TEN_MIL * 0.62
const DRAWING_SYMBOL = 20
const MAX_SPAN = 64
const PAGE_SIZES: Record<string, [number, number]> = {
  A0: [4681, 3311],
  A1: [3311, 2339],
  A2: [2339, 1654],
  A3: [1654, 1169],
  A4: [1169, 827],
  A5: [827, 583],
}

function optional(value: unknown): number | null {
  const v = typeof value === 'string' ? Number.parseFloat(value) : value
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

function shown(value: unknown) {
  return value === true || value === 1 || value === '1'
}

function fontStyles(doc: ProDocument) {
  const styles = new Map<string, FontStyle>()
  for (const rec of doc.records)
    if (rec[0] === 'FONTSTYLE')
      styles.set(str(rec[1]), { size: optional(rec[5]), valign: optional(rec[10]), halign: optional(rec[11]) })
  return styles
}

function rotated(x: number, y: number, w: number, h: number, angle: number): number[] {
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ].flatMap(([dx, dy]) => [x + dx * cos - dy * sin, y + dx * sin + dy * cos])
}

function threePointArc(x1: number, y1: number, xm: number, ym: number, x2: number, y2: number): number[] {
  const d = 2 * (x1 * (ym - y2) + xm * (y2 - y1) + x2 * (y1 - ym))
  if (Math.abs(d) < 1e-9) return [x1, y1, x2, y2]
  const s1 = x1 * x1 + y1 * y1
  const sm = xm * xm + ym * ym
  const s2 = x2 * x2 + y2 * y2
  const cx = (s1 * (ym - y2) + sm * (y2 - y1) + s2 * (y1 - ym)) / d
  const cy = (s1 * (x2 - xm) + sm * (x1 - x2) + s2 * (xm - x1)) / d
  const tau = Math.PI * 2
  const start = Math.atan2(y1 - cy, x1 - cx)
  const turn = (x: number, y: number) => (((Math.atan2(y - cy, x - cx) - start) % tau) + tau) % tau
  let sweep = turn(x2, y2)
  if (turn(xm, ym) > sweep) sweep -= tau
  const out = [x1, y1]
  arcAround(cx, cy, x1, y1, sweep, out, [x2, y2])
  return out
}

function attrColor(key: string) {
  if (key === 'Designator') return C.reference
  if (key === 'Name' || key === 'Value' || key === 'Global Net Name') return C.value
  if (key === 'NET') return C.labelLocal
  if (key === 'NAME') return C.pinName
  if (key === 'NUMBER') return C.pinNumber
  return C.fields
}

export function readProSheet(archive: ProArchive, doc: ProDocument, name: string, path: string): Sheet {
  const s = new SheetBuilder(TEN_MIL, true)
  const styles = fontStyles(doc)

  const text = (
    t: Transform,
    x: number,
    y: number,
    rotation: number,
    value: string,
    style: FontStyle | undefined,
    color: string,
    role: 'text' | 'symbol' | 'pin' | 'label' | 'note' | 'frame',
    part?: number,
  ) => {
    if (!value) return
    const [px, py] = at(t, x, y)
    let angle = ((angleOf(t, rotation) % 360) + 360) % 360
    let h = style?.halign ?? 0
    let v = style?.valign ?? 2
    if (t.mirror) h = 2 - h
    // Keep text readable, as both editors do.
    if (angle > 90 && angle <= 270) {
      angle -= 180
      h = 2 - h
      v = 2 - v
    }
    s.text(
      value,
      px,
      py,
      {
        size: (style?.size || TEXT_SIZE) * TEXT_SCALE,
        angle,
        h: (['left', 'center', 'right'] as const)[h] ?? 'left',
        v: (['top', 'center', 'bottom'] as const)[v] ?? 'bottom',
      },
      color,
      role,
      part,
    )
  }

  const outline = (t: Transform, ring: number[], color: string, role: 'symbol' | 'note' | 'frame', part?: number) =>
    s.line(mapPts(t, ring), color, BODY, role, part, true)

  const shape = (
    rec: ProRecord,
    t: Transform,
    color: string,
    role: 'symbol' | 'note' | 'frame',
    part: number | undefined,
    styleMap: Map<string, FontStyle>,
  ): boolean => {
    switch (rec[0]) {
      case 'POLY':
      case 'LINE': {
        // ["POLY", id, [x1, y1, x2, y2, …], closed, style]
        const flat = Array.isArray(rec[2]) ? (rec[2] as unknown[]) : rec.slice(2)
        const pts: number[] = []
        for (let i = 0; i + 1 < flat.length; i += 2) {
          if (typeof flat[i] !== 'number' || typeof flat[i + 1] !== 'number') break
          pts.push(flat[i] as number, flat[i + 1] as number)
        }
        s.line(mapPts(t, pts), color, BODY, role, part, rec[0] === 'POLY' && shown(rec[3]))
        return true
      }
      case 'RECT': {
        // ["RECT", id, x1, y1, x2, y2, rx, ry, rotation, style]
        const x1 = n(rec, 2)
        const y1 = n(rec, 3)
        const ring = rotated(x1, y1, n(rec, 4) - x1, n(rec, 5) - y1, n(rec, 8))
        if (role === 'symbol') s.fill([mapPts(t, ring)], C.bodyFill, role, part)
        outline(t, ring, color, role, part)
        return true
      }
      case 'CIRCLE': {
        const [x, y] = at(t, n(rec, 2), n(rec, 3))
        s.circle(x, y, Math.abs(n(rec, 4)), color, BODY, role, part)
        return true
      }
      case 'ELLIPSE':
        outline(
          t,
          ellipseRing(n(rec, 2), n(rec, 3), Math.abs(n(rec, 4)), Math.abs(n(rec, 5)), n(rec, 6)),
          color,
          role,
          part,
        )
        return true
      case 'ARC':
        s.line(
          mapPts(t, threePointArc(n(rec, 2), n(rec, 3), n(rec, 4), n(rec, 5), n(rec, 6), n(rec, 7))),
          color,
          BODY,
          role,
          part,
        )
        return true
      case 'TEXT':
        if (typeof rec[5] === 'string')
          text(
            t,
            n(rec, 2),
            n(rec, 3),
            n(rec, 4),
            rec[5],
            styleMap.get(str(rec[6])),
            role === 'symbol' ? C.fields : color,
            role,
            part,
          )
        return true
    }
    return false
  }

  const attrsOf = new Map<string, Map<string, string>>()
  const placedOf = new Map<string, Map<string, ProRecord>>()
  for (const rec of doc.records)
    if (rec[0] === 'ATTR') {
      const parent = str(rec[2])
      const key = str(rec[3])
      if (!parent || !key) continue
      let m = attrsOf.get(parent)
      if (!m) attrsOf.set(parent, (m = new Map()))
      m.set(key, rec[4] == null ? '' : str(rec[4]))
      let r = placedOf.get(parent)
      if (!r) placedOf.set(parent, (r = new Map()))
      r.set(key, rec)
    }

  const symbol = (
    sym: ProDocument,
    placement: Transform,
    attrs: Map<string, string>,
    partId: string,
    part: number | undefined,
    placedAttrs: Map<string, ProRecord> = new Map(),
    netName?: string,
  ) => {
    const symStyles = fontStyles(sym)
    const pinText = new Map<string, Map<string, string>>()
    for (const r of sym.records)
      if (r[0] === 'ATTR' && (r[3] === 'NUMBER' || r[3] === 'NAME') && typeof r[4] === 'string') {
        let m = pinText.get(str(r[2]))
        if (!m) pinText.set(str(r[2]), (m = new Map()))
        m.set(str(r[3]), r[4])
      }
    const filtered = sym.records.some((r) => r[0] === 'PART' && r[1] === partId)
    const hiddenPins = new Set<string>()
    const tables = new Map<string, TableInfo>()
    const drawing = sym.records.some(
      (r) => r[0] === 'HEAD' && (r[1] as { symbolType?: unknown } | null)?.symbolType === DRAWING_SYMBOL,
    )
    const role = drawing ? 'frame' : 'symbol'
    const ink = drawing ? C.frame : C.body
    const t = drawing ? frame(sym, placement, attrs) : placement
    let current = ''
    for (const rec of sym.records) {
      if (s.full) return
      if (rec[0] === 'PART') current = str(rec[1])
      if (filtered && current !== partId) continue
      switch (rec[0]) {
        case 'PIN': {
          // ["PIN", id, display, electric, x, y, length, rotation, …]
          if (rec[2] === 0 || rec[2] === false) {
            hiddenPins.add(str(rec[1]))
            break
          }
          const x = n(rec, 4)
          const y = n(rec, 5)
          const len = n(rec, 6, 10)
          const rad = (n(rec, 7) * Math.PI) / 180
          s.line(mapPts(t, [x, y, x + len * Math.cos(rad), y + len * Math.sin(rad)]), C.pin, WIRE, 'pin', part)
          // The pin's own end, (x, y), is where wires meet it; a net port's pin names the net it touches.
          const [px, py] = mapPts(t, [x, y])
          const texts = pinText.get(str(rec[1]))
          if (netName) s.netLabel(netName, px!, py!)
          else if (part !== undefined) s.pin(part, texts?.get('NUMBER') ?? '', texts?.get('NAME'), px!, py!)
          break
        }
        case 'ATTR': {
          // ["ATTR", id, parent, key, value, keyVisible, valueVisible, x, y, rotation, style]
          // A part's own value replaces the symbol's; when the part gives it no place of its own (a net port's name,
          // a title block's fields) it goes where the symbol puts it, shown unless the part hides it.
          const key = str(rec[3])
          const placed = rec[2] === '' ? placedAttrs.get(key) : undefined
          if (placed && typeof placed[7] === 'number' && typeof placed[8] === 'number') break
          const value = placed ? placed[4] : rec[4]
          const visible = placed && placed[6] != null ? placed[6] : rec[6]
          if (typeof value !== 'string' || !shown(visible) || hiddenPins.has(str(rec[2])) || ID.test(value)) break
          if (typeof rec[7] !== 'number' || typeof rec[8] !== 'number') break
          const pinText = key === 'NAME' || key === 'NUMBER'
          text(
            t,
            rec[7],
            rec[8],
            n(rec, 9),
            value,
            symStyles.get(str(rec[10])),
            drawing ? C.frame : attrColor(key),
            pinText ? 'pin' : role,
            part,
          )
          break
        }
        case 'TABLE': {
          if (drawing && attrs.get('Title Block') === '0') break
          const sizes = (v: unknown) => (Array.isArray(v) ? v.map((x) => optional(x) ?? 0) : [])
          tables.set(str(rec[1]), {
            x: n(rec, 2),
            y: n(rec, 3),
            rows: sizes(rec[4]),
            cols: sizes(rec[5]),
            covered: new Set(),
          })
          break
        }
        case 'TABEL_CELL':
          cell(rec, tables.get(str(rec[2])), t, attrs, symStyles)
          break
        default:
          shape(rec, t, ink, role, part, symStyles)
      }
    }
  }

  const frame = (sym: ProDocument, t: Transform, attrs: Map<string, string>): Transform => {
    // Drawing frames are laid out for their native page; the border and title block follow the sheet's own size.
    const page = PAGE_SIZES[attrs.get('Page Size') ?? '']
    const width = optional(attrs.get('Width')) ?? page?.[0]
    const height = optional(attrs.get('Height')) ?? page?.[1]
    if (!width || !height) return t
    const blade = Math.max(0, optional(attrs.get('Blade Width')) ?? 0)
    outline(t, rotated(0, 0, width, height, 0), C.frame, 'frame')
    if (blade > 0 && blade * 2 < Math.min(width, height))
      outline(t, rotated(blade, blade, width - blade * 2, height - blade * 2, 0), C.frame, 'frame')
    const box = sym.records.find((r) => r[0] === 'PART')?.[2] as { BBOX?: unknown } | undefined
    const bbox = Array.isArray(box?.BBOX) ? box.BBOX.map(optional) : []
    if (bbox.length < 4 || bbox.some((v) => v === null)) return t
    const [, y1, x2, y2] = bbox as number[]
    return { ...t, cx: t.cx + width - (x2 + Math.min(y1, y2)) }
  }

  const cell = (
    rec: ProRecord,
    table: TableInfo | undefined,
    t: Transform,
    attrs: Map<string, string>,
    symStyles: Map<string, FontStyle>,
  ) => {
    // ["TABEL_CELL", id, table, text, row, column, rowSpan, columnSpan, borders ×4, style]
    if (!table) return
    const row = n(rec, 4)
    const col = n(rec, 5)
    if (
      row < 0 ||
      col < 0 ||
      row >= table.rows.length ||
      col >= table.cols.length ||
      table.covered.has(`${row},${col}`)
    )
      return
    const rowSpan = Math.min(MAX_SPAN, Math.max(1, n(rec, 6, 1)))
    const colSpan = Math.min(MAX_SPAN, Math.max(1, n(rec, 7, 1)))
    for (let r = row; r < row + rowSpan; r++) for (let c = col; c < col + colSpan; c++) table.covered.add(`${r},${c}`)
    const sum = (list: number[], from: number, to: number) => list.slice(from, to).reduce((a, b) => a + b, 0)
    const x = table.x + sum(table.cols, 0, col)
    const top = table.y - sum(table.rows, 0, row)
    const width = sum(table.cols, col, col + colSpan)
    const height = sum(table.rows, row, row + rowSpan)
    outline(t, rotated(x, top, width, -height, 0), C.frame, 'frame')
    const raw = str(rec[3])
    const value = raw.startsWith('=')
      ? raw.slice(1).replace(/\{([^}]*)\}/g, (_, key: string) => attrs.get(key) ?? '')
      : raw
    if (!value) return
    const style = symStyles.get(str(rec[12]))
    const halign = style?.halign ?? 0
    const valign = style?.valign ?? 1
    const tx = halign === 1 ? x + width / 2 : halign === 2 ? x + width - 3 : x + 3
    const ty = valign === 0 ? top - 2 : valign === 2 ? top - height + 2 : top - height / 2
    text(t, tx, ty, 0, value, { size: style?.size ?? null, halign, valign }, C.frame, 'frame')
  }

  for (const rec of doc.records) {
    if (s.full) break
    switch (rec[0]) {
      case 'WIRE':
      case 'BUS': {
        // ["WIRE", id, [[x1, y1, x2, y2, …], …], style]
        const segments = rec[2]
        if (!Array.isArray(segments)) break
        for (const seg of segments) {
          if (!Array.isArray(seg) || seg.length < 4) continue
          const pts = seg.map((v) => n([v], 0))
          if (rec[0] === 'WIRE') {
            const mapped = mapPts(IDENTITY, pts)
            s.line(mapped, C.wire, WIRE, 'wire')
            // EasyEDA Pro keeps each wire's net name on the wire itself.
            const net = attrsOf.get(str(rec[1]))?.get('NET')
            if (net) s.netLabel(net, mapped[0]!, mapped[1]!)
          } else s.line(mapPts(IDENTITY, pts), C.bus, WIRE * 3, 'bus')
        }
        break
      }
      case 'COMPONENT': {
        // ["COMPONENT", id, partId, x, y, rotation, mirror, …]
        const id = str(rec[1])
        const attrs = attrsOf.get(id)
        const device = archive.projectInfo?.devices?.get(attrs?.get('Device') ?? '')
        const symbolId = attrs?.get('Symbol') || archive.projectInfo?.deviceSymbols?.get(attrs?.get('Device') ?? '')
        const sym = attrs && archive.symbols.get(symbolId ?? '')
        if (!sym || !attrs) break
        const drawing = sym.records.some(
          (r) => r[0] === 'HEAD' && (r[1] as { symbolType?: unknown } | null)?.symbolType === DRAWING_SYMBOL,
        )
        let part: number | undefined
        if (!drawing) {
          const ref = attrs.get('Designator') ?? ''
          const value = resolve(
            attrs.get('Name') || attrs.get('Value') || attrs.get('Global Net Name') || device?.get('Name'),
            (k) => attrs.get(k) ?? device?.get(k),
          )
          const props: [string, string][] = []
          for (const [key, value] of attrs)
            if (
              value &&
              !ID.test(value) &&
              key !== 'Symbol' &&
              key !== 'Device' &&
              !/^(Unique ID|Channel ID|Group ID|Reuse Block)$/.test(key)
            )
              props.push([key === 'Designator' ? 'Reference' : key, value])
          part = s.symbol({ ref, value, props })
        }
        const t: Transform = { cx: n(rec, 3), cy: n(rec, 4), rotation: n(rec, 5), mirror: shown(rec[6]) }
        // A part with no designator, such as a GND or VCC flag, is a net port named by its Name.
        const port =
          !drawing && !attrs.get('Designator') ? attrs.get('Global Net Name') || attrs.get('Name') : undefined
        symbol(sym, t, attrs, str(rec[2]), part, placedOf.get(id), port || undefined)
        break
      }
      case 'JUNCTION':
      case 'NETLABEL':
      case 'NETPORT': {
        const [x, y] = at(IDENTITY, n(rec, 3), n(rec, 4))
        s.circle(x, y, 0.4572 / TEN_MIL, C.junction, 0, 'junction', undefined, C.junction)
        break
      }
      case 'ATTR': {
        // Values that are ids (of a device or footprint) mean nothing on the page. An unset visibility is the default,
        // which shows a placed value, such as a net port's name.
        const value = rec[4]
        if (typeof rec[7] !== 'number' || typeof rec[8] !== 'number') break
        if (typeof value !== 'string' || !(shown(rec[6]) || rec[6] == null) || ID.test(value)) break
        const key = str(rec[3])
        text(
          IDENTITY,
          rec[7],
          rec[8],
          n(rec, 9),
          value,
          styles.get(str(rec[10])),
          attrColor(key),
          key === 'NET' ? 'label' : 'text',
        )
        break
      }
      default:
        shape(rec, IDENTITY, C.note, 'note', undefined, styles)
    }
  }
  return s.finish(name, path)
}
