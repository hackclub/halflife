// SVG path data flattened into polylines: curves and arcs become short straight segments. Each polyline is flat x,y
// pairs; closed ones end where they started.

export interface Polyline {
  pts: number[]
  closed: boolean
}

const TOKEN = /[MmLlHhVvCcSsQqTtAaZz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g
const ARGS: Record<string, number> = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 }

function steps(length: number, tolerance: number) {
  return Math.max(2, Math.min(64, Math.ceil(Math.sqrt(length / Math.max(tolerance, 1e-6)))))
}

export function flattenPath(d: string, tolerance = 0.01): Polyline[] {
  const out: Polyline[] = []
  const tokens = d.match(TOKEN) ?? []
  let current = null as Polyline | null
  let x = 0
  let y = 0
  let startX = 0
  let startY = 0
  let lastControlX = 0
  let lastControlY = 0
  let lastCommand = ''
  let i = 0
  let command = ''
  const begin = () => {
    current = { pts: [x, y], closed: false }
    out.push(current)
  }
  const to = (nx: number, ny: number) => {
    if (!current) begin()
    current!.pts.push(nx, ny)
    x = nx
    y = ny
  }
  while (i < tokens.length) {
    const token = tokens[i]
    if (/[a-zA-Z]/.test(token)) {
      command = token
      i++
      if (command === 'Z' || command === 'z') {
        if (current) {
          if (x !== startX || y !== startY) current.pts.push(startX, startY)
          current.closed = true
        }
        x = startX
        y = startY
        current = null
        lastCommand = 'Z'
        continue
      }
    } else if (!command) {
      i++
      continue
    }
    const upper = command.toUpperCase()
    const count = ARGS[upper]
    if (count === undefined || i + count > tokens.length) break
    const a = tokens.slice(i, i + count).map(Number)
    if (a.some((v) => !Number.isFinite(v))) break
    i += count
    const rel = command !== upper
    const ox = rel ? x : 0
    const oy = rel ? y : 0
    switch (upper) {
      case 'M':
        x = a[0] + ox
        y = a[1] + oy
        startX = x
        startY = y
        begin()
        command = rel ? 'l' : 'L'
        break
      case 'L':
        to(a[0] + ox, a[1] + oy)
        break
      case 'H':
        to(a[0] + ox, y)
        break
      case 'V':
        to(x, a[0] + (rel ? y : 0))
        break
      case 'C':
      case 'S': {
        let c1x: number
        let c1y: number
        let k = 0
        if (upper === 'C') {
          c1x = a[0] + ox
          c1y = a[1] + oy
          k = 2
        } else if (lastCommand === 'C' || lastCommand === 'S') {
          c1x = 2 * x - lastControlX
          c1y = 2 * y - lastControlY
        } else {
          c1x = x
          c1y = y
        }
        const c2x = a[k] + ox
        const c2y = a[k + 1] + oy
        const ex = a[k + 2] + ox
        const ey = a[k + 3] + oy
        const x0 = x
        const y0 = y
        const n = steps(
          Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(ex - c2x, ey - c2y),
          tolerance,
        )
        for (let s = 1; s <= n; s++) {
          const t = s / n
          const u = 1 - t
          to(
            u * u * u * x0 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * ex,
            u * u * u * y0 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * ey,
          )
        }
        lastControlX = c2x
        lastControlY = c2y
        break
      }
      case 'Q':
      case 'T': {
        let cx: number
        let cy: number
        let k = 0
        if (upper === 'Q') {
          cx = a[0] + ox
          cy = a[1] + oy
          k = 2
        } else if (lastCommand === 'Q' || lastCommand === 'T') {
          cx = 2 * x - lastControlX
          cy = 2 * y - lastControlY
        } else {
          cx = x
          cy = y
        }
        const ex = a[k] + ox
        const ey = a[k + 1] + oy
        const x0 = x
        const y0 = y
        const n = steps(Math.hypot(cx - x0, cy - y0) + Math.hypot(ex - cx, ey - cy), tolerance)
        for (let s = 1; s <= n; s++) {
          const t = s / n
          const u = 1 - t
          to(u * u * x0 + 2 * u * t * cx + t * t * ex, u * u * y0 + 2 * u * t * cy + t * t * ey)
        }
        lastControlX = cx
        lastControlY = cy
        break
      }
      case 'A':
        arcTo(x, y, a[0], a[1], a[2], a[3] !== 0, a[4] !== 0, a[5] + ox, a[6] + oy, tolerance, to)
        break
    }
    lastCommand = upper
  }
  return out.filter((p) => p.pts.length >= 4)
}

// The endpoint form of an SVG elliptical arc, converted to its centre form and sampled.
function arcTo(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  rotation: number,
  large: boolean,
  sweep: boolean,
  x2: number,
  y2: number,
  tolerance: number,
  to: (x: number, y: number) => void,
) {
  rx = Math.abs(rx)
  ry = Math.abs(ry)
  if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return to(x2, y2)
  const phi = (rotation * Math.PI) / 180
  const cos = Math.cos(phi)
  const sin = Math.sin(phi)
  const dx = (x1 - x2) / 2
  const dy = (y1 - y2) / 2
  const px = cos * dx + sin * dy
  const py = -sin * dx + cos * dy
  const scale = (px * px) / (rx * rx) + (py * py) / (ry * ry)
  if (scale > 1) {
    rx *= Math.sqrt(scale)
    ry *= Math.sqrt(scale)
  }
  const num = rx * rx * ry * ry - rx * rx * py * py - ry * ry * px * px
  const den = rx * rx * py * py + ry * ry * px * px
  let k = Math.sqrt(Math.max(0, num / den))
  if (large === sweep) k = -k
  const cxp = (k * rx * py) / ry
  const cyp = (-k * ry * px) / rx
  const cx = cos * cxp - sin * cyp + (x1 + x2) / 2
  const cy = sin * cxp + cos * cyp + (y1 + y2) / 2
  const angle = (ux: number, uy: number, vx: number, vy: number) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)
  const start = angle(1, 0, (px - cxp) / rx, (py - cyp) / ry)
  let delta = angle((px - cxp) / rx, (py - cyp) / ry, (-px - cxp) / rx, (-py - cyp) / ry)
  if (!sweep && delta > 0) delta -= 2 * Math.PI
  else if (sweep && delta < 0) delta += 2 * Math.PI
  const n = Math.max(
    2,
    Math.min(
      128,
      Math.ceil(Math.abs(delta) / Math.max(0.05, 2 * Math.acos(Math.max(0, 1 - tolerance / Math.max(rx, ry))))),
    ),
  )
  for (let s = 1; s <= n; s++) {
    const t = start + (delta * s) / n
    const ex = rx * Math.cos(t)
    const ey = ry * Math.sin(t)
    if (s === n) to(x2, y2)
    else to(cos * ex - sin * ey + cx, sin * ex + cos * ey + cy)
  }
}
