import { cellSize, distanceToShape, Grid, pieces, type Piece } from './geom'
import { holeDistance } from './connect'
import { drawOrder } from './palette'
import { shapeBounds, type Board, type Bounds, type Sheet } from './model'

export type Picked = { item: number } | { hole: number } | null

const KIND_RANK: Record<string, number> = { pad: 0, via: 1, track: 2, graphic: 3, text: 3, zone: 4, hole: 5 }

export class BoardPicker {
  #grids = new Map<number, Grid>()
  // Filled polygons by layer with their bounds: the grid holds their edges, so a point well inside a large zone has
  // no piece near it.
  #areas = new Map<number, { item: number; box: Bounds }[]>()
  constructor(readonly board: Board) {}

  #areasOf(layer: number) {
    let areas = this.#areas.get(layer)
    if (!areas) {
      areas = []
      this.board.items.forEach((item, i) => {
        if (item.layer === layer && !item.clear && item.shape.t === 'poly')
          areas!.push({ item: i, box: shapeBounds(item.shape) })
      })
      this.#areas.set(layer, areas)
    }
    return areas
  }

  #grid(layer: number) {
    let grid = this.#grids.get(layer)
    if (!grid) {
      const all: Piece[] = []
      this.board.items.forEach((item, i) => {
        if (item.layer === layer && !item.clear) pieces(item.shape, i, all)
      })
      grid = new Grid(all, cellSize(all))
      this.#grids.set(layer, grid)
    }
    return grid
  }

  // Copper first, nearest the viewer first, pads before tracks before zones; then holes; then everything else.
  pick(x: number, y: number, tolerance: number, visible: boolean[], flipped: boolean, holes: boolean): Picked {
    const { board } = this
    const order = drawOrder(board.layers, flipped).reverse()
    const hits: { item: number; rank: number; depth: number }[] = []
    order.forEach((layer, depth) => {
      if (!visible[layer]) return
      const seen = new Set<number>()
      const test = (i: number) => {
        if (seen.has(i)) return
        seen.add(i)
        if (distanceToShape(board.items[i].shape, x, y) > tolerance) return
        const item = board.items[i]
        const copper = board.layers[item.layer].kind === 'copper'
        hits.push({ item: i, rank: (copper ? 0 : 10) + (KIND_RANK[item.kind] ?? 3), depth })
      }
      this.#grid(layer).near(x, y, tolerance, (piece) => test(piece.owner))
      for (const { item, box } of this.#areasOf(layer))
        if (x >= box.minX && x <= box.maxX && y >= box.minY && y <= box.maxY) test(item)
    })
    hits.sort((a, b) => a.rank - b.rank || a.depth - b.depth)
    const best = hits[0]
    if (holes) {
      let hole = -1
      let near = Infinity
      board.holes.forEach((h, i) => {
        const d = holeDistance(h, x, y) - (h.via ? (h.reach ?? h.r) - h.r : 0)
        if (d <= tolerance && d < near) {
          near = d
          hole = i
        }
      })
      if (hole >= 0 && (!best || (board.holes[hole].via && best.rank >= KIND_RANK.track) || best.rank >= 10))
        return { hole }
    }
    return best ? { item: best.item } : null
  }
}

export function pickSheet(sheet: Sheet, x: number, y: number, tolerance: number) {
  const link = sheet.links.find((l) => x >= l.bbox.minX && x <= l.bbox.maxX && y >= l.bbox.minY && y <= l.bbox.maxY)
  let symbol = -1
  let area = Infinity
  sheet.symbols.forEach((s, i) => {
    const b = s.bbox
    if (x < b.minX - tolerance || x > b.maxX + tolerance || y < b.minY - tolerance || y > b.maxY + tolerance) return
    const a = (b.maxX - b.minX) * (b.maxY - b.minY)
    if (a < area) {
      area = a
      symbol = i
    }
  })
  return { symbol: symbol >= 0 ? symbol : null, link: link ?? null }
}

// Where a measuring click lands: the nearest hole centre, pad centre or track end within reach, or the click itself.
export function snapPoint(board: Board, visible: boolean[], x: number, y: number, reach: number) {
  let best = { x, y }
  let near = reach
  const consider = (px: number, py: number) => {
    const d = Math.hypot(px - x, py - y)
    if (d < near) {
      near = d
      best = { x: px, y: py }
    }
  }
  for (const h of board.holes) consider(h.x, h.y)
  board.items.forEach((item) => {
    if (!visible[item.layer]) return
    const s = item.shape
    if (s.t === 'circle') consider(s.x, s.y)
    else if (s.t === 'line') {
      consider(s.pts[0], s.pts[1])
      consider(s.pts[s.pts.length - 2], s.pts[s.pts.length - 1])
    } else if (item.kind === 'pad') {
      const b = shapeBounds(s)
      consider((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2)
    }
  })
  return best
}

const NET_ROLES = new Set(['wire', 'bus', 'junction', 'label', 'pin'])

// The net of the wire, junction, label or pin nearest a click, or of the pin end the click is on.
export function pickSheetNet(sheet: Sheet, x: number, y: number, tolerance: number): number | null {
  let best: number | null = null
  let near = tolerance
  for (const s of sheet.shapes) {
    if (s.net === undefined || !s.role || !NET_ROLES.has(s.role)) continue
    const d = distanceToShape(s.shape, x, y)
    if (d < near || (d === near && s.role === 'wire')) {
      near = d
      best = s.net
    }
  }
  for (const pin of sheet.pins) {
    if (pin.net === undefined) continue
    const d = Math.hypot(pin.x - x, pin.y - y)
    if (d < near) {
      near = d
      best = pin.net
    }
  }
  return best
}
