import { strokeText } from '../../../vendor/kicanvas-extract.js'
import {
  emptyBounds,
  hasArea,
  shapeBounds,
  type Board,
  type BoardLayer,
  type Hole,
  type Item,
  type ItemKind,
  type Part,
  type SchPin,
  type SchShape,
  type Shape,
  type Sheet,
  type SchSymbol,
  type SheetLabel,
} from '../../model'

// Collects the shapes of one EasyEDA board or sheet in the file's own units and hands them over in millimetres, y
// down, on KiCad's layer names.

export const MIL = 0.0254
export const TEN_MIL = 0.254

export interface Tags {
  kind?: ItemKind
  net?: string
  part?: number
  pad?: string
}

export interface TextOptions {
  size: number
  thickness?: number
  angle?: number
  h?: 'left' | 'center' | 'right'
  v?: 'top' | 'center' | 'bottom'
  mirror?: boolean
}

const MAX_ITEMS = 400_000
const MAX_TEXT = 400

export function kicadLayer(name: string, label?: string): BoardLayer {
  const side = name.startsWith('F.')
    ? 'top'
    : name.startsWith('B.')
      ? 'bottom'
      : /^In\d+\.Cu$/.test(name)
        ? 'inner'
        : 'none'
  const suffix = name.replace(/^(F|B)\./, '')
  const kind: BoardLayer['kind'] = /\.Cu$/.test(name)
    ? 'copper'
    : suffix === 'Mask'
      ? 'mask'
      : suffix === 'Paste'
        ? 'paste'
        : suffix === 'SilkS'
          ? 'silk'
          : suffix === 'Adhes'
            ? 'adhesive'
            : suffix === 'Fab'
              ? 'fab'
              : suffix === 'CrtYd'
                ? 'courtyard'
                : name === 'Edge.Cuts'
                  ? 'edge'
                  : name === 'Margin'
                    ? 'margin'
                    : 'user'
  return label ? { name, kind, side, label } : { name, kind, side }
}

export class BoardBuilder {
  readonly layers: BoardLayer[] = []
  readonly items: Item[] = []
  readonly holes: Hole[] = []
  readonly parts: Part[] = []
  readonly nets: string[] = []
  readonly notes: string[] = []
  private layerIndex = new Map<string, number>()
  private netIndex = new Map<string, number>()
  private everyCopper: { shape: Shape; tags: Tags }[] = []
  full = false

  constructor(
    readonly title: string,
    readonly scale: number,
    readonly flipY: boolean,
  ) {}

  x(x: number) {
    return x * this.scale
  }

  y(y: number) {
    return (this.flipY ? -y : y) * this.scale
  }

  // File units to millimetres for flat x,y arrays.
  pts(pts: number[]) {
    const out = new Float64Array(pts.length)
    for (let i = 0; i < pts.length; i += 2) {
      out[i] = this.x(pts[i])
      out[i + 1] = this.y(pts[i + 1])
    }
    return out
  }

  layer(name: string, label?: string) {
    let index = this.layerIndex.get(name)
    if (index === undefined) {
      index = this.layers.length
      this.layers.push(kicadLayer(name, label))
      this.layerIndex.set(name, index)
    }
    return index
  }

  hasLayer(name: string) {
    return this.layerIndex.has(name)
  }

  net(name: string | undefined) {
    if (!name) return undefined
    let index = this.netIndex.get(name)
    if (index === undefined) {
      index = this.nets.length
      this.nets.push(name)
      this.netIndex.set(name, index)
    }
    return index
  }

  private push(layer: string, shape: Shape, tags: Tags) {
    if (this.items.length >= MAX_ITEMS) {
      this.full = true
      return
    }
    const item: Item = { layer: this.layer(layer), kind: tags.kind ?? 'graphic', shape }
    const net = this.net(tags.net)
    if (net !== undefined) item.net = net
    if (tags.part !== undefined) item.part = tags.part
    if (tags.pad !== undefined) item.pad = tags.pad
    this.items.push(item)
  }

  // Shapes in millimetres.
  shape(layer: string, shape: Shape, tags: Tags = {}) {
    if (layer === '*.Cu') this.everyCopper.push({ shape, tags })
    else this.push(layer, shape, tags)
  }

  // Shapes in file units.
  line(layer: string, pts: number[], w: number, tags: Tags = {}) {
    if (pts.length < 4) return
    this.shape(layer, { t: 'line', pts: this.pts(pts), w: Math.max(0, w * this.scale) }, tags)
  }

  poly(layer: string, rings: number[][], tags: Tags = {}) {
    const kept = rings.filter((r) => r.length >= 6)
    if (kept.length === 0) return
    this.shape(layer, { t: 'poly', rings: kept.map((r) => this.pts(r)) }, tags)
  }

  circle(layer: string, x: number, y: number, r: number, w: number, tags: Tags = {}) {
    if (!(r > 0)) return
    this.shape(layer, { t: 'circle', x: this.x(x), y: this.y(y), r: r * this.scale, w: w * this.scale }, tags)
  }

  // Text in millimetres, drawn with KiCad's stroke font.
  text(layer: string, text: string, x: number, y: number, options: TextOptions, tags: Tags = {}) {
    const clean = text.replace(/\r/g, '').slice(0, MAX_TEXT)
    if (!clean.trim() || !(options.size > 0)) return
    const thickness = options.thickness && options.thickness > 0 ? options.thickness : options.size / 8
    for (const pts of strokeText(clean, x, y, { ...options, thickness }))
      this.push(layer, { t: 'line', pts, w: thickness }, { ...tags, kind: 'text' })
  }

  hole(hole: Omit<Hole, 'net'> & { net?: string }) {
    const { net, ...rest } = hole
    const out: Hole = {
      ...rest,
      x: this.x(hole.x),
      y: this.y(hole.y),
      r: hole.r * this.scale,
    }
    if (hole.x2 !== undefined && hole.y2 !== undefined) {
      out.x2 = this.x(hole.x2)
      out.y2 = this.y(hole.y2)
    }
    if (hole.reach !== undefined) out.reach = hole.reach * this.scale
    const index = this.net(net)
    if (index !== undefined) out.net = index
    if (out.r > 0) this.holes.push(out)
  }

  part(part: Omit<Part, 'x' | 'y'> & { x: number; y: number }) {
    this.parts.push({ ...part, x: this.x(part.x), y: this.y(part.y) })
    return this.parts.length - 1
  }

  finish(): Board {
    const copper = ['F.Cu', 'B.Cu', ...this.layers.filter((l) => l.side === 'inner').map((l) => l.name)]
    if (this.everyCopper.length) for (const name of copper) this.layer(name)
    for (const { shape, tags } of this.everyCopper) for (const name of copper) this.push(name, shape, tags)
    this.everyCopper = []
    const partBoxes = this.parts.map(() => emptyBounds())
    const bounds = emptyBounds()
    for (const item of this.items) {
      const kind = this.layers[item.layer].kind
      if (item.part !== undefined && kind !== 'user') shapeBounds(item.shape, partBoxes[item.part])
      if (kind === 'edge') shapeBounds(item.shape, bounds)
    }
    if (!hasArea(bounds)) {
      for (const item of this.items)
        if (this.layers[item.layer].kind === 'copper' || this.layers[item.layer].kind === 'silk')
          shapeBounds(item.shape, bounds)
      for (const h of this.holes) shapeBounds({ t: 'circle', x: h.x, y: h.y, r: h.reach ?? h.r, w: 0 }, bounds)
    }
    if (!hasArea(bounds)) for (const item of this.items) shapeBounds(item.shape, bounds)
    this.parts.forEach((part, i) => {
      if (hasArea(partBoxes[i])) part.bbox = partBoxes[i]
    })
    if (this.full) this.notes.push('This board is very large, so only part of it is drawn.')
    return {
      title: this.title,
      layers: this.layers,
      items: this.items,
      holes: this.holes,
      parts: this.parts,
      nets: this.nets,
      bounds,
      notes: this.notes,
    }
  }
}

export class SheetBuilder {
  readonly shapes: SchShape[] = []
  readonly symbols: SchSymbol[] = []
  readonly pins: SchPin[] = []
  readonly labels: SheetLabel[] = []
  full = false

  constructor(
    readonly scale: number,
    readonly flipY: boolean,
  ) {}

  x(x: number) {
    return x * this.scale
  }

  y(y: number) {
    return (this.flipY ? -y : y) * this.scale
  }

  pts(pts: number[]) {
    const out = new Float64Array(pts.length)
    for (let i = 0; i < pts.length; i += 2) {
      out[i] = this.x(pts[i])
      out[i + 1] = this.y(pts[i + 1])
    }
    return out
  }

  // A pin's connection point and a net label's, in file units.
  pin(part: number, number: string, name: string | undefined, x: number, y: number) {
    const pin: SchPin = { part, number, x: this.x(x), y: this.y(y) }
    if (name && name !== number) pin.name = name
    this.pins.push(pin)
  }

  netLabel(name: string, x: number, y: number) {
    if (name.trim()) this.labels.push({ name: name.trim(), x: this.x(x), y: this.y(y) })
  }

  symbol(symbol: Omit<SchSymbol, 'bbox'>) {
    this.symbols.push({ ...symbol, bbox: emptyBounds() })
    return this.symbols.length - 1
  }

  push(shape: SchShape) {
    if (this.shapes.length >= MAX_ITEMS) {
      this.full = true
      return
    }
    if (shape.part !== undefined) shapeBounds(shape.shape, this.symbols[shape.part].bbox)
    this.shapes.push(shape)
  }

  // Shapes in file units; widths in millimetres.
  line(pts: number[], color: string, w: number, role: SchShape['role'], part?: number, closed = false) {
    if (pts.length < 4) return
    const all = closed ? [...pts, pts[0], pts[1]] : pts
    this.push(withPart({ shape: { t: 'line', pts: this.pts(all), w }, color, role }, part))
  }

  fill(rings: number[][], color: string, role: SchShape['role'], part?: number) {
    const kept = rings.filter((r) => r.length >= 6)
    if (!kept.length) return
    this.push(withPart({ shape: { t: 'poly', rings: kept.map((r) => this.pts(r)) }, color, fill: color, role }, part))
  }

  circle(
    x: number,
    y: number,
    r: number,
    color: string,
    w: number,
    role: SchShape['role'],
    part?: number,
    fill?: string,
  ) {
    if (!(r > 0)) return
    const shape: SchShape = { shape: { t: 'circle', x: this.x(x), y: this.y(y), r: r * this.scale, w }, color, role }
    if (fill) shape.fill = fill
    this.push(withPart(shape, part))
  }

  // Text at a point in file units, sized in millimetres.
  text(text: string, x: number, y: number, options: TextOptions, color: string, role: SchShape['role'], part?: number) {
    const clean = text.replace(/\r/g, '').slice(0, MAX_TEXT)
    if (!clean.trim() || !(options.size > 0)) return
    const thickness = options.thickness && options.thickness > 0 ? options.thickness : options.size / 8
    for (const pts of strokeText(clean, this.x(x), this.y(y), { ...options, thickness }))
      this.push(withPart({ shape: { t: 'line', pts, w: thickness }, color, role }, part))
  }

  finish(name: string, path: string, file?: string): Sheet {
    const bounds = emptyBounds()
    for (const s of this.shapes) shapeBounds(s.shape, bounds)
    for (const s of this.symbols) if (!hasArea(s.bbox)) s.bbox = { minX: 0, minY: 0, maxX: 0, maxY: 0 }
    const sheet: Sheet = {
      name,
      parent: -1,
      path,
      paper: null,
      shapes: this.shapes,
      symbols: this.symbols,
      pins: this.pins,
      links: [],
      bounds,
    }
    if (this.labels.length) sheet.labels = this.labels
    if (file) sheet.file = file
    return sheet
  }
}

function withPart(shape: SchShape, part: number | undefined) {
  if (part !== undefined) shape.part = part
  return shape
}
