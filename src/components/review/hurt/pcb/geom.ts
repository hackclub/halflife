import type { Shape } from './model'

// A shape broken into pieces that can be measured against each other: segments with a radius (a stroke, a ring edge
// with radius 0, or a dot when both ends are the same point), plus the filled polygons that can contain other shapes.

export interface Piece {
  owner: number
  ax: number
  ay: number
  bx: number
  by: number
  r: number
}

export function pieces(shape: Shape, owner: number, out: Piece[]) {
  if (shape.t === 'circle') {
    if (shape.w > 0) {
      const r = shape.r
      const steps = 16
      for (let i = 0; i < steps; i++) {
        const a0 = (i / steps) * Math.PI * 2
        const a1 = ((i + 1) / steps) * Math.PI * 2
        out.push({
          owner,
          ax: shape.x + Math.cos(a0) * r,
          ay: shape.y + Math.sin(a0) * r,
          bx: shape.x + Math.cos(a1) * r,
          by: shape.y + Math.sin(a1) * r,
          r: shape.w / 2,
        })
      }
    } else out.push({ owner, ax: shape.x, ay: shape.y, bx: shape.x, by: shape.y, r: shape.r })
  } else if (shape.t === 'line') {
    const p = shape.pts
    const r = shape.w / 2
    if (p.length === 2) out.push({ owner, ax: p[0], ay: p[1], bx: p[0], by: p[1], r })
    for (let i = 0; i + 3 < p.length; i += 2) out.push({ owner, ax: p[i], ay: p[i + 1], bx: p[i + 2], by: p[i + 3], r })
  } else {
    for (const ring of shape.rings) {
      const n = ring.length
      for (let i = 0; i < n; i += 2) {
        const j = (i + 2) % n
        out.push({ owner, ax: ring[i], ay: ring[i + 1], bx: ring[j], by: ring[j + 1], r: 0 })
      }
    }
  }
}

export function segmentDistance(ax: number, ay: number, bx: number, by: number, px: number, py: number) {
  const dx = bx - ax
  const dy = by - ay
  const len = dx * dx + dy * dy
  let t = len > 0 ? ((px - ax) * dx + (py - ay) * dy) / len : 0
  t = t < 0 ? 0 : t > 1 ? 1 : t
  const x = ax + t * dx - px
  const y = ay + t * dy - py
  return Math.sqrt(x * x + y * y)
}

function cross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
}

export function segmentsDistance(a: Piece, b: Piece) {
  const d1 = cross(a.ax, a.ay, a.bx, a.by, b.ax, b.ay)
  const d2 = cross(a.ax, a.ay, a.bx, a.by, b.bx, b.by)
  const d3 = cross(b.ax, b.ay, b.bx, b.by, a.ax, a.ay)
  const d4 = cross(b.ax, b.ay, b.bx, b.by, a.bx, a.by)
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0
  return Math.min(
    segmentDistance(a.ax, a.ay, a.bx, a.by, b.ax, b.ay),
    segmentDistance(a.ax, a.ay, a.bx, a.by, b.bx, b.by),
    segmentDistance(b.ax, b.ay, b.bx, b.by, a.ax, a.ay),
    segmentDistance(b.ax, b.ay, b.bx, b.by, a.bx, a.by),
  )
}

// Even-odd point in polygon over every ring, so holes in a zone don't count as inside.
export function insideRings(rings: Float64Array[], x: number, y: number) {
  let inside = false
  for (const ring of rings) {
    const n = ring.length
    for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
      const yi = ring[i + 1]
      const yj = ring[j + 1]
      if (yi > y !== yj > y && x < ((ring[j] - ring[i]) * (y - yi)) / (yj - yi) + ring[i]) inside = !inside
    }
  }
  return inside
}

export function distanceToShape(shape: Shape, x: number, y: number) {
  if (shape.t === 'circle') {
    const d = Math.hypot(x - shape.x, y - shape.y)
    return shape.w > 0 ? Math.max(0, Math.abs(d - shape.r) - shape.w / 2) : Math.max(0, d - shape.r)
  }
  if (shape.t === 'line') {
    const p = shape.pts
    let best = p.length >= 2 ? Math.hypot(x - p[0], y - p[1]) : Infinity
    for (let i = 0; i + 3 < p.length; i += 2)
      best = Math.min(best, segmentDistance(p[i], p[i + 1], p[i + 2], p[i + 3], x, y))
    return Math.max(0, best - shape.w / 2)
  }
  if (insideRings(shape.rings, x, y)) return 0
  let best = Infinity
  for (const ring of shape.rings) {
    const n = ring.length
    for (let i = 0; i < n; i += 2) {
      const j = (i + 2) % n
      best = Math.min(best, segmentDistance(ring[i], ring[i + 1], ring[j], ring[j + 1], x, y))
    }
  }
  return best
}

// A point that is inside or on the shape, used to test whether one shape sits wholly inside another.
export function anchor(shape: Shape): [number, number] {
  if (shape.t === 'circle') return [shape.x + (shape.w > 0 ? shape.r : 0), shape.y]
  if (shape.t === 'line') return [shape.pts[0], shape.pts[1]]
  const ring = shape.rings[0]
  return [ring[0], ring[1]]
}

export function filled(shape: Shape) {
  return shape.t === 'poly' || (shape.t === 'circle' && shape.w === 0)
}

// A uniform grid over pieces, sized for the layer.
export class Grid {
  readonly cell: number
  readonly cells = new Map<number, number[]>()
  constructor(
    readonly pieces: Piece[],
    cell: number,
  ) {
    this.cell = cell
    pieces.forEach((p, i) => this.#insert(i, p))
  }

  #key(cx: number, cy: number) {
    return (cx + 32768) * 65536 + (cy + 32768)
  }

  #insert(index: number, p: Piece) {
    const c = this.cell
    const x0 = Math.floor((Math.min(p.ax, p.bx) - p.r) / c)
    const x1 = Math.floor((Math.max(p.ax, p.bx) + p.r) / c)
    const y0 = Math.floor((Math.min(p.ay, p.by) - p.r) / c)
    const y1 = Math.floor((Math.max(p.ay, p.by) + p.r) / c)
    if ((x1 - x0 + 1) * (y1 - y0 + 1) <= 64 || p.r > c * 4) {
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) this.#add(this.#key(x, y), index)
      return
    }
    // A long thin segment: only the cells along it, not its whole bounding box.
    const keys = new Set<number>()
    const length = Math.hypot(p.bx - p.ax, p.by - p.ay)
    const steps = Math.ceil(length / (c / 2))
    const spread = Math.ceil(p.r / c) + 1
    for (let s = 0; s <= steps; s++) {
      const t = s / steps
      const gx = Math.floor((p.ax + (p.bx - p.ax) * t) / c)
      const gy = Math.floor((p.ay + (p.by - p.ay) * t) / c)
      for (let dx = -spread; dx <= spread; dx++)
        for (let dy = -spread; dy <= spread; dy++) keys.add(this.#key(gx + dx, gy + dy))
    }
    for (const key of keys) this.#add(key, index)
  }

  #add(key: number, index: number) {
    const list = this.cells.get(key)
    if (list) list.push(index)
    else this.cells.set(key, [index])
  }

  near(x: number, y: number, radius: number, visit: (piece: Piece, index: number) => void) {
    const c = this.cell
    const seen = new Set<number>()
    for (let gx = Math.floor((x - radius) / c); gx <= Math.floor((x + radius) / c); gx++)
      for (let gy = Math.floor((y - radius) / c); gy <= Math.floor((y + radius) / c); gy++) {
        const list = this.cells.get(this.#key(gx, gy))
        if (list) for (const i of list) if (!seen.has(i)) (seen.add(i), visit(this.pieces[i], i))
      }
  }
}

export function cellSize(pieces: Piece[]) {
  if (pieces.length === 0) return 1
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pieces) {
    minX = Math.min(minX, p.ax, p.bx)
    maxX = Math.max(maxX, p.ax, p.bx)
    minY = Math.min(minY, p.ay, p.by)
    maxY = Math.max(maxY, p.ay, p.by)
  }
  const area = Math.max(1, (maxX - minX) * (maxY - minY))
  return Math.max(0.25, Math.min(10, Math.sqrt(area / Math.max(1, pieces.length / 4))))
}

// A coarse grid over bounding boxes, for finding the filled shapes that might contain a point.
export class BoxGrid {
  readonly cells = new Map<number, number[]>()
  readonly wide: number[] = []
  constructor(
    readonly boxes: { owner: number; minX: number; minY: number; maxX: number; maxY: number }[],
    readonly cell: number,
  ) {
    boxes.forEach((b, i) => {
      const x0 = Math.floor(b.minX / cell)
      const x1 = Math.floor(b.maxX / cell)
      const y0 = Math.floor(b.minY / cell)
      const y1 = Math.floor(b.maxY / cell)
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 1024) return void this.wide.push(i)
      for (let x = x0; x <= x1; x++)
        for (let y = y0; y <= y1; y++) {
          const key = (x + 32768) * 65536 + (y + 32768)
          const list = this.cells.get(key)
          if (list) list.push(i)
          else this.cells.set(key, [i])
        }
    })
  }

  at(x: number, y: number, visit: (owner: number) => void) {
    const key = (Math.floor(x / this.cell) + 32768) * 65536 + (Math.floor(y / this.cell) + 32768)
    for (const list of [this.cells.get(key), this.wide])
      if (list)
        for (const i of list) {
          const b = this.boxes[i]
          if (x >= b.minX && x <= b.maxX && y >= b.minY && y <= b.maxY) visit(b.owner)
        }
  }
}
