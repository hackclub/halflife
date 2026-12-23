// Path and arc helpers shared by the EasyEDA Standard and Pro readers. Points are flat x,y arrays in the file's own
// units; the readers scale them to millimetres afterwards.

export interface Subpath {
  pts: number[]
  closed: boolean
}

const ARC_STEP = Math.PI / 24
const CURVE_STEPS = 12
const TOKEN = /[MLHVCSQTAZmlhvcsqtaz]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g

export function numbers(text: string): number[] {
  const out: number[] = []
  for (const m of text.matchAll(/[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/g)) {
    const n = Number(m[0])
    if (Number.isFinite(n)) out.push(n)
  }
  return out
}

// Points along a circular arc from (x1, y1) to (x2, y2) about (cx, cy), the start point left out.
export function arcAround(
  cx: number,
  cy: number,
  x1: number,
  y1: number,
  sweep: number,
  out: number[],
  end?: [number, number],
) {
  const r = Math.hypot(x1 - cx, y1 - cy)
  const start = Math.atan2(y1 - cy, x1 - cx)
  const steps = Math.min(128, Math.max(2, Math.ceil(Math.abs(sweep) / ARC_STEP)))
  for (let k = 1; k <= steps; k++) {
    if (k === steps && end) {
      out.push(end[0], end[1])
      break
    }
    const a = start + (sweep * k) / steps
    out.push(cx + r * Math.cos(a), cy + r * Math.sin(a))
  }
}

// An SVG elliptical arc, flattened (rotation is ignored for elliptical radii, which EasyEDA does not write).
function svgArc(
  x1: number,
  y1: number,
  rx: number,
  ry: number,
  large: boolean,
  sweepFlag: boolean,
  x2: number,
  y2: number,
  out: number[],
) {
  const r = Math.max(Math.abs(rx), Math.abs(ry))
  const dx = (x2 - x1) / 2
  const dy = (y2 - y1) / 2
  const half = Math.hypot(dx, dy)
  if (!half || !r) {
    out.push(x2, y2)
    return
  }
  const radius = Math.max(r, half)
  const offset = (Math.sqrt(Math.max(0, radius * radius - half * half)) / half) * (large === sweepFlag ? -1 : 1)
  const cx = x1 + dx - offset * dy
  const cy = y1 + dy + offset * dx
  const tau = Math.PI * 2
  const a1 = Math.atan2(y1 - cy, x1 - cx)
  const a2 = Math.atan2(y2 - cy, x2 - cx)
  let sweep = a2 - a1
  if (sweepFlag && sweep < 0) sweep += tau
  if (!sweepFlag && sweep > 0) sweep -= tau
  arcAround(cx, cy, x1, y1, sweep, out, [x2, y2])
}

function bezier(points: number[], out: number[]) {
  // points: x0 y0 then 1 or 2 control points and the end point.
  const n = points.length / 2 - 1
  for (let k = 1; k <= CURVE_STEPS; k++) {
    const t = k / CURVE_STEPS
    const u = 1 - t
    let x: number
    let y: number
    if (n === 2) {
      x = u * u * points[0] + 2 * u * t * points[2] + t * t * points[4]
      y = u * u * points[1] + 2 * u * t * points[3] + t * t * points[5]
    } else {
      x = u * u * u * points[0] + 3 * u * u * t * points[2] + 3 * u * t * t * points[4] + t * t * t * points[6]
      y = u * u * u * points[1] + 3 * u * u * t * points[3] + 3 * u * t * t * points[5] + t * t * t * points[7]
    }
    out.push(x, y)
  }
}

// An SVG path flattened to polylines. EasyEDA writes M, L, A, C and Z, with h and v in schematic pins.
export function svgPath(d: string): Subpath[] {
  const tokens = d.match(TOKEN) ?? []
  const paths: Subpath[] = []
  let current: Subpath | null = null
  let cmd = ''
  let x = 0
  let y = 0
  let sx = 0
  let sy = 0
  let cx = 0
  let cy = 0
  let i = 0
  const num = () => Number(tokens[i++])
  const isCmd = (t: string | undefined) => t !== undefined && /^[a-z]$/i.test(t)
  const start = () => {
    current = { pts: [x, y], closed: false }
    paths.push(current)
  }
  const to = (nx: number, ny: number) => {
    if (!current) start()
    current!.pts.push(nx, ny)
    x = nx
    y = ny
  }
  while (i < tokens.length) {
    if (isCmd(tokens[i])) cmd = tokens[i++]
    else if (!cmd) {
      i++
      continue
    }
    const rel = cmd === cmd.toLowerCase()
    const ox = rel ? x : 0
    const oy = rel ? y : 0
    const upper = cmd.toUpperCase()
    if (upper === 'Z') {
      if (current) {
        ;(current as Subpath).closed = true
        x = sx
        y = sy
      }
      current = null
      cmd = ''
      continue
    }
    const need = { M: 2, L: 2, T: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, A: 7 }[upper] ?? 0
    if (!need) {
      i++
      continue
    }
    let available = 0
    while (available < need && !isCmd(tokens[i + available]) && i + available < tokens.length) available++
    if (available < need) {
      i += available
      continue
    }
    if (upper === 'M') {
      x = ox + num()
      y = oy + num()
      sx = x
      sy = y
      start()
      cmd = rel ? 'l' : 'L'
    } else if (upper === 'L' || upper === 'T') to(ox + num(), oy + num())
    else if (upper === 'H') to(ox + num(), y)
    else if (upper === 'V') to(x, oy + num())
    else if (upper === 'C' || upper === 'S' || upper === 'Q') {
      const pts = [x, y]
      if (upper === 'S') pts.push(2 * x - cx, 2 * y - cy)
      const count = upper === 'Q' ? 2 : upper === 'S' ? 2 : 3
      for (let k = 0; k < count; k++) pts.push(ox + num(), oy + num())
      cx = pts[pts.length - 4]
      cy = pts[pts.length - 3]
      if (!current) start()
      bezier(pts, current!.pts)
      x = pts[pts.length - 2]
      y = pts[pts.length - 1]
      continue
    } else if (upper === 'A') {
      const rx = num()
      const ry = num()
      num()
      const large = num() !== 0
      const sweep = num() !== 0
      const nx = ox + num()
      const ny = oy + num()
      if (!current) start()
      svgArc(x, y, rx, ry, large, sweep, nx, ny, current!.pts)
      x = nx
      y = ny
    }
    cx = x
    cy = y
  }
  return paths.filter((p) => p.pts.length >= 4)
}

// Rings as even-odd regions: each ring that sits inside an even number of others is an outline, and the rings
// directly inside it are its holes, so a logo or pour with islands and holes comes out as separate polygons.
export function evenOdd(rings: number[][]): number[][][] {
  const boxes = rings.map((ring) => {
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (let i = 0; i < ring.length; i += 2) {
      minX = Math.min(minX, ring[i])
      maxX = Math.max(maxX, ring[i])
      minY = Math.min(minY, ring[i + 1])
      maxY = Math.max(maxY, ring[i + 1])
    }
    return { minX, minY, maxX, maxY }
  })
  if (rings.length > 2000) return rings.map((r) => [r])
  const parents: number[][] = rings.map(() => [])
  for (let i = 0; i < rings.length; i++) {
    const px = rings[i][0]
    const py = rings[i][1]
    for (let j = 0; j < rings.length; j++) {
      if (i === j) continue
      const b = boxes[j]
      const a = boxes[i]
      if (a.minX < b.minX || a.maxX > b.maxX || a.minY < b.minY || a.maxY > b.maxY) continue
      if (inside(rings[j], px, py)) parents[i].push(j)
    }
  }
  const depth = parents.map((p) => p.length)
  const out: number[][][] = []
  const index = new Map<number, number>()
  rings.forEach((ring, i) => {
    if (depth[i] % 2 === 0) {
      index.set(i, out.length)
      out.push([ring])
    }
  })
  rings.forEach((ring, i) => {
    if (depth[i] % 2 === 0) return
    const parent = parents[i].find((j) => depth[j] === depth[i] - 1)
    const at = parent === undefined ? undefined : index.get(parent)
    if (at !== undefined) out[at].push(ring)
  })
  return out
}

function inside(ring: number[], x: number, y: number) {
  let hit = false
  const n = ring.length
  for (let i = 0, j = n - 2; i < n; j = i, i += 2) {
    const yi = ring[i + 1]
    const yj = ring[j + 1]
    if (yi > y !== yj > y && x < ((ring[j] - ring[i]) * (y - yi)) / (yj - yi) + ring[i]) hit = !hit
  }
  return hit
}

// A rectangle of w by h centred on (x, y), turned by angle degrees, as a closed ring.
export function rectRing(x: number, y: number, w: number, h: number, angle: number, radius = 0): number[] {
  const out: number[] = []
  const r = Math.min(Math.max(radius, 0), w / 2, h / 2)
  const hw = w / 2
  const hh = h / 2
  if (r <= 0) out.push(-hw, -hh, hw, -hh, hw, hh, -hw, hh)
  else {
    const corners: [number, number, number][] = [
      [hw - r, -hh + r, -Math.PI / 2],
      [hw - r, hh - r, 0],
      [-hw + r, hh - r, Math.PI / 2],
      [-hw + r, -hh + r, Math.PI],
    ]
    for (const [cx, cy, a0] of corners)
      for (let k = 0; k <= 4; k++) {
        const a = a0 + (k * Math.PI) / 8
        out.push(cx + r * Math.cos(a), cy + r * Math.sin(a))
      }
  }
  return turn(out, x, y, angle)
}

// A stadium (a slot or an oval pad) of w by h centred on (x, y), turned by angle degrees, as a closed ring.
export function ovalRing(x: number, y: number, w: number, h: number, angle: number): number[] {
  return rectRing(x, y, w, h, angle, Math.min(w, h) / 2)
}

export function circleRing(x: number, y: number, r: number, steps = 32): number[] {
  const out: number[] = []
  for (let k = 0; k < steps; k++) {
    const a = (k * Math.PI * 2) / steps
    out.push(x + r * Math.cos(a), y + r * Math.sin(a))
  }
  return out
}

export function ellipseRing(x: number, y: number, rx: number, ry: number, angle: number): number[] {
  const out: number[] = []
  for (let k = 0; k < 36; k++) {
    const a = (k * Math.PI) / 18
    out.push(rx * Math.cos(a), ry * Math.sin(a))
  }
  return turn(out, x, y, angle)
}

function turn(pts: number[], x: number, y: number, angle: number) {
  const rad = (angle * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  for (let i = 0; i < pts.length; i += 2) {
    const px = pts[i]
    const py = pts[i + 1]
    pts[i] = x + px * cos - py * sin
    pts[i + 1] = y + px * sin + py * cos
  }
  return pts
}
