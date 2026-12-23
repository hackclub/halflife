import {
  Clipper,
  ClipType,
  EndType,
  FillRule,
  JoinType,
  PointInPolygonResult,
  PolyTree64,
  Clipper64,
  type Path64,
  type Paths64,
  type PolyPath64,
} from 'clipper2-ts'
import { emptyBounds, shapeBounds, type Bounds, type ItemKind, type Shape } from '../model'

// Eagle saves a copper pour's outline and settings but not the copper it pours: it fills polygons again whenever the
// ratsnest runs. This fills them the same way: the outline, less every other net's copper widened by its clearance,
// the board edge, holes and restrict areas, with thermal spokes to the polygon's own pads, slivers narrower than the
// polygon's line removed, and islands that reach none of its own copper dropped.

const SCALE = 10_000
const ARC_TOLERANCE = 0.005 * SCALE
const MIN_AREA = 1e-4 * SCALE * SCALE

export interface PourCopper {
  layer: number
  net?: number
  kind: ItemKind
  shape: Shape
}

// A pad or via of a pour's own net, joined to it by four thermal spokes along its own axes unless it asks not to be.
export interface PourPad {
  layer: number
  net?: number
  kind: 'pad' | 'via'
  shape: Shape
  x: number
  y: number
  // The pad's axes in model coordinates, and how far it reaches along each.
  ux: number
  uy: number
  hx: number
  hy: number
  // The spoke width Eagle starts from: half the drill, or half an SMD's shorter side.
  spoke: number
  thermals: boolean
}

export interface Pour {
  layer: number
  net: number
  netClass: number
  ring: Float64Array
  width: number
  isolate: number
  rank: number
  kind: 'solid' | 'hatch' | 'cutout'
  spacing: number
  thermals: boolean
  orphans: boolean
}

export interface PourRules {
  wireWire: number
  wirePad: number
  wireVia: number
  copperDimension: number
  thermalIsolate: number
  thermalsForVias: boolean
  classClearance: (a: number, b: number) => number
  netClass: (net: number | undefined) => number
}

export interface PourInput {
  pours: Pour[]
  copper: PourCopper[]
  pads: PourPad[]
  edges: Shape[]
  holes: { x: number; y: number; r: number }[]
  // Restrict areas, by copper layer index.
  restrict: Map<number, Shape[]>
  rules: PourRules
}

const toPath = (pts: Float64Array, closed = false): Path64 => {
  const n =
    closed && pts.length >= 4 && pts[0] === pts[pts.length - 2] && pts[1] === pts[pts.length - 1]
      ? pts.length - 2
      : pts.length
  const out: Path64 = []
  for (let i = 0; i < n; i += 2) out.push({ x: Math.round(pts[i] * SCALE), y: Math.round(pts[i + 1] * SCALE) })
  return out
}

const fromPath = (path: Path64) => {
  const out = new Float64Array(path.length * 2)
  path.forEach((p, i) => {
    out[i * 2] = p.x / SCALE
    out[i * 2 + 1] = p.y / SCALE
  })
  return out
}

// Clipper's offset reads a path wound the other way as a hole and shrinks it, so every outline is wound one way.
const positive = (path: Path64) => (Clipper.isPositive(path) ? path : Clipper.reversePath(path))

const disk = (x: number, y: number, r: number): Path64 =>
  positive(Clipper.ellipse({ x: Math.round(x * SCALE), y: Math.round(y * SCALE) }, Math.max(r, 0.001) * SCALE))

// A filled shape's rings as paths wound the usual way, holes the other way.
function areaPaths(rings: Float64Array[]): Paths64 {
  const paths = rings.filter((r) => r.length >= 6).map((r) => toPath(r, true))
  if (paths.length === 1) return [positive(paths[0])]
  return Clipper.union(paths, FillRule.EvenOdd)
}

// Shapes widened by d, collected by how much each outline or centre line still has to grow, so one offset call does
// a whole group.
class Grower {
  #open = new Map<number, Paths64>()
  #closed = new Map<number, Paths64>()
  ready: Paths64 = []

  #group(map: Map<number, Paths64>, delta: number) {
    const key = Math.round(delta * SCALE)
    let paths = map.get(key)
    if (!paths) map.set(key, (paths = []))
    return paths
  }

  add(shape: Shape, d: number) {
    if (shape.t === 'circle') {
      if (shape.w <= 0) this.ready.push(disk(shape.x, shape.y, shape.r + d))
      else {
        const outer = disk(shape.x, shape.y, shape.r + shape.w / 2 + d)
        const inner = shape.r - shape.w / 2 - d
        if (inner > 0) this.ready.push(outer, Clipper.reversePath(disk(shape.x, shape.y, inner)))
        else this.ready.push(outer)
      }
    } else if (shape.t === 'line') {
      if (shape.pts.length < 2) return
      if (shape.pts.length === 2) this.ready.push(disk(shape.pts[0], shape.pts[1], shape.w / 2 + d))
      else this.#group(this.#open, shape.w / 2 + d).push(toPath(shape.pts))
    } else {
      this.#group(this.#closed, d).push(...areaPaths(shape.rings))
    }
  }

  paths(): Paths64 {
    const out = [...this.ready]
    for (const [delta, paths] of this.#open)
      out.push(...Clipper.inflatePaths(paths, Math.max(delta, 1), JoinType.Round, EndType.Round, 2, ARC_TOLERANCE))
    for (const [delta, paths] of this.#closed) {
      if (delta <= 0) out.push(...Clipper.union(paths, FillRule.NonZero))
      else out.push(...Clipper.inflatePaths(paths, delta, JoinType.Round, EndType.Polygon, 2, ARC_TOLERANCE))
    }
    return out
  }
}

const overlaps = (a: Bounds, b: Bounds, pad = 0) =>
  a.minX - pad <= b.maxX && a.maxX + pad >= b.minX && a.minY - pad <= b.maxY && a.maxY + pad >= b.minY

function boundsOfRing(ring: Float64Array) {
  const b = emptyBounds()
  for (let i = 0; i < ring.length; i += 2) {
    b.minX = Math.min(b.minX, ring[i])
    b.maxX = Math.max(b.maxX, ring[i])
    b.minY = Math.min(b.minY, ring[i + 1])
    b.maxY = Math.max(b.maxY, ring[i + 1])
  }
  return b
}

interface Island {
  outer: Path64
  holes: Path64[]
}

function islands(tree: PolyPath64, out: Island[] = []): Island[] {
  for (let i = 0; i < tree.count; i++) {
    const outer = tree.child(i)
    if (!outer.poly) continue
    const holes: Path64[] = []
    for (let j = 0; j < outer.count; j++) {
      const hole = outer.child(j)
      if (hole.poly) holes.push(hole.poly)
      islands(hole, out)
    }
    out.push({ outer: outer.poly, holes })
  }
  return out
}

function contains(island: Island, x: number, y: number) {
  const p = { x: Math.round(x * SCALE), y: Math.round(y * SCALE) }
  if (Clipper.pointInPolygon(p, island.outer) === PointInPolygonResult.IsOutside) return false
  return !island.holes.some((h) => Clipper.pointInPolygon(p, h) === PointInPolygonResult.IsInside)
}

// Eagle's hatch: lines both ways at the polygon's spacing, cut to where its centre line may run.
function hatch(region: Paths64, spacing: number, width: number): Paths64 {
  const b = Clipper.getBoundsPaths(region)
  const step = Math.max(spacing, width * 1.5) * SCALE
  const lines: Paths64 = []
  for (let x = b.left; x <= b.right; x += step)
    lines.push([
      { x: Math.round(x), y: b.top },
      { x: Math.round(x), y: b.bottom },
    ])
  for (let y = b.top; y <= b.bottom; y += step)
    lines.push([
      { x: b.left, y: Math.round(y) },
      { x: b.right, y: Math.round(y) },
    ])
  const clipper = new Clipper64()
  clipper.addOpenSubject(lines)
  clipper.addClip(region)
  const closed: Paths64 = []
  const open: Paths64 = []
  clipper.execute(ClipType.Intersection, FillRule.NonZero, closed, open)
  return open
}

const lineShape = (path: Path64, w: number, close: boolean): Shape => {
  const pts = fromPath(close ? [...path, path[0]] : path)
  return { t: 'line', pts, w }
}

function fillOne(
  input: PourInput,
  pour: Pour,
  earlier: { pour: Pour; region: Paths64 }[],
  cutouts: Paths64,
): { region: Paths64; shapes: Shape[] } {
  const { rules } = input
  const w = pour.width
  // Eagle pours by running lines as wide as the polygon's along a centre line: the outline is that centre line's
  // limit, and the centre line keeps half a line width further from everything than the copper does.
  const half = w / 2
  const outline = areaPaths([pour.ring])
  const area = boundsOfRing(pour.ring)
  const reach = Math.max(pour.isolate, rules.wireWire, rules.copperDimension, rules.thermalIsolate) + w + 1
  const near = (shape: Shape) => overlaps(shapeBounds(shape), area, reach)
  const clearance = (kind: ItemKind, net: number | undefined) => {
    const base = kind === 'pad' ? rules.wirePad : kind === 'via' ? rules.wireVia : rules.wireWire
    return Math.max(pour.isolate, base, rules.classClearance(pour.netClass, rules.netClass(net)))
  }

  const blocked = new Grower()
  const obstacles: { shape: Shape; d: number }[] = []
  const block = (shape: Shape, d: number) => {
    blocked.add(shape, d + half)
    obstacles.push({ shape, d })
  }
  for (const item of input.copper)
    if (item.layer === pour.layer && item.net !== pour.net && near(item.shape))
      block(item.shape, clearance(item.kind, item.net))
  const reliefs: { pad: PourPad; dx: number; dy: number; extent: number; spoke: number; gap: number }[] = []
  const anchors: [number, number][] = []
  for (const pad of input.pads) {
    if (pad.layer !== pour.layer || !near(pad.shape)) continue
    if (pad.net !== pour.net) {
      block(pad.shape, clearance(pad.kind, pad.net))
      continue
    }
    const relief = pour.thermals && pad.thermals && (pad.kind === 'pad' || rules.thermalsForVias)
    if (!relief) {
      anchors.push([pad.x, pad.y])
      continue
    }
    const gap = Math.max(rules.thermalIsolate, 0)
    blocked.add(pad.shape, gap + half)
    const spoke = Math.max(w, pad.spoke)
    for (const [dx, dy, extent] of [
      [pad.ux, pad.uy, pad.hx],
      [-pad.ux, -pad.uy, pad.hx],
      [-pad.uy, pad.ux, pad.hy],
      [pad.uy, -pad.ux, pad.hy],
    ])
      reliefs.push({ pad, dx, dy, extent, spoke, gap })
  }
  for (const edge of input.edges) if (near(edge)) blocked.add(edge, rules.copperDimension + half)
  for (const hole of input.holes)
    if (overlaps({ minX: hole.x, maxX: hole.x, minY: hole.y, maxY: hole.y }, area, hole.r + reach))
      blocked.ready.push(disk(hole.x, hole.y, hole.r + rules.copperDimension + half))
  for (const shape of input.restrict.get(pour.layer) ?? []) if (near(shape)) blocked.add(shape, half)
  for (const done of earlier) {
    if (done.pour.layer !== pour.layer || done.pour.net === pour.net) continue
    const d = Math.max(pour.isolate, done.pour.isolate, rules.wireWire) + done.pour.width / 2 + half
    // Only the part of the other pour near this one matters, and growing a whole plane is slow.
    const margin = d + 1
    const nearby = Clipper.rectClip(
      {
        left: Math.floor((area.minX - margin) * SCALE),
        top: Math.floor((area.minY - margin) * SCALE),
        right: Math.ceil((area.maxX + margin) * SCALE),
        bottom: Math.ceil((area.maxY + margin) * SCALE),
      },
      done.region,
    )
    if (nearby.length)
      blocked.ready.push(
        ...Clipper.inflatePaths(
          Clipper.simplifyPaths(nearby, ARC_TOLERANCE),
          d * SCALE,
          JoinType.Round,
          EndType.Polygon,
          2,
          ARC_TOLERANCE,
        ),
      )
  }
  if (cutouts.length)
    blocked.ready.push(
      ...Clipper.inflatePaths(cutouts, half * SCALE, JoinType.Round, EndType.Polygon, 2, ARC_TOLERANCE),
    )
  for (const item of input.copper)
    if (item.layer === pour.layer && item.net === pour.net && item.shape.t === 'line') {
      const pts = item.shape.pts
      for (let i = 0; i < pts.length; i += 2) anchors.push([pts[i], pts[i + 1]])
    }

  const region = Clipper.difference(outline, blocked.paths(), FillRule.NonZero)

  // Spokes reach from the pad across its gap into the pour, kept clear of everything else on the way.
  const grownOutline = reliefs.length
    ? Clipper.inflatePaths(outline, half * SCALE, JoinType.Round, EndType.Polygon)
    : []
  const spokeShapes: { shapes: Shape[]; at: [number, number][] }[] = []
  for (const r of reliefs) {
    const length = r.extent + r.gap + w + r.spoke
    const x2 = r.pad.x + r.dx * length
    const y2 = r.pad.y + r.dy * length
    const line: Shape = { t: 'line', pts: new Float64Array([r.pad.x, r.pad.y, x2, y2]), w: r.spoke }
    const box = shapeBounds(line)
    const nearby = new Grower()
    for (const o of obstacles) if (overlaps(shapeBounds(o.shape), box, o.d + 0.01)) nearby.add(o.shape, o.d)
    const spoke = new Grower()
    spoke.add(line, 0)
    const piece = Clipper.difference(
      Clipper.intersect(spoke.paths(), grownOutline, FillRule.NonZero),
      nearby.paths(),
      FillRule.NonZero,
    )
    // Points along the spoke past the gap: the pour reaches the spoke if any of them is inside it.
    const at: [number, number][] = []
    for (let k = 0; k <= 6; k++) {
      const t = r.extent + r.gap + ((length - r.extent - r.gap) * k) / 6
      at.push([r.pad.x + r.dx * t, r.pad.y + r.dy * t])
    }
    spokeShapes.push({ shapes: piece.map((path) => ({ t: 'poly', rings: [fromPath(path)] })), at })
  }

  const tree = new PolyTree64()
  const clipper = new Clipper64()
  clipper.addSubject(region)
  clipper.execute(ClipType.Union, FillRule.NonZero, tree)
  // Stroked at the polygon's width, even a sliver of centre line is copper; without a width it has to have area.
  let pieces = islands(tree).filter((island) => Math.abs(Clipper.area(island.outer)) > MIN_AREA || w > 0)
  const spokeAnchors = spokeShapes.flatMap((s) => s.at)
  if (!pour.orphans)
    pieces = pieces.filter((island) => [...anchors, ...spokeAnchors].some(([x, y]) => contains(island, x, y)))
  const kept = pieces.flatMap((island) => [island.outer, ...island.holes])

  const shapes: Shape[] = []
  if (pour.kind === 'hatch') {
    for (const line of hatch(kept, pour.spacing, w)) shapes.push(lineShape(line, Math.max(w, 0.05), false))
  } else
    for (const island of pieces)
      shapes.push({ t: 'poly', rings: [fromPath(island.outer), ...island.holes.map(fromPath)] })
  if (w > 0) for (const path of kept) shapes.push(lineShape(path, w, true))
  for (const s of spokeShapes)
    if (s.at.some(([x, y]) => pieces.some((island) => contains(island, x, y)))) shapes.push(...s.shapes)
  return { region: kept, shapes }
}

// Each polygon's copper as shapes (its filled area, the line stroked along its edges and its thermal spokes), or null
// where it couldn't be worked out.
export function pourPolygons(input: PourInput): (Shape[] | null)[] {
  const out: (Shape[] | null)[] = input.pours.map(() => null)
  const cutouts = new Map<number, Paths64>()
  for (const pour of input.pours) {
    if (pour.kind !== 'cutout') continue
    const list = cutouts.get(pour.layer) ?? []
    list.push(
      ...Clipper.inflatePaths(areaPaths([pour.ring]), (pour.width / 2) * SCALE, JoinType.Round, EndType.Polygon),
    )
    cutouts.set(pour.layer, list)
  }
  // Lower ranks pour first and keep their copper; later polygons of other nets keep clear of it.
  const order = input.pours
    .map((pour, i) => ({ pour, i }))
    .filter(({ pour }) => pour.kind !== 'cutout')
    .sort((a, b) => a.pour.rank - b.pour.rank || a.i - b.i)
  const earlier: { pour: Pour; region: Paths64 }[] = []
  for (const { pour, i } of order) {
    try {
      const { region, shapes } = fillOne(input, pour, earlier, cutouts.get(pour.layer) ?? [])
      out[i] = shapes
      earlier.push({ pour, region })
    } catch {
      out[i] = null
    }
  }
  return out
}
