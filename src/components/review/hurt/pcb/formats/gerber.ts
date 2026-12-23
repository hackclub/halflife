import { plot, type Layer, type ReadResult } from '@tracespace/core'
import {
  CIRCLE,
  CLEAR,
  COMMENT,
  COORDINATE_FORMAT,
  createParser,
  DRILL,
  GRAPHIC,
  LOAD_POLARITY,
  REGION_MODE,
  SEGMENT,
  SHAPE,
  TOOL_CHANGE,
  TOOL_DEFINITION,
  type GerberNode,
  type GerberTree,
  type GraphicType,
  type Polarity,
} from '@tracespace/parser'
import {
  identifyLayers,
  SIDE_ALL,
  SIDE_BOTTOM,
  SIDE_INNER,
  SIDE_TOP,
  TYPE_COPPER,
  TYPE_DRAWING,
  TYPE_DRILL,
  TYPE_OUTLINE,
  TYPE_SILKSCREEN,
  TYPE_SOLDERMASK,
  TYPE_SOLDERPASTE,
} from '@tracespace/identify-layers'
import type { ImageTree, PathSegment, Shape as PlotShape } from '@tracespace/plotter'
import {
  emptyBounds,
  grow,
  hasArea,
  shapeBounds,
  type Board,
  type BoardLayer,
  type Bounds,
  type Hole,
  type Item,
  type Shape,
} from '../model'
import { cutAway } from './planes'
import { repeatSteps } from './stepRepeat'

const DRAWING_LAYER = /\.(gdd|gdl)$/i
const OUTLINE_LAYER = /\.gm$/i
const NOT_DRILL = /fab|drl_map|drill_map/i
const NON_PLATED = /npth|non[-_ ]?plated|unplated/i
const EAGLE_CAM = /\.(cmp|sol|stc|sts|plc|pls|crc|crs)$/i
const GERBER_HEAD = /^\s*(%|G\d|D\d|M\d|T\d|;|X-?\d|Y-?\d)/
const EXCELLON_HEAD = /^\s*(;[^\n]*\n\s*)*M48/
const FILE_FUNCTION = /TF\.FileFunction,([^*%\r\n]+)/
const FILE_FORMAT = /FORMAT=\{?(\d):(\d)/
const X2_SIDES: Record<string, Layer['side']> = { Top: SIDE_TOP, Bot: SIDE_BOTTOM, Inr: SIDE_INNER }
const X2_TYPES: Record<string, Layer['type']> = {
  Copper: TYPE_COPPER,
  Soldermask: TYPE_SOLDERMASK,
  Legend: TYPE_SILKSCREEN,
  Paste: TYPE_SOLDERPASTE,
  Profile: TYPE_OUTLINE,
  Plated: TYPE_DRILL,
  NonPlated: TYPE_DRILL,
}
const MM_PER_INCH = 25.4
const PARSE_CHUNK = 64 * 1024
const ARC_STEP = Math.PI / 32

type Identity = Pick<Layer, 'type' | 'side'> & { copperIndex?: number; plated?: boolean }

interface Parsed {
  read: ReadResult
  identities: Map<string, Identity>
}

// Tracespace's plotter ignores %LPC*%, so each polarity change gets a flash of a marker aperture, at the current point
// and with the tool put back after it, that tells addTree which plotted shapes clear rather than add.
const MARK_DIAMETER = { dark: 0.000123457, clear: 0.000234567 }
const MARK_CODE = { dark: 'fart-polarity-dark', clear: 'fart-polarity-clear' }

function markPolarity(tree: GerberTree) {
  if (!tree.children.some((n) => n.type === LOAD_POLARITY && n.polarity === CLEAR)) return
  const out: GerberNode[] = []
  const defined = new Set<string>()
  let tool: string | undefined
  let region = false
  let pending: Polarity | null = null
  let modal: GraphicType = null
  const mark = (polarity: Polarity) => {
    const code = MARK_CODE[polarity]
    if (defined.has(code)) out.push({ type: TOOL_CHANGE, code })
    else {
      out.push({ type: TOOL_DEFINITION, code, shape: { type: CIRCLE, diameter: MARK_DIAMETER[polarity] }, hole: null })
      defined.add(code)
    }
    out.push({ type: GRAPHIC, graphic: SHAPE, coordinates: {} })
    if (tool !== undefined) out.push({ type: TOOL_CHANGE, code: tool })
  }
  for (let node of tree.children) {
    if (node.type === LOAD_POLARITY) {
      if (region) pending = node.polarity
      else mark(node.polarity)
      continue
    }
    if (node.type === TOOL_DEFINITION || node.type === TOOL_CHANGE) tool = node.code
    // The marker's flash would end a run of coordinate-only lines, so they say they are segments.
    if (node.type === GRAPHIC) {
      if (node.graphic === SEGMENT) modal = SEGMENT
      else if (node.graphic !== null) modal = null
      else if (modal === SEGMENT) node = { ...node, graphic: SEGMENT }
    }
    out.push(node)
    if (node.type === REGION_MODE) {
      region = node.region
      if (!region && pending) {
        mark(pending)
        pending = null
      }
    }
  }
  tree.children = out
}

function markOf(shape: PlotShape): Polarity | null {
  if (shape.type !== 'circle') return null
  const d = shape.r * 2
  if (Math.abs(d - MARK_DIAMETER.dark) < 1e-12) return 'dark'
  if (Math.abs(d - MARK_DIAMETER.clear) < 1e-12) return 'clear'
  return null
}

// Clear shapes take away from what the file drew before them, so they are cut out of those shapes here and every
// later step sees plain copper.
function applyClear(items: Item[]): Item[] {
  const out: (Item | null)[] = []
  const boxes: Bounds[] = []
  let i = 0
  while (i < items.length) {
    if (!items[i].clear) {
      out.push(items[i])
      boxes.push(shapeBounds(items[i].shape))
      i++
      continue
    }
    const run: { shape: Shape; box: Bounds }[] = []
    const all = emptyBounds()
    for (; i < items.length && items[i].clear; i++) {
      const box = shapeBounds(items[i].shape)
      run.push({ shape: items[i].shape, box })
      shapeBounds(items[i].shape, all)
    }
    for (let k = 0; k < out.length; k++) {
      const item = out[k]
      if (!item || !overlaps(boxes[k], all)) continue
      const hits = run.filter((c) => overlaps(c.box, boxes[k]))
      if (!hits.length) continue
      const rest = cutAway(
        [item.shape],
        hits.map((c) => c.shape),
      )
      out[k] = rest ? { ...item, shape: rest } : null
      if (rest) boxes[k] = shapeBounds(rest)
    }
  }
  return out.filter((item): item is Item => item !== null)
}

const overlaps = (a: Bounds, b: Bounds) => a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY

function parseLayer(text: string) {
  const parser = createParser()
  for (let i = 0; i < text.length; i += PARSE_CHUNK) parser.feed(text.slice(i, i + PARSE_CHUNK))
  return parser.result()
}

function x2Identity(text: string): Identity | null {
  const match = FILE_FUNCTION.exec(text.slice(0, 8192))
  if (!match) return null
  const [kind, ...rest] = match[1].split(',')
  const type = X2_TYPES[kind] ?? TYPE_DRAWING
  if (type === TYPE_DRILL) return { type, side: SIDE_ALL, plated: kind !== 'NonPlated' }
  if (type === TYPE_OUTLINE) return { type, side: SIDE_ALL }
  if (type === TYPE_DRAWING) return { type, side: null }
  const side = rest.map((part) => X2_SIDES[part]).find(Boolean) ?? null
  const copperIndex = Number(/^L(\d+)$/.exec(rest[0] ?? '')?.[1] ?? 0) || undefined
  return { type, side: type === TYPE_COPPER ? (side ?? SIDE_INNER) : side, copperIndex }
}

function isLayerText(name: string, text: string) {
  if (/\.txt$/i.test(name)) return EXCELLON_HEAD.test(text)
  if (EAGLE_CAM.test(name)) return GERBER_HEAD.test(text)
  return true
}

function keepCommentFormat(tree: GerberTree) {
  let format: [number, number] | null = null
  for (const node of tree.children) {
    if (node.type === COMMENT) {
      const match = FILE_FORMAT.exec(node.comment)
      if (match) format = [Number(match[1]), Number(match[2])]
    } else if (node.type === COORDINATE_FORMAT) {
      if (!node.format && format) node.format = format
      return
    }
  }
}

function guessIdentity(filename: string, identities: ReturnType<typeof identifyLayers>): Identity {
  const identity = identities[filename]
  if (DRAWING_LAYER.test(filename)) return { type: TYPE_DRAWING, side: null }
  if (!identity.type && OUTLINE_LAYER.test(filename)) return { type: TYPE_OUTLINE, side: SIDE_ALL }
  if (identity.type === TYPE_DRILL && NOT_DRILL.test(filename)) return { type: TYPE_DRAWING, side: null }
  return identity
}

function readLayers(files: { name: string; bytes: ArrayBuffer }[]): Parsed {
  const identities = new Map<string, Identity>()
  const trees = files.flatMap(({ name, bytes }, i) => {
    try {
      const text = new TextDecoder().decode(bytes)
      if (!isLayerText(name, text)) return []
      const tree = parseLayer(text)
      if (tree.filetype === DRILL) keepCommentFormat(tree)
      else {
        // Steps are copied first, while each still carries the polarity it starts with.
        repeatSteps(tree)
        markPolarity(tree)
      }
      return [{ id: `layer-${i}`, filename: name, tree, x2: x2Identity(text) }]
    } catch {
      return []
    }
  })
  const guessed = identifyLayers(trees.filter((t) => t.tree.filetype !== DRILL).map((t) => t.filename))
  const layers = trees.map(({ id, filename, tree, x2 }) => {
    const identity: Identity =
      tree.filetype === DRILL
        ? { type: TYPE_DRILL, side: SIDE_ALL, plated: x2?.plated ?? !NON_PLATED.test(filename) }
        : (x2 ?? guessIdentity(filename, guessed))
    identities.set(id, identity)
    return { id, filename, type: identity.type, side: identity.side }
  })
  return { read: { layers, parseTreesById: Object.fromEntries(trees.map(({ id, tree }) => [id, tree])) }, identities }
}

function pickOutline(parsed: ReadResult) {
  const outlines = parsed.layers.filter((l) => l.type === TYPE_OUTLINE)
  if (outlines.length < 2) return
  const working = outlines.find(
    (l) => !plot({ layers: [l], parseTreesById: parsed.parseTreesById }).boardShape.failureReason,
  )
  if (!working) return
  for (const layer of outlines) if (layer !== working) layer.type = TYPE_DRAWING
}

function kicadLayer(identity: Identity, filename: string, innerCount: Map<string, number>): BoardLayer | null {
  const top = identity.side === SIDE_TOP
  const bottom = identity.side === SIDE_BOTTOM
  const sided = (front: string, back: string, kind: BoardLayer['kind']): BoardLayer | null =>
    top
      ? { name: front, kind, side: 'top', label: filename }
      : bottom
        ? { name: back, kind, side: 'bottom', label: filename }
        : null
  switch (identity.type) {
    case TYPE_COPPER: {
      if (top || bottom) return sided('F.Cu', 'B.Cu', 'copper')
      const n = innerCount.get(filename) ?? innerCount.size + 1
      innerCount.set(filename, n)
      return { name: `In${n}.Cu`, kind: 'copper', side: 'inner', label: filename }
    }
    case TYPE_SOLDERMASK:
      return sided('F.Mask', 'B.Mask', 'mask')
    case TYPE_SILKSCREEN:
      return sided('F.SilkS', 'B.SilkS', 'silk')
    case TYPE_SOLDERPASTE:
      return sided('F.Paste', 'B.Paste', 'paste')
    case TYPE_OUTLINE:
      return { name: 'Edge.Cuts', kind: 'edge', side: 'none', label: filename }
    default:
      return null
  }
}

function arcPoints(seg: Extract<PathSegment, { type: 'arc' }>, scale: number, out: number[]) {
  const [cx, cy] = seg.center
  const a0 = seg.start[2]
  const a1 = seg.end[2]
  const steps = Math.max(2, Math.ceil(Math.abs(a1 - a0) / ARC_STEP))
  for (let i = 1; i <= steps; i++) {
    const a = a0 + ((a1 - a0) * i) / steps
    out.push((cx + Math.cos(a) * seg.radius) * scale, -(cy + Math.sin(a) * seg.radius) * scale)
  }
}

// Segments joined end to start become one polyline; a gap starts a new one.
function polylines(segments: PathSegment[], scale: number): number[][] {
  const lines: number[][] = []
  let current: number[] | null = null
  let lastX = NaN
  let lastY = NaN
  for (const seg of segments) {
    const sx = seg.start[0]
    const sy = seg.start[1]
    if (!current || Math.abs(sx - lastX) > 1e-9 || Math.abs(sy - lastY) > 1e-9) {
      current = [sx * scale, -sy * scale]
      lines.push(current)
    }
    if (seg.type === 'arc') arcPoints(seg, scale, current)
    else current.push(seg.end[0] * scale, -seg.end[1] * scale)
    lastX = seg.end[0]
    lastY = seg.end[1]
  }
  return lines
}

function roundedRect(x: number, y: number, w: number, h: number, r: number, scale: number): Float64Array {
  r = Math.min(r, w / 2, h / 2)
  if (r <= 0)
    return new Float64Array([x, y, x + w, y, x + w, y + h, x, y + h].map((v, i) => (i % 2 ? -v * scale : v * scale)))
  const pts: number[] = []
  const corners: [number, number, number][] = [
    [x + w - r, y + r, -Math.PI / 2],
    [x + w - r, y + h - r, 0],
    [x + r, y + h - r, Math.PI / 2],
    [x + r, y + r, Math.PI],
  ]
  for (const [cx, cy, start] of corners)
    for (let i = 0; i <= 8; i++) {
      const a = start + (Math.PI / 2) * (i / 8)
      pts.push((cx + Math.cos(a) * r) * scale, -(cy + Math.sin(a) * r) * scale)
    }
  return new Float64Array(pts)
}

function plotShape(shape: PlotShape, scale: number, emit: (shape: Shape) => void) {
  switch (shape.type) {
    case 'circle':
      emit({ t: 'circle', x: shape.cx * scale, y: -shape.cy * scale, r: shape.r * scale, w: 0 })
      break
    case 'rectangle':
      emit({ t: 'poly', rings: [roundedRect(shape.x, shape.y, shape.xSize, shape.ySize, shape.r ?? 0, scale)] })
      break
    case 'polygon':
      emit({ t: 'poly', rings: [new Float64Array(shape.points.flatMap(([x, y]) => [x * scale, -y * scale]))] })
      break
    case 'outline': {
      const rings = polylines(shape.segments, scale)
        .filter((r) => r.length >= 6)
        .map((r) => new Float64Array(r))
      if (rings.length) emit({ t: 'poly', rings })
      break
    }
    case 'layeredShape': {
      // A macro's exposure-off parts only take away from the flash itself.
      if (!shape.shapes.some((part) => part.erase)) {
        for (const part of shape.shapes) plotShape(part, scale, emit)
        break
      }
      let kept: Shape[] = []
      for (const part of shape.shapes) {
        const pieces: Shape[] = []
        plotShape(part, scale, (s) => pieces.push(s))
        if (!part.erase) kept.push(...pieces)
        else if (kept.length) {
          const rest = cutAway(kept, pieces)
          kept = rest ? [rest] : []
        }
      }
      kept.forEach(emit)
      break
    }
  }
}

function addTree(tree: ImageTree, scale: number, layer: number, items: Item[]) {
  const drawn: Item[] = []
  let clear = false
  const add = (kind: Item['kind'], shape: Shape) =>
    drawn.push(clear ? { layer, kind, shape, clear } : { layer, kind, shape })
  for (const node of tree.children) {
    if (node.type === 'imageShape') {
      const mark = markOf(node.shape)
      if (mark) clear = mark === 'clear'
      else plotShape(node.shape, scale, (shape) => add('pad', shape))
    } else if (node.type === 'imagePath') {
      for (const line of polylines(node.segments, scale))
        add('track', { t: 'line', pts: new Float64Array(line), w: node.width * scale })
    } else if (node.type === 'imageRegion') {
      const rings = polylines(node.segments, scale)
        .filter((r) => r.length >= 6)
        .map((r) => new Float64Array(r))
      if (rings.length) add('zone', { t: 'poly', rings })
    }
  }
  items.push(...(drawn.some((item) => item.clear) ? applyClear(drawn) : drawn))
}

function addDrill(tree: ImageTree, scale: number, plated: boolean, holes: Hole[]) {
  for (const node of tree.children) {
    if (node.type === 'imageShape' && node.shape.type === 'circle') {
      const s = node.shape
      holes.push({ x: s.cx * scale, y: -s.cy * scale, r: s.r * scale, plated })
    } else if (node.type === 'imagePath') {
      for (const seg of node.segments)
        holes.push({
          x: seg.start[0] * scale,
          y: -seg.start[1] * scale,
          x2: seg.end[0] * scale,
          y2: -seg.end[1] * scale,
          r: (node.width * scale) / 2,
          plated,
        })
    }
  }
}

export function readGerbers(files: { name: string; bytes: ArrayBuffer }[], title: string): Board {
  const { read, identities } = readLayers(files)
  if (read.layers.length === 0) throw new Error('No Gerber layers were found.')
  pickOutline(read)
  const plotted = plot(read)
  const layers: BoardLayer[] = []
  const byName = new Map<string, number>()
  const items: Item[] = []
  const holes: Hole[] = []
  const notes: string[] = []
  const inner = new Map<string, number>()
  const innerFiles = read.layers
    .filter((l) => l.type === TYPE_COPPER && identities.get(l.id)?.side === SIDE_INNER)
    .sort(
      (a, b) =>
        (identities.get(a.id)?.copperIndex ?? 0) - (identities.get(b.id)?.copperIndex ?? 0) ||
        a.filename.localeCompare(b.filename),
    )
  innerFiles.forEach((l, i) => inner.set(l.filename, i + 1))
  let user = 0

  for (const layer of read.layers) {
    const tree = plotted.plotTreesById[layer.id]
    if (!tree) continue
    const scale = tree.units === 'mm' ? 1 : MM_PER_INCH
    const identity = identities.get(layer.id) ?? { type: layer.type, side: layer.side }
    identity.type = layer.type
    if (identity.type === TYPE_DRILL) {
      addDrill(tree, scale, identity.plated ?? true, holes)
      continue
    }
    let target = kicadLayer(identity, layer.filename, inner)
    if (target && byName.has(target.name)) {
      if (target.kind === 'edge') target = { name: 'Dwgs.User', kind: 'user', side: 'none', label: layer.filename }
      else notes.push(`${layer.filename} and another file are both ${target.name}; both are drawn on it.`)
    }
    if (!target) {
      user++
      target = { name: `User.${user}`, kind: 'user', side: 'none', label: layer.filename }
      if (!layer.type) notes.push(`${layer.filename} wasn't recognised as a board layer, so it is on ${target.name}.`)
    }
    let index = byName.get(target.name)
    if (index === undefined) {
      index = layers.length
      layers.push(target)
      byName.set(target.name, index)
    }
    addTree(tree, scale, index, items)
  }

  const bounds = emptyBounds()
  const edge = byName.get('Edge.Cuts')
  for (const item of items) if (edge === undefined || item.layer === edge) shapeBounds(item.shape, bounds)
  if (!hasArea(bounds)) for (const item of items) shapeBounds(item.shape, bounds)
  for (const h of holes) grow(bounds, h.x, h.y, h.r)
  if (edge === undefined) notes.push('No board outline was found.')
  if (plotted.boardShape.failureReason && edge !== undefined) notes.push('The board outline is not one closed shape.')

  return { title, layers, items, holes, parts: [], nets: [], bounds, notes }
}
