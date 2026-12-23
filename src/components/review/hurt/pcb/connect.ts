import type { Board } from './model'
import {
  anchor,
  BoxGrid,
  cellSize,
  Grid,
  insideRings,
  pieces,
  segmentDistance,
  segmentsDistance,
  type Piece,
} from './geom'
import { shapeBounds } from './model'

// Which copper touches which, worked out from the shapes alone so it is the same for every format, Gerbers included:
// copper on a layer is joined where it overlaps, and plated holes join the copper they pass through on every layer.

export interface Connectivity {
  // Per item: the copper island on its own layer, or -1 for items that aren't copper.
  island: Int32Array
  // Per item and per hole: the group joined across layers through plated holes.
  group: Int32Array
  holeGroup: Int32Array
}

const TOUCH = 1e-4

class UnionFind {
  parent: Int32Array
  constructor(n: number) {
    this.parent = new Int32Array(n)
    for (let i = 0; i < n; i++) this.parent[i] = i
  }
  find(i: number) {
    const p = this.parent
    while (p[i] !== i) {
      p[i] = p[p[i]]
      i = p[i]
    }
    return i
  }
  union(a: number, b: number) {
    const ra = this.find(a)
    const rb = this.find(b)
    if (ra !== rb) this.parent[Math.max(ra, rb)] = Math.min(ra, rb)
  }
}

function labels(uf: UnionFind, count: number, keep: (i: number) => boolean) {
  const out = new Int32Array(count).fill(-1)
  const ids = new Map<number, number>()
  for (let i = 0; i < count; i++) {
    if (!keep(i)) continue
    const root = uf.find(i)
    let id = ids.get(root)
    if (id === undefined) ids.set(root, (id = ids.size))
    out[i] = id
  }
  return out
}

export function connect(board: Board): Connectivity {
  const { items, holes, layers } = board
  const n = items.length
  // A zone drawn only as its hairline outline, as KiCad draws an unfilled zone, has no copper of its own.
  const copper = (i: number) => {
    const item = items[i]
    const outline = item.kind === 'zone' && item.shape.t === 'line' && item.shape.w === 0
    return layers[item.layer]?.kind === 'copper' && !item.clear && !outline
  }
  const uf = new UnionFind(n + holes.length)
  const byLayer = new Map<number, number[]>()
  for (let i = 0; i < n; i++) {
    if (!copper(i)) continue
    const list = byLayer.get(items[i].layer)
    if (list) list.push(i)
    else byLayer.set(items[i].layer, [i])
  }

  const grids = new Map<number, Grid>()
  const polygons = new Map<number, BoxGrid>()
  for (const [layer, list] of byLayer) {
    const all: Piece[] = []
    for (const i of list) pieces(items[i].shape, i, all)
    const grid = new Grid(all, cellSize(all))
    grids.set(layer, grid)

    for (const cellList of grid.cells.values()) {
      for (let a = 0; a < cellList.length; a++) {
        const pa = all[cellList[a]]
        for (let b = a + 1; b < cellList.length; b++) {
          const pb = all[cellList[b]]
          if (pa.owner === pb.owner || uf.find(pa.owner) === uf.find(pb.owner)) continue
          if (segmentsDistance(pa, pb) <= pa.r + pb.r + TOUCH) uf.union(pa.owner, pb.owner)
        }
      }
    }

    // A shape wholly inside a filled one never crosses its edges, so test one of its points for containment.
    const polys = list
      .filter((i) => items[i].shape.t === 'poly')
      .map((i) => ({ owner: i, ...shapeBounds(items[i].shape) }))
    const boxes = new BoxGrid(polys, grid.cell * 8)
    polygons.set(layer, boxes)
    for (const i of list) {
      const [x, y] = anchor(items[i].shape)
      boxes.at(x, y, (owner) => {
        if (owner === i || uf.find(owner) === uf.find(i)) return
        const shape = items[owner].shape
        if (shape.t === 'poly' && insideRings(shape.rings, x, y)) uf.union(owner, i)
      })
    }
  }

  const island = labels(uf, n, copper)

  holes.forEach((hole, h) => {
    if (!hole.plated) return
    const node = n + h
    const reach = Math.max(hole.r, hole.reach ?? 0)
    const x2 = hole.x2 ?? hole.x
    const y2 = hole.y2 ?? hole.y
    const cx = (hole.x + x2) / 2
    const cy = (hole.y + y2) / 2
    const span = Math.hypot(x2 - hole.x, y2 - hole.y) / 2 + reach
    const segment = { owner: -1, ax: hole.x, ay: hole.y, bx: x2, by: y2, r: 0 }
    for (const [layer, grid] of grids) {
      grid.near(cx, cy, span, (piece) => {
        if (segmentsDistance(piece, segment) <= piece.r + reach + TOUCH) uf.union(node, piece.owner)
      })
      polygons.get(layer)?.at(hole.x, hole.y, (owner) => {
        const shape = items[owner].shape
        if (shape.t === 'poly' && insideRings(shape.rings, hole.x, hole.y)) uf.union(node, owner)
      })
    }
  })

  const all = labels(uf, n + holes.length, (i) => (i < n ? copper(i) : holes[i - n].plated))
  return { island, group: all.subarray(0, n), holeGroup: all.subarray(n) }
}

export function holeDistance(hole: Board['holes'][number], x: number, y: number) {
  return segmentDistance(hole.x, hole.y, hole.x2 ?? hole.x, hole.y2 ?? hole.y, x, y) - hole.r
}
