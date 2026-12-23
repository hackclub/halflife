import type { EasyEdaDocumentKind } from './inspect'

// The drawing model the Altium viewer still draws through EasyEdaCanvas.

type TextAnchor = 'start' | 'middle' | 'end'
export type TextBaseline = 'top' | 'middle' | 'baseline' | 'bottom'

interface Point {
  x: number
  y: number
}

interface BasePrimitive {
  stroke: string
  strokeWidth: number
  fill: string | null
  opacity: number
  layer?: string
}

export type EasyEdaVisualPrimitive =
  | (BasePrimitive & {
      kind: 'polyline'
      points: Point[]
      closed: boolean
    })
  | (BasePrimitive & {
      kind: 'path'
      path: string
      points?: Point[]
    })
  | (BasePrimitive & {
      kind: 'circle'
      cx: number
      cy: number
      r: number
    })
  | (BasePrimitive & {
      kind: 'rect'
      x: number
      y: number
      width: number
      height: number
      rx: number
      ry: number
      rotation: number
    })
  | {
      kind: 'text'
      x: number
      y: number
      text: string
      size: number
      rotation: number
      fill: string
      opacity: number
      anchor: TextAnchor
      baseline?: TextBaseline
      layer?: string
    }

export interface EasyEdaVisualBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
  width: number
  height: number
}

export interface EasyEdaLayer {
  id: string
  name: string
  color: string
}

export interface EasyEdaVisualDocument {
  title: string
  documentKind: EasyEdaDocumentKind
  primitives: EasyEdaVisualPrimitive[]
  bounds: EasyEdaVisualBounds
  shapeCount: number
  unknownShapePrefixes: string[]
  layers?: EasyEdaLayer[]
}

export const MAX_TEXT_LINE = 120

export function textLines(text: string): string[] {
  return text.split('\n').map((line) => (line.length > MAX_TEXT_LINE ? `${line.slice(0, MAX_TEXT_LINE - 3)}...` : line))
}

export function pathPoints(path: string): Point[] {
  const points: Point[] = []
  const tokens = path.match(/[MLHVCSQTAZmlhvcsqtaz]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) ?? []
  let cmd = ''
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0
  for (let i = 0; i < tokens.length; ) {
    if (/^[a-z]$/i.test(tokens[i])) {
      cmd = tokens[i++]
      if (cmd === 'Z' || cmd === 'z') {
        x = startX
        y = startY
      }
      continue
    }
    const nums: number[] = []
    while (i < tokens.length && !/^[a-z]$/i.test(tokens[i])) nums.push(parseFloat(tokens[i++]))
    const relative = cmd === cmd.toLowerCase()
    const size = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7 }[cmd.toUpperCase()] ?? 0
    for (let j = 0; size && j + size <= nums.length; j += size) {
      const ox = relative ? x : 0
      const oy = relative ? y : 0
      const upper = cmd.toUpperCase()
      const nx = upper === 'V' ? x : ox + nums[j + size - (upper === 'H' ? 1 : 2)]
      const ny = upper === 'H' ? y : oy + nums[j + size - 1]
      if (upper === 'A') arcExtremes(x, y, Math.abs(nums[j]), nums[j + 3] !== 0, nums[j + 4] !== 0, nx, ny, points)
      points.push({ x: nx, y: ny })
      x = nx
      y = ny
      if (upper === 'M' && j === 0) {
        startX = x
        startY = y
      }
    }
  }
  return points
}

function arcExtremes(
  x1: number,
  y1: number,
  r: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
  out: Point[],
) {
  const dx = (x2 - x1) / 2
  const dy = (y2 - y1) / 2
  const half = Math.hypot(dx, dy)
  if (!half || !r) return
  const radius = Math.max(r, half)
  const offset = (Math.sqrt(Math.max(0, radius * radius - half * half)) / half) * (large === sweep ? -1 : 1)
  const cx = x1 + dx - offset * dy
  const cy = y1 + dy + offset * dx
  const tau = Math.PI * 2
  const a1 = Math.atan2(y1 - cy, x1 - cx)
  const turn = (a: number) => (((sweep ? a - a1 : a1 - a) % tau) + tau) % tau
  const span = turn(Math.atan2(y2 - cy, x2 - cx))
  for (let k = 0; k < 4; k++)
    if (turn((k * Math.PI) / 2) < span)
      out.push({ x: cx + radius * Math.cos((k * Math.PI) / 2), y: cy + radius * Math.sin((k * Math.PI) / 2) })
}
