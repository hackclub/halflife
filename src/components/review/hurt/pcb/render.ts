import type { Board, Bounds, Marker } from './model'
import type { CompiledBoard, CompiledHoles, CompiledLayer, SheetChunk } from './compile'
import {
  BOARD_BACKGROUND,
  drawOrder,
  HIGHLIGHT,
  HOLE_COLORS,
  layerColor,
  OUTLINE_WIDTH,
  SCHEMATIC_BACKGROUND,
  SCHEMATIC_SELECTED,
  SCHEMATIC_SURROUND,
  SCHEMATIC_TINT,
} from './palette'

// zoom is CSS pixels per millimetre; a point (x, y) lands at (panX + x * zoom, panY + y * zoom), mirrored across the
// canvas when the board is seen from below.
export interface View {
  zoom: number
  panX: number
  panY: number
  flipped: boolean
}

export function fitView(bounds: Bounds, width: number, height: number, flipped = false, margin = 0.06): View {
  const w = Math.max(bounds.maxX - bounds.minX, 1e-3)
  const h = Math.max(bounds.maxY - bounds.minY, 1e-3)
  const zoom = Math.min((width * (1 - margin * 2)) / w, (height * (1 - margin * 2)) / h)
  const cx = (bounds.minX + bounds.maxX) / 2
  const cy = (bounds.minY + bounds.maxY) / 2
  return { zoom, panX: width / 2 - cx * zoom, panY: height / 2 - cy * zoom, flipped }
}

export function toScreen(view: View, width: number, x: number, y: number) {
  const sx = view.panX + x * view.zoom
  return { x: view.flipped ? width - sx : sx, y: view.panY + y * view.zoom }
}

export function toWorld(view: View, width: number, sx: number, sy: number) {
  const x = view.flipped ? width - sx : sx
  return { x: (x - view.panX) / view.zoom, y: (sy - view.panY) / view.zoom }
}

function intersects(a: Bounds, b: Bounds) {
  return a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY
}

const MARKER_COLORS: Record<string, [string, string]> = {
  error: ['rgba(215, 91, 107, 0.9)', 'rgba(230, 9, 13, 0.9)'],
  warning: ['rgba(255, 208, 66, 0.9)', 'rgba(209, 146, 0, 0.9)'],
}

class Surface {
  readonly ctx: CanvasRenderingContext2D
  dpr = 1
  width = 0
  height = 0
  #kept = document.createElement('canvas')
  #keptView: View | null = null
  #overview = document.createElement('canvas')
  #overviewView: View | null = null
  painted: View | null = null

  constructor(readonly canvas: HTMLCanvasElement) {
    this.ctx = canvas.getContext('2d', { alpha: false })!
  }

  resize(width: number, height: number) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.width = width
    this.height = height
    const w = Math.max(1, Math.round(width * this.dpr))
    const h = Math.max(1, Math.round(height * this.dpr))
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w
      this.canvas.height = h
      this.painted = null
    }
  }

  protected place(ctx: CanvasRenderingContext2D, view: View) {
    const d = this.dpr
    const z = view.zoom * d
    if (view.flipped) ctx.setTransform(-z, 0, 0, z, (this.width - view.panX) * d, view.panY * d)
    else ctx.setTransform(z, 0, 0, z, view.panX * d, view.panY * d)
  }

  protected visibleWorld(view: View): Bounds {
    const a = toWorld(view, this.width, 0, 0)
    const b = toWorld(view, this.width, this.width, this.height)
    return { minX: Math.min(a.x, b.x), minY: Math.min(a.y, b.y), maxX: Math.max(a.x, b.x), maxY: Math.max(a.y, b.y) }
  }

  // The measuring line and its ends, drawn over the design in screen space.
  protected paintMeasure(points: { x: number; y: number }[], view: View, color: string) {
    if (!points.length) return
    const ctx = this.ctx
    const d = this.dpr
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    const screen = points.map((p) => toScreen(view, this.width, p.x, p.y))
    ctx.strokeStyle = color
    ctx.fillStyle = color
    ctx.lineWidth = 2
    if (screen.length === 2) {
      ctx.beginPath()
      ctx.moveTo(screen[0].x, screen[0].y)
      ctx.lineTo(screen[1].x, screen[1].y)
      ctx.stroke()
    }
    for (const p of screen) {
      ctx.beginPath()
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  // KiCad's check marker: a small arrow whose tip is on the problem, the same size at any zoom.
  protected paintMarkers(markers: Marker[], view: View, schematic: boolean) {
    if (!markers.length) return
    const ctx = this.ctx
    const d = this.dpr
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.lineWidth = 1
    ctx.strokeStyle = schematic ? 'rgba(0, 0, 0, 0.6)' : 'rgba(0, 0, 0, 0.8)'
    for (const m of markers) {
      const { x, y } = toScreen(view, this.width, m.x, m.y)
      if (x < -20 || y < -20 || x > this.width + 20 || y > this.height + 20) continue
      ctx.fillStyle = (MARKER_COLORS[m.severity] ?? MARKER_COLORS.warning)[schematic ? 1 : 0]
      ctx.beginPath()
      ctx.moveTo(x, y)
      ctx.lineTo(x + 4, y - 13)
      ctx.lineTo(x + 8, y - 9)
      ctx.lineTo(x + 13, y - 14)
      ctx.lineTo(x + 14, y - 13)
      ctx.lineTo(x + 9, y - 8)
      ctx.lineTo(x + 13, y - 4)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
    }
  }

  // While zooming or panning a heavy design, the last finished frame is moved and scaled instead of redrawn.
  keepFrame() {
    if (!this.painted) return
    const k = this.#kept
    if (k.width !== this.canvas.width || k.height !== this.canvas.height) {
      k.width = this.canvas.width
      k.height = this.canvas.height
    }
    k.getContext('2d')!.drawImage(this.canvas, 0, 0)
    this.#keptView = { ...this.painted }
  }

  // The whole design drawn once, for what a kept frame doesn't cover when zooming out or panning past its edge. Drawn
  // in one go so the canvas is back to its own frame before the browser shows it.
  keepOverview(view: View, draw: (view: View) => void) {
    const painted = this.painted
    if (!painted) return
    const same =
      painted.flipped === view.flipped &&
      [painted.zoom - view.zoom, painted.panX - view.panX, painted.panY - view.panY].every((d) => Math.abs(d) < 1e-6)
    if (!same) {
      this.keepFrame()
      draw(view)
    }
    const o = this.#overview
    if (o.width !== this.canvas.width || o.height !== this.canvas.height) {
      o.width = this.canvas.width
      o.height = this.canvas.height
    }
    o.getContext('2d')!.drawImage(this.canvas, 0, 0)
    this.#overviewView = { ...view }
    if (same) return
    this.ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.ctx.globalAlpha = 1
    this.ctx.globalCompositeOperation = 'copy'
    this.ctx.drawImage(this.#kept, 0, 0)
    this.ctx.globalCompositeOperation = 'source-over'
    this.painted = this.#keptView && { ...this.#keptView }
  }

  #blit(image: HTMLCanvasElement, from: View, view: View) {
    const s = view.zoom / from.zoom
    const d = this.dpr
    const tx = view.flipped ? this.width - view.panX - (this.width - from.panX) * s : view.panX - from.panX * s
    this.ctx.setTransform(s, 0, 0, s, tx * d, (view.panY - from.panY * s) * d)
    this.ctx.drawImage(image, 0, 0)
  }

  keptScale(view: View) {
    const kept = this.#keptView
    return kept && kept.flipped === view.flipped ? view.zoom / kept.zoom : null
  }

  drawKept(view: View, background: string) {
    const kept = this.#keptView
    if (!kept || kept.flipped !== view.flipped) return false
    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = background
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    const overview = this.#overviewView
    if (overview && overview.flipped === view.flipped) this.#blit(this.#overview, overview, view)
    this.#blit(this.#kept, kept, view)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    this.painted = null
    return true
  }
}

// A part's reference drawn over the board, centred on the part.
export interface PartLabel {
  text: string
  x: number
  y: number
  // Text height in millimetres before it is held to a readable size on screen.
  size: number
}

export interface BoardPaint {
  view: View
  visible: boolean[]
  holes: boolean
  labels?: PartLabel[]
  // When something is selected: everything else is dimmed and these are drawn at full strength.
  selection: { layers: (CompiledLayer | null)[]; holes: CompiledHoles | null; outline: CompiledLayer | null } | null
  markers: Marker[]
  measure?: { x: number; y: number }[]
}

export class BoardCanvas extends Surface {
  #scratch = document.createElement('canvas')

  constructor(
    canvas: HTMLCanvasElement,
    readonly board: Board,
    public compiled: CompiledBoard,
  ) {
    super(canvas)
  }

  #drawLayer(
    ctx: CanvasRenderingContext2D,
    layer: CompiledLayer,
    color: string,
    world: Bounds,
    hairline: number,
    minWidth = 0,
  ) {
    ctx.fillStyle = color
    ctx.strokeStyle = color
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const chunk of layer.chunks) {
      if (!intersects(chunk.bounds, world)) continue
      ctx.globalCompositeOperation = chunk.clear ? 'destination-out' : 'source-over'
      if (chunk.fill) ctx.fill(chunk.fill)
      for (const { w, path } of chunk.strokes) {
        ctx.lineWidth = Math.max(w, minWidth)
        ctx.stroke(path)
      }
      if (chunk.hairlines) {
        ctx.lineWidth = Math.max(hairline, minWidth)
        ctx.stroke(chunk.hairlines)
      }
    }
    ctx.globalCompositeOperation = 'source-over'
  }

  #paintLayer(layer: CompiledLayer, color: string, alpha: number, view: View, world: Bounds, minWidth = 0) {
    const ctx = this.ctx
    const hairline = 1 / (view.zoom * this.dpr)
    if (alpha >= 1 && !layer.hasClear) {
      this.place(ctx, view)
      ctx.globalAlpha = 1
      this.#drawLayer(ctx, layer, color, world, hairline, minWidth)
      return
    }
    const s = this.#scratch
    if (s.width !== this.canvas.width || s.height !== this.canvas.height) {
      s.width = this.canvas.width
      s.height = this.canvas.height
    }
    const sc = s.getContext('2d')!
    sc.setTransform(1, 0, 0, 1, 0, 0)
    sc.clearRect(0, 0, s.width, s.height)
    this.place(sc, view)
    this.#drawLayer(sc, layer, color, world, hairline, minWidth)
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = alpha
    ctx.drawImage(s, 0, 0)
    ctx.globalAlpha = 1
  }

  // Holes are drawn as plain dark openings; a via's or pad's ring is its copper.
  #paintHoles(holes: CompiledHoles, view: View) {
    if (holes.count === 0) return
    const ctx = this.ctx
    this.place(ctx, view)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.lineCap = 'round'
    ctx.fillStyle = HOLE_COLORS.hole
    ctx.strokeStyle = HOLE_COLORS.hole
    ctx.fill(holes.holes)
    for (const { w, path } of [...holes.slots, ...holes.slotWalls]) {
      ctx.lineWidth = w
      ctx.stroke(path)
    }
  }

  // References in white with a dark edge, as large as the part allows but never past a readable size on screen.
  #paintLabels(labels: PartLabel[], view: View, world: Bounds) {
    const ctx = this.ctx
    const d = this.dpr
    ctx.setTransform(d, 0, 0, d, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineJoin = 'round'
    ctx.strokeStyle = 'rgba(17, 18, 19, 0.85)'
    ctx.fillStyle = '#ffffff'
    for (const label of labels) {
      if (label.x < world.minX || label.x > world.maxX || label.y < world.minY || label.y > world.maxY) continue
      const px = Math.min(label.size * view.zoom, 18)
      if (px < 6) continue
      const { x, y } = toScreen(view, this.width, label.x, label.y)
      ctx.font = `700 ${px.toFixed(1)}px "JetBrains Mono", ui-monospace, monospace`
      ctx.lineWidth = Math.max(2, px * 0.22)
      ctx.strokeText(label.text, x, y)
      ctx.fillText(label.text, x, y)
    }
  }

  render({ view, visible, holes, labels, selection, markers, measure }: BoardPaint) {
    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = BOARD_BACKGROUND
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    const world = this.visibleWorld(view)
    const order = drawOrder(this.board.layers, view.flipped)
    const dim = selection ? 0.35 : 1
    const outline = (index: number) => (this.board.layers[index].kind === 'edge' ? OUTLINE_WIDTH : 0)
    for (const index of order) {
      if (!visible[index]) continue
      const layer = this.compiled.layers[index]
      if (!layer || layer.count === 0) continue
      const { color, alpha } = layerColor(this.board.layers[index])
      this.#paintLayer(layer, color, alpha * dim, view, world, outline(index))
    }
    if (holes) this.#paintHoles(this.compiled.holes, view)
    if (selection) {
      for (const index of order) {
        const layer = selection.layers[index]
        if (!layer || !visible[index]) continue
        this.#paintLayer(layer, HIGHLIGHT, 1, view, world, outline(index))
      }
      if (selection.holes && holes) this.#paintHoles(selection.holes, view)
      if (selection.outline) {
        const ctx = this.ctx
        this.place(ctx, view)
        ctx.globalAlpha = 0.9
        this.#drawLayer(ctx, selection.outline, '#ffffff', world, 1 / (view.zoom * this.dpr))
        ctx.globalAlpha = 1
      }
    }
    if (labels?.length) this.#paintLabels(labels, view, world)
    this.paintMarkers(markers, view, false)
    this.paintMeasure(measure ?? [], view, '#ffcc00')
    this.painted = { ...view }
  }
}

export interface SheetPaint {
  view: View
  highlight: SheetChunk[] | null
  boxes: Bounds[]
  markers: Marker[]
  measure?: { x: number; y: number }[]
}

export class SheetCanvas extends Surface {
  constructor(
    canvas: HTMLCanvasElement,
    readonly chunks: SheetChunk[],
    // The sheet of paper, drawn on a grey surround, when the format gives its size.
    readonly paper: Bounds | null = null,
    // Boxes of sheets placed on this one, tinted like pcbview.io.
    readonly tints: Bounds[] = [],
  ) {
    super(canvas)
  }

  #draw(chunks: SheetChunk[], view: View, world: Bounds, override?: string) {
    const ctx = this.ctx
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const hairline = 1 / (view.zoom * this.dpr)
    for (const chunk of chunks) {
      if (!intersects(chunk.bounds, world)) continue
      for (const { color, path } of chunk.fills) {
        ctx.fillStyle = override ?? color
        ctx.fill(path)
      }
      for (const { color, w, path } of chunk.strokes) {
        ctx.strokeStyle = override ?? color
        ctx.lineWidth = w
        ctx.stroke(path)
      }
      for (const { color, path } of chunk.hairlines) {
        ctx.strokeStyle = override ?? color
        ctx.lineWidth = hairline
        ctx.stroke(path)
      }
    }
  }

  render({ view, highlight, boxes, markers, measure }: SheetPaint) {
    const ctx = this.ctx
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.globalAlpha = 1
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = this.paper ? SCHEMATIC_SURROUND : SCHEMATIC_BACKGROUND
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height)
    const world = this.visibleWorld(view)
    this.place(ctx, view)
    if (this.paper) {
      const p = this.paper
      ctx.save()
      ctx.shadowColor = 'rgba(0, 0, 0, 0.5)'
      ctx.shadowBlur = 6 * this.dpr
      ctx.shadowOffsetY = 1 * this.dpr
      ctx.fillStyle = SCHEMATIC_BACKGROUND
      ctx.fillRect(p.minX, p.minY, p.maxX - p.minX, p.maxY - p.minY)
      ctx.restore()
    }
    ctx.fillStyle = SCHEMATIC_TINT
    for (const b of this.tints) ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY)
    ctx.fillStyle = 'rgba(255, 90, 20, 0.1)'
    for (const b of boxes) ctx.fillRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY)
    // A selection greys out the rest of the sheet, as pcbview.io does.
    ctx.globalAlpha = highlight ? 0.5 : 1
    this.#draw(this.chunks, view, world)
    ctx.globalAlpha = 1
    ctx.strokeStyle = SCHEMATIC_SELECTED
    ctx.lineWidth = 1.5 / (view.zoom * this.dpr)
    for (const b of boxes) ctx.strokeRect(b.minX, b.minY, b.maxX - b.minX, b.maxY - b.minY)
    if (highlight) this.#draw(highlight, view, world, SCHEMATIC_SELECTED)
    this.paintMarkers(markers, view, true)
    this.paintMeasure(measure ?? [], view, SCHEMATIC_SELECTED)
    this.painted = { ...view }
  }
}

export { BOARD_BACKGROUND, SCHEMATIC_BACKGROUND }
