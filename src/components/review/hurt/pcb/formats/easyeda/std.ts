import type { Board, Sheet } from '../../model'
import { SCHEMATIC_COLORS as C } from '../../palette'
import { BoardBuilder, SheetBuilder, TEN_MIL, type Tags } from './build'
import { circleRing, evenOdd, numbers, ovalRing, rectRing, svgPath } from './geometry'

// EasyEDA Standard: JSON documents whose shapes are "~"-separated strings, in units of 10 mil with y pointing down.

type Fields = Record<string, unknown>

export interface StdDocument {
  label: string
  kind: 'schematic' | 'pcb'
  record: Fields
}

const STD_LAYERS: Record<string, string> = {
  '1': 'F.Cu',
  '2': 'B.Cu',
  '3': 'F.SilkS',
  '4': 'B.SilkS',
  '5': 'F.Paste',
  '6': 'B.Paste',
  '7': 'F.Mask',
  '8': 'B.Mask',
  '10': 'Edge.Cuts',
  '11': '*.Cu',
  '12': 'Dwgs.User',
  '13': 'F.Fab',
  '14': 'B.Fab',
  '15': 'User.1',
}

function asRecord(value: unknown): Fields | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Fields) : null
}

function shapeRecord(entry: unknown): Fields | null {
  const nested = asRecord(entry)
  if (!nested) return null
  if (Array.isArray(nested.shape)) return nested
  try {
    const data = typeof nested.dataStr === 'string' ? asRecord(JSON.parse(nested.dataStr)) : asRecord(nested.dataStr)
    return data && Array.isArray(data.shape) ? data : null
  } catch {
    return null
  }
}

function docKind(record: Fields, fallback: StdDocument['kind'] | null): StdDocument['kind'] | null {
  const head = asRecord(record.head)
  const type = String(head?.docType ?? record.docType ?? '')
  if (type === '3' || type === '4') return 'pcb'
  if (type === '1' || type === '2') return 'schematic'
  if (fallback) return fallback
  const first = (record.shape as unknown[]).find((s) => typeof s === 'string') as string | undefined
  if (!first) return null
  return /^(TRACK|PAD|VIA|COPPERAREA|SOLIDREGION|HOLE)~/.test(first) || /~(TRACK|PAD|VIA)~/.test(first.slice(0, 2000))
    ? 'pcb'
    : 'schematic'
}

// Every drawable document in a file: a single board or sheet, or a project export listing schematics and boards.
export function listStdDocuments(value: unknown, name: string): StdDocument[] {
  const record = asRecord(value)
  if (!record) return []
  if (Array.isArray(record.shape)) {
    const kind = docKind(record, null)
    return kind && record.shape.length > 0 ? [{ label: name, kind, record }] : []
  }
  const documents: StdDocument[] = []
  for (const [kind, list] of [
    ['schematic', record.schematics],
    ['pcb', record.pcbs],
  ] as const) {
    if (!Array.isArray(list)) continue
    list.forEach((entry, index) => {
      const document = shapeRecord(entry)
      if (!document || (document.shape as unknown[]).length === 0) return
      const title = asRecord(entry)?.title
      documents.push({
        label: typeof title === 'string' && title ? title : `${kind === 'pcb' ? 'PCB' : 'Sheet'} ${index + 1}`,
        kind: docKind(document, kind) ?? kind,
        record: document,
      })
    })
  }
  return documents
}

function shapeStrings(record: Fields): string[] {
  return (record.shape as unknown[]).filter((s): s is string => typeof s === 'string')
}

function num(value: string | undefined, fallback = 0) {
  const n = Number.parseFloat(value ?? '')
  return Number.isFinite(n) ? n : fallback
}

function decode(value: string) {
  return value
    .replace(/\\n/g, '\n')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
}

function fieldsOf(line: string) {
  const parts = line.split('~')
  // The oldest files separate a shape's fields with "_" rather than "~".
  return parts.length > 1 ? parts : (parts[0] ?? '').split('_')
}

function bbox(pts: number[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (let i = 0; i < pts.length; i += 2) {
    minX = Math.min(minX, pts[i])
    maxX = Math.max(maxX, pts[i])
    minY = Math.min(minY, pts[i + 1])
    maxY = Math.max(maxY, pts[i + 1])
  }
  return { minX, minY, maxX, maxY }
}

function cPara(value: string | undefined) {
  const out = new Map<string, string>()
  const parts = (value ?? '').split('`')
  for (let i = 0; i + 1 < parts.length; i += 2) if (parts[i]) out.set(parts[i], parts[i + 1])
  return out
}

// Boards

export function readStdBoard(record: Fields, title: string): Board {
  const b = new BoardBuilder(title, TEN_MIL, false)
  const labels = new Map<string, string>()
  if (Array.isArray(record.layers))
    for (const entry of record.layers) {
      if (typeof entry !== 'string') continue
      const [id, name] = entry.split('~')
      if (id && name) labels.set(id, name)
    }
  const layerName = (id: string | undefined): string | null => {
    if (!id) return null
    const n = Number(id)
    const name = n >= 21 && n <= 52 ? `In${n - 20}.Cu` : (STD_LAYERS[id] ?? null)
    if (name && name !== '*.Cu' && !b.hasLayer(name)) b.layer(name, labels.get(id))
    return name
  }
  let unpoured = 0

  const shape = (line: string, part: number | undefined, side: { top: number; bottom: number }) => {
    const f = fieldsOf(line)
    const type = (f[0] ?? '').toUpperCase()
    const tags = (kind: Tags['kind'], net?: string): Tags => ({ kind, net: net || undefined, part })
    switch (type) {
      case 'TRACK': {
        const layer = layerName(f[2])
        if (!layer) return
        b.line(layer, numbers(f[4] ?? ''), num(f[1], 1), tags(layer.endsWith('.Cu') ? 'track' : 'graphic', f[3]))
        return
      }
      case 'ARC': {
        const layer = layerName(f[2])
        if (!layer) return
        for (const p of svgPath(f[4] ?? ''))
          b.line(layer, p.pts, num(f[1], 1), tags(layer.endsWith('.Cu') ? 'track' : 'graphic', f[3]))
        return
      }
      case 'CIRCLE': {
        const layer = layerName(f[5])
        if (layer) b.circle(layer, num(f[1]), num(f[2]), Math.abs(num(f[3])), num(f[4], 1), tags('graphic'))
        return
      }
      case 'RECT': {
        const layer = layerName(f[5])
        const w = num(f[3])
        const h = num(f[4])
        if (!layer || !w || !h) return
        const ring = rectRing(num(f[1]) + w / 2, num(f[2]) + h / 2, Math.abs(w), Math.abs(h), 0)
        if (/\.(Cu|Mask|Paste)$/.test(layer)) b.poly(layer, [ring], tags('graphic'))
        else b.line(layer, [...ring, ring[0], ring[1]], num(f[8], 1) || 1, tags('graphic'))
        return
      }
      case 'SOLIDREGION': {
        const layer = layerName(f[1])
        if (!layer) return
        const rings = svgPath(f[3] ?? '').map((p) => p.pts)
        const kind = (f[4] ?? 'solid').toLowerCase()
        if (kind === 'solid') {
          for (const group of evenOdd(rings)) b.poly(layer, group, tags('graphic', f[2]))
        } else {
          const target = kind === 'npth' ? 'Edge.Cuts' : 'Cmts.User'
          for (const ring of rings) b.line(target, [...ring, ring[0], ring[1]], 1, tags('graphic'))
        }
        return
      }
      case 'COPPERAREA': {
        const layer = layerName(f[2])
        if (!layer) return
        let fill: unknown = null
        try {
          fill = f[10] ? JSON.parse(f[10]) : null
        } catch {
          fill = null
        }
        const islands = Array.isArray(fill) ? fill : []
        let drawn = false
        for (const island of islands) {
          const strings = Array.isArray(island) ? island : [island]
          const rings = strings.flatMap((s) => (typeof s === 'string' ? svgPath(s).map((p) => p.pts) : []))
          for (const group of evenOdd(rings)) {
            b.poly(layer, group, tags('zone', f[3]))
            drawn = true
          }
        }
        if (!drawn) {
          unpoured++
          for (const p of svgPath(f[4] ?? '')) b.line('Dwgs.User', [...p.pts, p.pts[0], p.pts[1]], num(f[1], 1), {})
        }
        return
      }
      case 'VIA': {
        const x = num(f[1])
        const y = num(f[2])
        const r = Math.abs(num(f[3])) / 2
        if (!r) return
        b.circle('*.Cu', x, y, r, 0, tags('via', f[4]))
        const hole = Math.abs(num(f[5]))
        if (hole > 0) b.hole({ x, y, r: hole, reach: r, plated: true, via: true, net: f[4] || undefined })
        return
      }
      case 'HOLE': {
        const r = Math.abs(num(f[3]))
        if (r > 0) b.hole({ x: num(f[1]), y: num(f[2]), r, plated: false, part })
        return
      }
      case 'PAD':
        pad(f, part, side)
        return
      case 'TEXT':
        text(f, part)
        return
      case 'DIMENSION': {
        const layer = layerName(f[1])
        if (layer) for (const p of svgPath(f[2] ?? '')) b.line(layer, p.pts, num(f[4], 0.5) || 0.5, tags('graphic'))
        return
      }
      case 'SVGNODE': {
        let node: Fields | null = null
        try {
          node = asRecord(JSON.parse(line.slice(line.indexOf('~') + 1)))
        } catch {
          node = null
        }
        const layer = layerName(String(node?.layerid ?? ''))
        const d = asRecord(node?.attrs)?.d
        if (!layer || layer === '*.Cu' || typeof d !== 'string') return
        for (const group of evenOdd(svgPath(d).map((p) => p.pts))) b.poly(layer, group, tags('graphic'))
        return
      }
      case 'LIB':
        return
    }
  }

  const pad = (f: string[], part: number | undefined, side: { top: number; bottom: number }) => {
    const kind = (f[1] ?? '').toUpperCase()
    const x = num(f[2])
    const y = num(f[3])
    const w = Math.abs(num(f[4]))
    const h = Math.abs(num(f[5], w))
    const layerId = f[6] ?? ''
    const layer = layerName(layerId)
    if (!layer || !w || !h) return
    const rotation = num(f[11])
    const points = numbers(f[10] ?? '')
    const holeR = Math.abs(num(f[9]))
    const tags: Tags = { kind: 'pad', net: f[7] || undefined, part, pad: f[8] || undefined }
    if (layerId === '1') side.top++
    if (layerId === '2') side.bottom++
    let ring: number[] | null = null
    if ((kind === 'POLYGON' || kind === 'RECT') && points.length >= 6) ring = points
    else if (kind === 'RECT') ring = rectRing(x, y, w, h, -rotation)
    else if (kind === 'OVAL' || (kind === 'ELLIPSE' && Math.abs(w - h) > 1e-3)) ring = ovalRing(x, y, w, h, -rotation)
    const draw = (target: string) => {
      if (ring) b.poly(target, [ring], tags)
      else b.circle(target, x, y, w / 2, 0, tags)
    }
    draw(layer)
    if (layer === '*.Cu') {
      draw('F.Mask')
      draw('B.Mask')
    } else if (layer === 'F.Cu' || layer === 'B.Cu') {
      const front = layer === 'F.Cu'
      draw(front ? 'F.Mask' : 'B.Mask')
      if (!holeR) draw(front ? 'F.Paste' : 'B.Paste')
    }
    if (holeR > 0) {
      const slot = numbers(f[14] ?? '')
      const long = slot.length >= 4 && Math.hypot(slot[2] - slot[0], slot[3] - slot[1]) > 0.05
      const plated = (f[15] ?? 'Y').toUpperCase() !== 'N'
      b.hole({
        x: long ? slot[0] : x,
        y: long ? slot[1] : y,
        ...(long ? { x2: slot[2], y2: slot[3] } : {}),
        r: holeR,
        reach: plated ? Math.max(w, h) / 2 : undefined,
        plated,
        part,
        pad: f[8] || undefined,
        net: f[7] || undefined,
      })
    }
  }

  const text = (f: string[], part: number | undefined) => {
    const layer = layerName(f[7])
    if (!layer || layer === '*.Cu' || (f[12] ?? '').toLowerCase() === 'none') return
    const value = decode(f[10] ?? '')
    if (!value.trim()) return
    const size = num(f[9], 8) * TEN_MIL
    const options = {
      size,
      thickness: num(f[4], 0.8) * TEN_MIL,
      angle: num(f[5]),
      mirror: f[6] === '1' || layer.startsWith('B.'),
    }
    // The file carries the text already drawn in EasyEDA's font; centring KiCad's font on it keeps it in place.
    const drawn = svgPath(f[11] ?? '').flatMap((p) => p.pts)
    const tags: Tags = { part }
    if (drawn.length >= 4) {
      const box = bbox(drawn)
      b.text(
        layer,
        value,
        b.x((box.minX + box.maxX) / 2),
        b.y((box.minY + box.maxY) / 2),
        {
          ...options,
          h: 'center',
          v: 'center',
        },
        tags,
      )
    } else b.text(layer, value, b.x(num(f[2])), b.y(num(f[3])), { ...options, h: 'left', v: 'bottom' }, tags)
  }

  for (const entry of shapeStrings(record)) {
    if (b.full) break
    if (entry.startsWith('LIB~') || entry.startsWith('LIB_')) {
      const [head, ...rest] = entry.split('#@$')
      const f = fieldsOf(head)
      const para = cPara(f[3])
      const texts = rest.map(fieldsOf).filter((t) => t[0] === 'TEXT')
      const ref = decode(texts.find((t) => t[1] === 'P')?.[10] ?? '')
      const value = decode(texts.find((t) => t[1] === 'N')?.[10] ?? '') || para.get('Value') || undefined
      const index = b.part({
        ref,
        value,
        footprint: para.get('package') || undefined,
        side: 'top',
        x: num(f[1]),
        y: num(f[2]),
        rotation: num(f[4]),
      })
      const side = { top: 0, bottom: 0 }
      for (const line of rest) shape(line, index, side)
      if (side.bottom > side.top) b.parts[index].side = 'bottom'
      continue
    }
    for (const line of entry.split('#@$')) shape(line, undefined, { top: 0, bottom: 0 })
  }
  if (unpoured)
    b.notes.push(
      `${unpoured === 1 ? 'A copper area has' : `${unpoured} copper areas have`} no saved pour, so only the outline is drawn, on Dwgs.User.`,
    )
  return b.finish()
}

// Schematics

const WIRE = 0.1524
const BODY = 0.254
const JUNCTION = 0.4572
// EasyEDA sizes schematic text in points of a 96 dpi page whose pixels are its 10 mil units; KiCad's stroke font is
// sized by its capital height, about 0.62 of that.
const PT = (96 / 72) * TEN_MIL * 0.62

function hasFill(value: string | undefined) {
  const v = (value ?? '').trim().toLowerCase()
  return Boolean(v) && v !== 'none' && v !== 'transparent'
}

function anchor(value: string | undefined): 'left' | 'center' | 'right' {
  const v = (value ?? '').toLowerCase()
  return v === 'middle' || v === 'center' ? 'center' : v === 'end' || v === 'right' ? 'right' : 'left'
}

function fontSize(value: string | undefined, fallback = 7) {
  const n = Number.parseFloat(value ?? '')
  return (Number.isFinite(n) && n > 0 ? n : fallback) * PT
}

export function readStdSheet(record: Fields, name: string, path: string): Sheet {
  const s = new SheetBuilder(TEN_MIL, false)

  const graphic = (
    f: string[],
    color: string,
    role: 'symbol' | 'note' | 'frame',
    part?: number,
    fillColor?: string,
  ) => {
    const type = f[0]
    switch (type) {
      case 'PL':
      case 'PG': {
        const pts = numbers(f[1] ?? '')
        if (type === 'PG' && fillColor && hasFill(f[5])) s.fill([pts], fillColor, role, part)
        s.line(pts, color, BODY, role, part, type === 'PG')
        return
      }
      case 'PT':
      case 'A':
        for (const p of svgPath(f[1] ?? '')) {
          if (p.closed && fillColor && hasFill(f[type === 'A' ? 6 : 5])) s.fill([p.pts], fillColor, role, part)
          s.line(p.pts, color, BODY, role, part, p.closed)
        }
        return
      case 'R': {
        const x = num(f[1])
        const y = num(f[2])
        const w = num(f[5])
        const h = num(f[6])
        if (!w || !h) return
        const ring = [x, y, x + w, y, x + w, y + h, x, y + h]
        if (role === 'symbol') s.fill([ring], C.bodyFill, role, part)
        else if (fillColor && hasFill(f[10])) s.fill([ring], fillColor, role, part)
        s.line(ring, color, BODY, role, part, true)
        return
      }
      case 'E': {
        const rx = Math.abs(num(f[3]))
        const ry = Math.abs(num(f[4], rx))
        if (!rx || !ry) return
        const ring: number[] = []
        for (let k = 0; k < 36; k++)
          ring.push(num(f[1]) + rx * Math.cos((k * Math.PI) / 18), num(f[2]) + ry * Math.sin((k * Math.PI) / 18))
        if (fillColor && hasFill(f[8])) s.fill([ring], fillColor, role, part)
        s.line(ring, color, BODY, role, part, true)
        return
      }
      case 'C': {
        const r = Math.abs(num(f[3]))
        if (fillColor && hasFill(f[7])) s.fill([circleRing(num(f[1]), num(f[2]), r)], fillColor, role, part)
        s.circle(num(f[1]), num(f[2]), r, color, BODY, role, part)
        return
      }
      case 'L':
        s.line([num(f[1]), num(f[2]), num(f[3]), num(f[4])], color, BODY, role, part)
        return
    }
  }

  const label = (
    text: string,
    x: number,
    y: number,
    rotation: number,
    h: string | undefined,
    size: string | undefined,
    color: string,
    role: 'label' | 'text' | 'symbol' | 'pin' | 'note' | 'frame',
    part?: number,
  ) => {
    const value = decode(text)
    const mm = fontSize(size)
    // EasyEDA puts a text's first baseline on its anchor and runs further lines down, so a block is hung from the top.
    if (!value.includes('\n'))
      return s.text(value, x, y, { size: mm, angle: -rotation, h: anchor(h), v: 'bottom' }, color, role, part)
    const rad = (rotation * Math.PI) / 180
    const up = mm / TEN_MIL
    s.text(
      value,
      x + up * Math.sin(rad),
      y - up * Math.cos(rad),
      { size: mm, angle: -rotation, h: anchor(h), v: 'top' },
      color,
      role,
      part,
    )
  }

  const pin = (line: string, part: number) => {
    const seg = line.split('^^')
    const head = (seg[0] ?? '').split('~')
    if ((head[1] ?? '').toLowerCase() === 'none') return
    const [path] = (seg[2] ?? '').split('~')
    for (const p of svgPath(path ?? '')) s.line(p.pts, C.pin, WIRE, 'pin', part)
    const nameSeg = (seg[3] ?? '').split('~')
    const numSeg = (seg[4] ?? '').split('~')
    // The pin's dot is where wires meet it.
    const end = (seg[1] ?? '').split('~')
    s.pin(part, numSeg[4] || head[3] || '', nameSeg[4], num(end[0], num(head[4])), num(end[1], num(head[5])))
    if (nameSeg[0] === '1')
      label(
        nameSeg[4] ?? '',
        num(nameSeg[1]),
        num(nameSeg[2]),
        num(nameSeg[3]),
        nameSeg[5],
        nameSeg[7],
        C.pinName,
        'pin',
        part,
      )
    if (numSeg[0] === '1')
      label(
        numSeg[4] ?? '',
        num(numSeg[1]),
        num(numSeg[2]),
        num(numSeg[3]),
        numSeg[5],
        numSeg[7],
        C.pinNumber,
        'pin',
        part,
      )
    const dot = (seg[5] ?? '').split('~')
    if (dot[0] === '1') s.circle(num(dot[1]), num(dot[2]), 3, C.pin, WIRE, 'pin', part)
    const clock = (seg[6] ?? '').split('~')
    if (clock[0] === '1') for (const p of svgPath(clock[1] ?? '')) s.line(p.pts, C.pin, WIRE, 'pin', part)
  }

  const textShape = (f: string[], color: string, role: 'symbol' | 'note' | 'frame' | 'text', part?: number) => {
    if ((f[1] ?? '').toUpperCase() === 'H' || f[13] === '0') return
    label(f[12] ?? '', num(f[2]), num(f[3]), num(f[4]), f[14], f[7], color, role, part)
  }

  const lib = (entry: string) => {
    const [head, ...rest] = entry.split('#@$')
    const f = fieldsOf(head)
    const frame = /^frame_lib/i.test(f[6] ?? '') || /frame_tick/.test(entry.slice(0, 4000))
    const para = cPara(f[3])
    let part: number | undefined
    if (!frame) {
      const texts = rest.map((r) => r.split('~')).filter((t) => t[0] === 'T')
      const ref = decode(texts.find((t) => t[1] === 'P')?.[12] ?? '')
      const value = decode(texts.find((t) => t[1] === 'N')?.[12] ?? '')
      const props: [string, string][] = []
      if (ref) props.push(['Reference', ref])
      if (value) props.push(['Value', value])
      for (const [key, v] of para) if (v && v !== 'null' && v !== '?' && key !== 'spicePre') props.push([key, v])
      part = s.symbol({ ref, value: value || undefined, props })
    }
    const role = frame ? 'frame' : 'symbol'
    const ink = frame ? C.frame : C.body
    for (const line of rest) {
      const t = line.split('~')
      if (t[0] === 'P' && part !== undefined) pin(line, part)
      else if (t[0] === 'T')
        textShape(t, frame ? C.frame : t[1] === 'P' ? C.reference : t[1] === 'N' ? C.value : C.fields, role, part)
      else graphic(t, ink, role, part, ink)
    }
  }

  const flag = (line: string) => {
    const seg = line.split('^^')
    const head = (seg[0] ?? '').split('~')
    const port = /netport/i.test(head[1] ?? '')
    const ink = port ? C.labelGlobal : C.body
    const mark = (seg[2] ?? '').split('~')
    if (mark[0]) s.netLabel(mark[0], num(head[2]), num(head[3]))
    if (mark[0] && mark[6] !== '0')
      label(
        mark[0],
        num(mark[2], num(head[2])),
        num(mark[3], num(head[3])),
        num(mark[4]),
        mark[5],
        mark[8],
        port ? C.labelGlobal : C.value,
        'label',
      )
    for (const shape of seg.slice(3)) graphic(shape.split('~'), ink, 'symbol', undefined, ink)
  }

  for (const entry of shapeStrings(record)) {
    if (s.full) break
    const f = entry.split('~')
    switch (f[0]) {
      case 'LIB':
        lib(entry)
        break
      case 'W':
        s.line(numbers(f[1] ?? ''), C.wire, WIRE, 'wire')
        break
      case 'B':
        s.line(numbers(f[1] ?? ''), C.bus, WIRE * 3, 'bus')
        break
      case 'BE':
        s.line([num(f[2]), num(f[3]), num(f[4]), num(f[5])], C.bus, WIRE, 'bus')
        break
      case 'J': {
        const r = Math.max(JUNCTION / TEN_MIL, num(f[3], 2.5) / 2)
        s.circle(num(f[1]), num(f[2]), r, C.junction, 0, 'junction', undefined, C.junction)
        break
      }
      case 'O':
        for (const p of svgPath(f[4] ?? '')) s.line(p.pts, C.noConnect, WIRE, 'note')
        break
      case 'N':
        s.netLabel(f[5] ?? '', num(f[1]), num(f[2]))
        label(f[5] ?? '', num(f[8] || f[1]), num(f[9] || f[2]), num(f[3]), f[7], f[11], C.labelLocal, 'label')
        break
      case 'F':
        flag(entry)
        break
      case 'T':
        textShape(f, C.note, 'note')
        break
      default:
        graphic(f, C.note, 'note')
    }
  }
  return s.finish(name, path)
}
