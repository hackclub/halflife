import {
  Clipper,
  Clipper64,
  ClipType,
  EndType,
  FillRule,
  JoinType,
  PointInPolygonResult,
  PolyTree64,
  type Path64,
  type Paths64,
  type PolyPath64,
} from 'clipper2-ts'
import { emptyBounds, shapeBounds, type Bounds, type Hole, type Item, type Shape } from '../model'

// Copper planes filled from what else is on the board, the way LibrePCB's BoardPlaneFragmentsBuilder fills them, for
// formats that save a plane's outline and rules but not the copper it pours: the board area shrunk by the board
// clearance and cut to the outline, less every other net's copper grown by the clearance, earlier planes and holes,
// opened by the minimum width, with thermal spokes to the plane's own pads and islands that touch none of its own
// copper removed.

const SCALE = 100_000
const TOLERANCE = 0.005 * SCALE
const TINY = 0.00001 * SCALE

export interface PlaneSpec {
  layer: number
  net?: number
  // A closed ring in model coordinates.
  outline: Float64Array
  // Planes with a higher priority fill first and keep their copper; ties go by key.
  priority: number
  key: string
  minWidth: number
  clearance: number
  // Null when the plane isn't kept inside the board or away from unplated holes.
  boardClearance: number | null
  npthClearance: number | null
  connect: 'solid' | 'thermal' | 'none'
  thermalGap: number
  spokeWidth: number
  keepIslands: boolean
}

// Where a pad's thermal spokes start and the direction of the first of its four, 90° apart.
export interface PadSpokes {
  x: number
  y: number
  angle: number
  clearance: number
}

export interface PlaneBoard {
  items: Item[]
  holes: Hole[]
  // Closed board outlines and cutouts; without any, planes aren't cut to the board.
  outlines: Float64Array[]
  cutouts: Float64Array[]
  keepouts: { layer: number; ring: Float64Array }[]
  // By the index of a pad's item.
  spokes: Map<number, PadSpokes>
}

const toPath = (pts: Float64Array, closed: boolean): Path64 => {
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
  for (let i = 0; i < path.length; i++) {
    out[i * 2] = path[i].x / SCALE
    out[i * 2 + 1] = path[i].y / SCALE
  }
  return out
}

const disk = (x: number, y: number, r: number): Path64 => {
  const path = Clipper.ellipse(
    { x: Math.round(x * SCALE), y: Math.round(y * SCALE) },
    Math.max(r * SCALE, 1),
    Math.max(r * SCALE, 1),
    Math.max(16, Math.min(256, Math.ceil(Math.PI / Math.acos(Math.max(0, 1 - TOLERANCE / Math.max(r * SCALE, 1)))))),
  )
  return Clipper.isPositive(path) ? path : Clipper.reversePath(path)
}

// A filled area's rings, holes included, as clean paths.
const area = (rings: Float64Array[]): Paths64 =>
  Clipper.union(
    rings.filter((r) => r.length >= 6).map((r) => toPath(r, true)),
    FillRule.EvenOdd,
  )

const grow = (paths: Paths64, d: number): Paths64 =>
  d === 0 ? paths : Clipper.inflatePaths(paths, d * SCALE, JoinType.Round, EndType.Polygon, 2, TOLERANCE)

// Shapes grown by a distance each, grouped so one offset call handles every line of the same reach.
class Grower {
  ready: Paths64 = []
  #lines = new Map<number, Paths64>()
  #areas = new Map<number, Paths64>()

  #group(map: Map<number, Paths64>, d: number) {
    const key = Math.round(d * SCALE)
    let paths = map.get(key)
    if (!paths) map.set(key, (paths = []))
    return paths
  }

  add(shape: Shape, d: number) {
    if (shape.t === 'circle') {
      if (shape.w <= 0) this.ready.push(disk(shape.x, shape.y, shape.r + d))
      else {
        this.ready.push(disk(shape.x, shape.y, shape.r + shape.w / 2 + d))
        const inner = shape.r - shape.w / 2 - d
        if (inner > 0) this.ready.push(Clipper.reversePath(disk(shape.x, shape.y, inner)))
      }
    } else if (shape.t === 'line') {
      if (shape.pts.length < 2) return
      const reach = Math.max(shape.w, 0.000001) / 2 + d
      if (reach <= 0) return
      if (shape.pts.length === 2) this.ready.push(disk(shape.pts[0], shape.pts[1], reach))
      else this.#group(this.#lines, reach).push(toPath(shape.pts, false))
    } else this.#group(this.#areas, d).push(...area(shape.rings))
  }

  paths(): Paths64 {
    const out = [...this.ready]
    for (const [d, paths] of this.#lines)
      out.push(...Clipper.inflatePaths(paths, Math.max(d, 1), JoinType.Round, EndType.Round, 2, TOLERANCE))
    for (const [d, paths] of this.#areas)
      out.push(
        ...(d === 0
          ? Clipper.union(paths, FillRule.NonZero)
          : Clipper.inflatePaths(paths, d, JoinType.Round, EndType.Polygon, 2, TOLERANCE)),
      )
    return out
  }
}

const pathsOf = (shape: Shape, d = 0) => {
  const g = new Grower()
  g.add(shape, d)
  return g.paths()
}

const near = (a: Bounds, b: Bounds, pad: number) =>
  a.minX - pad <= b.maxX && a.maxX + pad >= b.minX && a.minY - pad <= b.maxY && a.maxY + pad >= b.minY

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

function toIslands(clipType: ClipType, subject: Paths64, clip: Paths64): Island[] {
  const tree = new PolyTree64()
  const clipper = new Clipper64()
  clipper.addSubject(subject)
  if (clip.length) clipper.addClip(clip)
  clipper.execute(clipType, FillRule.NonZero, tree)
  return islands(tree)
}

const inside = (p: { x: number; y: number }, paths: Paths64) => {
  let winding = 0
  for (const path of paths)
    if (Clipper.pointInPolygon(p, path) !== PointInPolygonResult.IsOutside) winding += Clipper.isPositive(path) ? 1 : -1
  return winding !== 0
}

const anyInside = (path: Path64, paths: Paths64) => path.some((p) => inside(p, paths))
const allInside = (path: Path64, paths: Paths64) => path.every((p) => inside(p, paths))

const boundsOf = (pts: Float64Array) => {
  const b = emptyBounds()
  for (let i = 0; i < pts.length; i += 2) {
    b.minX = Math.min(b.minX, pts[i])
    b.maxX = Math.max(b.maxX, pts[i])
    b.minY = Math.min(b.minY, pts[i + 1])
    b.maxY = Math.max(b.maxY, pts[i + 1])
  }
  return b
}

// The copper each plane pours, as filled polygons, or null where it couldn't be worked out.
export function fillPlanes(board: PlaneBoard, planes: PlaneSpec[]): (Shape[] | null)[] {
  const out: (Shape[] | null)[] = planes.map(() => null)
  let boardArea: Paths64 | null = null
  if (board.outlines.length) {
    boardArea = Clipper.union(
      board.outlines.map((r) => toPath(r, true)),
      FillRule.NonZero,
    )
    if (board.cutouts.length) boardArea = Clipper.difference(boardArea, area(board.cutouts), FillRule.NonZero)
  }
  const boxes = board.items.map((item) => shapeBounds(item.shape))
  const order = planes
    .map((plane, i) => ({ plane, i }))
    .sort((a, b) => b.plane.priority - a.plane.priority || (a.plane.key < b.plane.key ? 1 : -1))
  const done: { plane: PlaneSpec; fill: Paths64 }[] = []

  for (const { plane, i } of order) {
    try {
      const outline = toPath(plane.outline, true)
      const box = boundsOf(plane.outline)
      let fragments: Paths64
      if (plane.boardClearance !== null && boardArea) {
        fragments = Clipper.intersect(grow(boardArea, -plane.boardClearance), [outline], FillRule.EvenOdd)
      } else fragments = Clipper.union([outline], FillRule.EvenOdd)
      const full = fragments
      const removed = new Grower()
      const connected = new Grower()
      const reach = Math.max(plane.clearance, plane.thermalGap, plane.npthClearance ?? 0) + 1

      for (const other of done)
        if (other.plane.layer === plane.layer && other.plane.net !== plane.net)
          removed.ready.push(...grow(other.fill, Math.max(plane.clearance, other.plane.clearance)))
      for (const zone of board.keepouts) if (zone.layer === plane.layer) removed.ready.push(...area([zone.ring]))
      for (const hole of board.holes) {
        if (
          !near({ minX: hole.x, maxX: hole.x2 ?? hole.x, minY: hole.y, maxY: hole.y2 ?? hole.y }, box, hole.r + reach)
        )
          continue
        const sameNet = plane.net !== undefined && hole.net === plane.net
        const d = hole.plated ? (sameNet ? null : plane.clearance) : plane.npthClearance
        if (d === null) continue
        const pts = new Float64Array(hole.x2 === undefined ? [hole.x, hole.y] : [hole.x, hole.y, hole.x2, hole.y2!])
        removed.add({ t: 'line', pts, w: hole.r * 2 }, d)
      }

      const padAreas: Paths64[] = []
      const padClearances: Paths64[] = []
      const padsShrunk: Paths64 = []
      const spokeWidth = Math.max(plane.spokeWidth, plane.minWidth) + TINY / SCALE
      board.items.forEach((item, index) => {
        if (item.layer !== plane.layer || item.clear || !near(boxes[index], box, reach)) return
        const sameNet = plane.net !== undefined && item.net === plane.net
        if (item.kind === 'via') {
          if (sameNet) connected.add(item.shape, 0)
          else removed.add(item.shape, plane.clearance)
          return
        }
        if (item.kind !== 'pad') {
          if (sameNet) connected.add(item.shape, 0)
          else removed.add(item.shape, plane.clearance)
          return
        }
        if (sameNet) connected.add(item.shape, 0)
        if (sameNet && plane.connect === 'solid') return
        const info = board.spokes.get(index)
        const clearance = Math.max(sameNet ? plane.thermalGap : plane.clearance, info?.clearance ?? 0)
        let cut = pathsOf(item.shape, clearance)
        if (sameNet && plane.connect === 'thermal' && info && cut.some((path) => anyInside(path, [outline]))) {
          const length = Math.max(box.maxX - box.minX, box.maxY - box.minY) * 2 + 10
          const spokes = new Grower()
          for (let k = 0; k < 4; k++) {
            const a = info.angle + (k * Math.PI) / 2
            spokes.add(
              {
                t: 'line',
                pts: new Float64Array([info.x, info.y, info.x + Math.cos(a) * length, info.y + Math.sin(a) * length]),
                w: spokeWidth,
              },
              0,
            )
          }
          cut = Clipper.difference(cut, spokes.paths(), FillRule.NonZero)
          padAreas.push(pathsOf(item.shape))
          padClearances.push(pathsOf(item.shape, clearance + plane.minWidth - (TOLERANCE + TINY) / SCALE))
          padsShrunk.push(...pathsOf(item.shape, -(TOLERANCE + TINY) / SCALE))
        }
        removed.ready.push(...cut)
      })

      fragments = Clipper.difference(fragments, removed.paths(), FillRule.NonZero)
      const opening = plane.minWidth / 2 - 1 / SCALE
      if (opening > 0) fragments = grow(grow(fragments, -opening), opening)

      // Split spokes off their pads, then drop the ones that never reach the plane.
      let pieces = toIslands(ClipType.Difference, fragments, padsShrunk).filter((island) => {
        let pad = -1
        for (let k = 0; k < padAreas.length; k++)
          if (anyInside(island.outer, padAreas[k])) {
            if (pad >= 0) return true
            pad = k
          }
        return !(pad >= 0 && allInside(island.outer, padClearances[pad]))
      })
      if (padAreas.length)
        pieces = toIslands(
          ClipType.Union,
          pieces.flatMap((p) => [p.outer, ...p.holes]),
          Clipper.intersect(padAreas.flat(), full, FillRule.NonZero),
        )
      if (plane.net !== undefined && !plane.keepIslands) {
        const own = connected.paths()
        const ownBoxes = own.map((p) => Clipper.getBounds(p))
        pieces = pieces.filter((island) => {
          const b = Clipper.getBounds(island.outer)
          const nearby = own.filter(
            (_, k) =>
              ownBoxes[k].left <= b.right &&
              ownBoxes[k].right >= b.left &&
              ownBoxes[k].top <= b.bottom &&
              ownBoxes[k].bottom >= b.top,
          )
          return (
            nearby.length > 0 && Clipper.intersect([island.outer, ...island.holes], nearby, FillRule.NonZero).length > 0
          )
        })
      }
      const fill = pieces.flatMap((p) => [p.outer, ...p.holes])
      done.push({ plane, fill })
      out[i] = pieces.map((p) => ({ t: 'poly', rings: [fromPath(p.outer), ...p.holes.map(fromPath)] }))
    } catch {
      out[i] = null
    }
  }
  return out
}

// A filled area given as rings with SVG's even-odd sense split into its separate pieces, each an outline followed by
// its holes, so pieces that don't touch aren't read as one piece of copper.
export function areaPieces(rings: Float64Array[]): Float64Array[][] {
  const paths = rings.filter((r) => r.length >= 6).map((r) => toPath(r, true))
  if (paths.length < 2) return paths.map((p) => [fromPath(p)])
  const tree = new PolyTree64()
  const clipper = new Clipper64()
  clipper.addSubject(paths)
  clipper.execute(ClipType.Union, FillRule.EvenOdd, tree)
  return islands(tree).map((island) => [fromPath(island.outer), ...island.holes.map(fromPath)])
}

// What is left of some shapes once others are cut out of them, as one filled shape.
export function cutAway(shapes: Shape[], cuts: Shape[]): Shape | null {
  const keep = new Grower()
  for (const s of shapes) keep.add(s, 0)
  const cut = new Grower()
  for (const s of cuts) cut.add(s, 0)
  const rest = Clipper.difference(Clipper.union(keep.paths(), FillRule.NonZero), cut.paths(), FillRule.NonZero)
  return rest.length ? { t: 'poly', rings: rest.map(fromPath) } : null
}
