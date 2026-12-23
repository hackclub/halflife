import { strokeText } from '../../vendor/kicanvas-extract.js'
import {
  emptyBounds,
  grow,
  hasArea,
  shapeBounds,
  type Board,
  type Hole,
  type Item,
  type ItemKind,
  type Shape,
} from '../../pcb/model'
import { LayerTable } from '../../pcb/formats/layers'
import { flattenPath } from '../../pcb/formats/svgpath'
import { list, num, point, type IbomDocument, type Raw } from './decode'
import type { Point, Side } from './geometry'

// An interactive BOM's pcbdata, in KiCad's axes already, read into the shared board model: pads, tracks and zones on
// F.Cu and B.Cu with their nets, silkscreen and fabrication drawings, and the board's edges.

type Tags = Pick<Item, 'net' | 'part' | 'pad'>

const ARC_STEP = Math.PI / 36
const COPPER: Record<Side, string> = { F: 'F.Cu', B: 'B.Cu' }
const rad = (deg: number) => (deg * Math.PI) / 180

// A transform like iBOM's own drawing code: offset, then turned by -angle degrees, then moved to pos.
function placer(pos: unknown, angle: unknown, offset?: unknown) {
  const [px, py] = point(pos)
  const [ox, oy] = offset ? point(offset) : [0, 0]
  const a = rad(-num(angle))
  const c = Math.cos(a)
  const s = Math.sin(a)
  return (x: number, y: number): Point => [px + (x + ox) * c - (y + oy) * s, py + (x + ox) * s + (y + oy) * c]
}

function mapped(pts: number[], at: ((x: number, y: number) => Point) | null) {
  const out = new Float64Array(pts.length)
  for (let i = 0; i < pts.length; i += 2) {
    const [x, y] = at ? at(pts[i], pts[i + 1]) : [pts[i], pts[i + 1]]
    out[i] = x
    out[i + 1] = y
  }
  return out
}

function signedArea(r: number[]) {
  let a = 0
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1]
  return a / 2
}

// Rings largest first, so the renderer takes the first as the outline and the rest as its holes; a ring that lies
// outside the outline still fills.
function ringsShape(rings: number[][], at: ((x: number, y: number) => Point) | null): Shape | null {
  const usable = rings.filter((r) => r.length >= 6).sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)))
  return usable.length ? { t: 'poly', rings: usable.map((r) => mapped(r, at)) } : null
}

function polygonRings(polygons: unknown) {
  return list<unknown[]>(polygons).map((ring) => list(ring).flatMap((p) => point(p)))
}

function svgRings(d: unknown) {
  return typeof d === 'string' ? flattenPath(d, 0.005).map((p) => p.pts) : []
}

function arcPoints(cx: number, cy: number, r: number, start: number, end: number) {
  let sweep = (((end - start) % 360) + 360) % 360
  if (sweep === 0 && end !== start) sweep = 360
  const n = Math.max(2, Math.ceil(rad(sweep) / ARC_STEP))
  const pts: number[] = []
  for (let i = 0; i <= n; i++) {
    const a = rad(start + (sweep * i) / n)
    pts.push(cx + r * Math.cos(a), cy + r * Math.sin(a))
  }
  return pts
}

function roundedRect(w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2))
  const x = w / 2
  const y = h / 2
  if (r <= 1e-9) return [-x, -y, x, -y, x, y, -x, y]
  const pts: number[] = []
  const corners: [number, number, number][] = [
    [x - r, -y + r, -90],
    [x - r, y - r, 0],
    [-x + r, y - r, 90],
    [-x + r, -y + r, 180],
  ]
  for (const [cx, cy, a0] of corners) pts.push(...arcPoints(cx, cy, r, a0, a0 + 90))
  return pts
}

function chamfered(w: number, h: number, corners: number, ratio: number) {
  const c = Math.min(w, h) * Math.min(Math.max(ratio, 0), 0.5)
  const x = -w / 2
  const y = -h / 2
  const corner = (bit: number, sharp: Point, ...cut: Point[]) => (corners & bit ? cut : [sharp])
  return [
    ...corner(1, [x, y], [x, y + c], [x + c, y]),
    ...corner(2, [x + w, y], [x + w - c, y], [x + w, y + c]),
    ...corner(8, [x + w, y + h], [x + w, y + h - c], [x + w - c, y + h]),
    ...corner(4, [x, y + h], [x + c, y + h], [x, y + h - c]),
  ].flat()
}

const JUSTIFY_H = { [-1]: 'left', 0: 'center', 1: 'right' } as const
const JUSTIFY_V = { [-1]: 'top', 0: 'center', 1: 'bottom' } as const

class Builder {
  table = new LayerTable()
  items: Item[] = []
  holes: Hole[] = []
  nets: string[] = []
  #netIndex = new Map<string, number>()
  #vias = new Set<string>()

  net(name: unknown): number | undefined {
    if (typeof name !== 'string' || !name) return undefined
    let index = this.#netIndex.get(name)
    if (index === undefined) {
      index = this.nets.length
      this.nets.push(name)
      this.#netIndex.set(name, index)
    }
    return index
  }

  add(layer: string, kind: ItemKind, shape: Shape | null, tags: Tags = {}) {
    if (!shape) return
    // References and values go on layers of their own, so they can be hidden apart from the rest of the silkscreen.
    const [name, label] = layer.split('#')
    const item: Item = { layer: this.table.get(name, label, layer), kind, shape }
    if (tags.net !== undefined) item.net = tags.net
    if (tags.part !== undefined) item.part = tags.part
    if (tags.pad !== undefined) item.pad = tags.pad
    this.items.push(item)
  }

  line(
    layer: string,
    kind: ItemKind,
    pts: number[],
    width: number,
    tags?: Tags,
    at: ((x: number, y: number) => Point) | null = null,
  ) {
    if (pts.length >= 4) this.add(layer, kind, { t: 'line', pts: mapped(pts, at), w: Math.max(0, width) }, tags)
  }

  // One of iBOM's drawings: lines, shapes, paths and text, as KiCad exported them.
  drawing(layer: string, d: Raw, kind: ItemKind = 'graphic', tags?: Tags, minWidth = 0) {
    if (d.ref) layer = `${layer}#references`
    else if (d.val) layer = `${layer}#values`
    const width = Math.max(num(d.width ?? d.thickness), minWidth)
    const filled = d.filled !== undefined && d.filled !== 0 && d.filled !== false
    if (typeof d.text === 'string') return this.text(layer, d, tags)
    if (!d.type) {
      if (d.svgpath) {
        if (d.thickness) for (const pts of svgRings(d.svgpath)) this.line(layer, 'text', pts, num(d.thickness), tags)
        else this.add(layer, kind, ringsShape(svgRings(d.svgpath), null), tags)
      } else if (d.polygons) this.add(layer, kind, ringsShape(polygonRings(d.polygons), null), tags)
      return
    }
    switch (d.type) {
      case 'segment':
        return this.line(layer, kind, [...point(d.start), ...point(d.end)], width, tags)
      case 'rect': {
        const [x0, y0] = point(d.start)
        const [x1, y1] = point(d.end)
        const ring = [x0, y0, x1, y0, x1, y1, x0, y1]
        if (filled) this.add(layer, kind, ringsShape([ring], null), tags)
        return this.line(layer, kind, [...ring, x0, y0], width, tags)
      }
      case 'circle': {
        const [x, y] = point(d.start)
        const r = num(d.radius)
        return this.add(
          layer,
          kind,
          filled ? { t: 'circle', x, y, r: r + width / 2, w: 0 } : { t: 'circle', x, y, r, w: width },
          tags,
        )
      }
      case 'arc': {
        if (d.svgpath) {
          for (const pts of svgRings(d.svgpath)) this.line(layer, kind, pts, width, tags)
          return
        }
        const [cx, cy] = point(d.start)
        return this.line(layer, kind, arcPoints(cx, cy, num(d.radius), num(d.startangle), num(d.endangle)), width, tags)
      }
      case 'curve': {
        const [x0, y0] = point(d.start)
        const [ax, ay] = point(d.cpa)
        const [bx, by] = point(d.cpb)
        const [x1, y1] = point(d.end)
        const pts: number[] = []
        for (let i = 0; i <= 24; i++) {
          const t = i / 24
          const u = 1 - t
          pts.push(
            u * u * u * x0 + 3 * u * u * t * ax + 3 * u * t * t * bx + t * t * t * x1,
            u * u * u * y0 + 3 * u * u * t * ay + 3 * u * t * t * by + t * t * t * y1,
          )
        }
        return this.line(layer, kind, pts, width, tags)
      }
      case 'polygon': {
        const at = placer(d.pos, d.angle)
        const rings = d.svgpath ? svgRings(d.svgpath) : polygonRings(d.polygons)
        if (d.filled === 0 || d.filled === false) {
          for (const ring of rings)
            this.line(layer, kind, ring.length >= 6 ? [...ring, ring[0], ring[1]] : ring, width, tags, at)
        } else {
          this.add(layer, kind, ringsShape(rings, at), tags)
          if (width > 0) for (const ring of rings) this.line(layer, kind, [...ring, ring[0], ring[1]], width, tags, at)
        }
        return
      }
      case 'svgpath':
        if (d.filled) this.add(layer, kind, ringsShape(svgRings(d.svgpath), null), tags)
        else for (const pts of svgRings(d.svgpath)) this.line(layer, kind, pts, width, tags)
        return
    }
  }

  // Text that iBOM left for its own font to draw is drawn with KiCad's stroke font, which is where that font came from.
  text(layer: string, d: Raw, tags?: Tags) {
    const [x, y] = point(d.pos)
    const height = num(d.height, 1)
    const justify = list<number>(d.justify)
    const h = JUSTIFY_H[(justify[0] ?? num(d.horiz_justify)) as -1 | 0 | 1] ?? 'center'
    const v = JUSTIFY_V[(justify[1] ?? 0) as -1 | 0 | 1] ?? 'center'
    const attr = list<string>(d.attr)
    const thickness = num(d.thickness, height / 8)
    for (const pts of strokeText(String(d.text), x, y, {
      size: height,
      thickness,
      angle: num(d.angle),
      h,
      v,
      mirror: attr.includes('mirrored'),
      italic: attr.includes('italic'),
    }))
      this.add(layer, 'text', { t: 'line', pts, w: thickness }, tags)
  }

  pad(p: Raw, side: Side | null, tags: Tags, format: IbomDocument['format']) {
    if (format === 'easyeda' || p.type === 'svgpath') {
      if (side) this.drawing(COPPER[side], p, 'pad', tags)
      return
    }
    const [w, h] = point(p.size)
    let local: number[] = []
    let rings: number[][] | null = null
    switch (p.shape) {
      case 'rect':
        local = roundedRect(w, h, 0)
        break
      case 'oval':
        local = roundedRect(w, h, Math.min(w, h) / 2)
        break
      case 'circle':
        local = roundedRect(w, w, w / 2)
        break
      case 'roundrect':
        local = roundedRect(w, h, num(p.radius))
        break
      case 'chamfrect':
        local = chamfered(w, h, num(p.chamfpos), num(p.chamfratio))
        break
      default:
        rings = p.svgpath ? svgRings(p.svgpath) : p.polygons ? polygonRings(p.polygons) : [roundedRect(w, h, 0)]
    }
    const at = placer(p.pos, p.angle, p.offset)
    const shape = ringsShape(rings ?? [local], at)
    const layers = p.both === true ? ['F', 'B'] : list<string>(p.layers).filter((l) => l === 'F' || l === 'B')
    for (const l of layers) this.add(COPPER[l as Side], 'pad', shape, tags)
    // iBOM marks each part's first pin; it gets an outline on a layer of its own.
    if (p.pin1 && shape?.t === 'poly') {
      const ring = shape.rings[0]
      const pts = new Float64Array(ring.length + 2)
      pts.set(ring)
      pts.set(ring.subarray(0, 2), ring.length)
      this.add('Cmts.User#pin 1 pads', 'graphic', { t: 'line', pts, w: Math.max(0.05, Math.min(w, h) / 10) }, tags)
    }
    if (p.type === 'th') {
      const [dw, dh] = point(p.drillsize)
      if (dw <= 0) return
      const hole: Hole = {
        x: 0,
        y: 0,
        r: Math.min(dw, dh || dw) / 2,
        reach: Math.min(w, h) / 2,
        plated: w > dw + 0.01 && h > (dh || dw) + 0.01,
      }
      if (tags.part !== undefined) hole.part = tags.part
      if (tags.net !== undefined) hole.net = tags.net
      const centre = placer(p.pos, p.angle)
      const long = Math.abs((dh || dw) - dw) / 2
      if (p.drillshape !== 'circle' && long > 1e-6) {
        const [ax, ay] = dw > dh ? centre(-long, 0) : centre(0, -long)
        const [bx, by] = dw > dh ? centre(long, 0) : centre(0, long)
        Object.assign(hole, { x: ax, y: ay, x2: bx, y2: by })
      } else [hole.x, hole.y] = centre(0, 0)
      this.holes.push(hole)
    }
  }

  track(t: Raw, side: Side) {
    const layer = COPPER[side]
    const tags: Tags = {}
    const net = this.net(t.net)
    if (net !== undefined) tags.net = net
    if (t.type === 'svgpath') return this.drawing(layer, t, 'track', tags)
    const width = num(t.width)
    if (t.center) {
      const [cx, cy] = point(t.center)
      return this.line(
        layer,
        'track',
        arcPoints(cx, cy, num(t.radius), num(t.startangle), num(t.endangle)),
        width,
        tags,
      )
    }
    const [x0, y0] = point(t.start)
    const [x1, y1] = point(t.end)
    if (t.drillsize !== undefined) {
      this.add(layer, 'via', { t: 'circle', x: x0, y: y0, r: width / 2, w: 0 }, tags)
      const key = `${x0.toFixed(4)},${y0.toFixed(4)}`
      if (!this.#vias.has(key)) {
        this.#vias.add(key)
        const via: Hole = { x: x0, y: y0, r: num(t.drillsize) / 2, reach: width / 2, plated: true, via: true }
        if (net !== undefined) via.net = net
        this.holes.push(via)
      }
      return
    }
    this.line(layer, 'track', [x0, y0, x1, y1], width, tags)
  }

  zone(z: Raw, side: Side) {
    const layer = COPPER[side]
    const tags: Tags = {}
    const net = this.net(z.net)
    if (net !== undefined) tags.net = net
    const rings = z.svgpath ? svgRings(z.svgpath) : polygonRings(z.polygons)
    this.add(layer, 'zone', ringsShape(rings, null), tags)
    const width = num(z.width)
    if (width > 0) for (const ring of rings) this.line(layer, 'zone', [...ring, ring[0], ring[1]], width, tags)
  }
}

export function ibomBoard(doc: IbomDocument, values: (id: number) => string | undefined): Board {
  const b = new Builder()
  const { board } = doc
  for (const name of doc.nets) b.net(name)
  for (const side of ['F', 'B'] as const) {
    for (const z of board.zones[side]) b.zone(z, side)
    for (const t of board.tracks[side]) b.track(t, side)
  }
  // EasyEDA's pads are listed by side, and those inside a part also with that part.
  const padSide = new Map<Raw, Side>()
  for (const side of ['F', 'B'] as const) for (const p of board.pads[side]) padSide.set(p, side)
  const owned = new Set(doc.footprints.flatMap((fp) => fp.pads))
  const parts: Board['parts'] = []
  doc.footprints.forEach((fp, id) => {
    const tags = (p: Raw): Tags => {
      const net = b.net(p.net)
      return net === undefined ? { part: id } : { part: id, net }
    }
    const first = b.items.length
    const firstHole = b.holes.length
    if (doc.format === 'kicad') for (const p of fp.pads) b.pad(p, null, tags(p), doc.format)
    else for (const p of fp.pads) b.pad(p, padSide.get(p) ?? fp.side, tags(p), doc.format)
    for (const d of fp.drawings) b.drawing(COPPER[d.layer], d.drawing, 'pad', { part: id })
    const { pos, relpos, size, angle } = fp.bbox
    const at = placer(pos, angle)
    const bbox = emptyBounds()
    for (const [x, y] of [
      [relpos[0], relpos[1]],
      [relpos[0] + size[0], relpos[1]],
      [relpos[0] + size[0], relpos[1] + size[1]],
      [relpos[0], relpos[1] + size[1]],
    ])
      grow(bbox, ...at(x, y))
    for (let i = first; i < b.items.length; i++) shapeBounds(b.items[i].shape, bbox)
    for (let i = firstHole; i < b.holes.length; i++) grow(bbox, b.holes[i].x, b.holes[i].y, b.holes[i].r)
    parts.push({
      ref: fp.ref,
      value: values(id),
      side: fp.side === 'B' ? 'bottom' : 'top',
      x: pos[0],
      y: pos[1],
      rotation: angle,
      ...(hasArea(bbox) ? { bbox } : {}),
    })
  })
  for (const side of ['F', 'B'] as const) {
    for (const d of board.fab[side]) b.drawing(`${side}.Fab`, d)
    for (const d of board.silk[side]) b.drawing(`${side}.SilkS`, d)
    for (const d of board.pads[side]) if (!owned.has(d)) b.drawing(COPPER[side], d, 'pad')
  }
  for (const e of board.edges) b.drawing('Edge.Cuts', e, 'graphic', undefined, 0.05)

  const bounds = emptyBounds()
  if (board.bounds) {
    grow(bounds, board.bounds.minx, board.bounds.miny)
    grow(bounds, board.bounds.maxx, board.bounds.maxy)
  } else {
    for (const item of b.items) shapeBounds(item.shape, bounds)
    for (const part of parts) if (part.bbox) shapeBounds({ t: 'circle', x: part.x, y: part.y, r: 0, w: 0 }, bounds)
  }
  if (!hasArea(bounds)) grow(bounds, 0, 0, 10)
  return {
    title: doc.metadata.title,
    layers: b.table.layers,
    items: b.items,
    holes: b.holes,
    parts,
    nets: b.nets,
    bounds,
    notes: [],
  }
}
