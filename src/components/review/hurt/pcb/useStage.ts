import { useCallback, useEffect, useMemo, useRef } from 'react'
import { fitView, toWorld, type View } from './render'
import type { Bounds } from './model'

export interface StageSurface {
  resize(width: number, height: number): void
  keepFrame(): void
  keptScale(view: View): number | null
  keepOverview(view: View, draw: (view: View) => void): void
  drawKept(view: View, background: string): boolean
  width: number
  height: number
}

interface StageOptions {
  surface: StageSurface | null
  bounds: Bounds | null
  flipped: boolean
  background: string
  draw: (view: View) => void
  onClick?: (x: number, y: number, view: View) => void
  onHover?: (x: number, y: number, view: View) => void
}

const SLOW_FRAME_MS = 24
const SETTLE_MS = 140
const OVERVIEW_MS = 400
const CLICK_SLOP = 4
// Frames watched after each full paint to see how long the browser really took to show it.
const PACE_FRAMES = 5
// A gap this long means the tab was hidden, not that the frame was slow.
const PACE_GAP_MS = 3000
const EASE_MS = 180

// Pan, zoom and pinch for a canvas. A frame that took too long is not redrawn during the gesture: the last full frame
// is scaled into place instead, over a picture of the whole design for the edges, until it is stretched too far, and
// the design is drawn again once the pointer rests. How long a frame takes is judged by the gaps between the frames
// after it, since a canvas does most of its drawing after the calls return.
export function useStage(canvas: React.RefObject<HTMLCanvasElement | null>, options: StageOptions) {
  const opts = useRef(options)
  opts.current = options
  const view = useRef<View | null>(null)
  const frame = useRef(0)
  const settle = useRef(0)
  const drawMs = useRef(0)
  const pace = useRef({ ms: 0, worst: 0, left: 0, last: 0, frame: 0 })
  const ease = useRef(0)
  const overview = useRef({ stale: true, timer: 0 })
  const moving = useRef(false)
  // Still showing the whole design as fitted, so a resize fits it again rather than keeping the old pan.
  const fitted = useRef(false)
  const size = useRef({ width: 0, height: 0 })

  const frameMs = useCallback(() => Math.max(drawMs.current, pace.current.ms), [])
  const isSlow = useCallback(() => frameMs() > SLOW_FRAME_MS, [frameMs])

  const watchPace = useCallback((start: number) => {
    const p = pace.current
    if (p.left === 0) {
      p.last = start
      p.worst = 0
    }
    p.left = PACE_FRAMES
    const tick = (now: number) => {
      p.frame = 0
      if (p.left === 0) return
      const gap = now - p.last
      p.last = now
      if (gap > PACE_GAP_MS) {
        p.left = 0
        return
      }
      p.worst = Math.max(p.worst, gap)
      p.ms = Math.max(p.ms, p.worst)
      if (--p.left === 0) p.ms = p.worst
      else p.frame = requestAnimationFrame(tick)
    }
    if (!p.frame) p.frame = requestAnimationFrame(tick)
  }, [])

  const paint = useCallback(
    (quick: boolean) => {
      const { surface, draw, background } = opts.current
      const v = view.current
      if (!surface || !v) return
      if (quick && isSlow()) {
        const scale = surface.keptScale(v)
        const stretch = frameMs() > 100 ? 4 : 2
        if (scale !== null && scale > 1 / stretch && scale < stretch && surface.drawKept(v, background)) return
      }
      const start = performance.now()
      draw(v)
      drawMs.current = performance.now() - start
      watchPace(start)
      // A design can be quick zoomed in and slow zoomed out, so the overview is kept whenever the design changes.
      if (moving.current) {
        if (isSlow()) surface.keepFrame()
      } else if (overview.current.stale) {
        window.clearTimeout(overview.current.timer)
        overview.current.timer = window.setTimeout(() => {
          const { surface, bounds, draw } = opts.current
          if (moving.current || !surface || !bounds || !view.current) return
          surface.keepOverview(fitView(bounds, surface.width, surface.height, view.current.flipped), draw)
          overview.current.stale = false
        }, OVERVIEW_MS)
      }
    },
    [frameMs, isSlow, watchPace],
  )

  // The full redraw once the gesture rests, later for a slower design so a pause between scrolls doesn't start one.
  const settleLater = useCallback(() => {
    window.clearTimeout(settle.current)
    settle.current = window.setTimeout(
      () => {
        moving.current = false
        paint(false)
      },
      Math.max(SETTLE_MS, Math.min(frameMs() * 2, 1200)),
    )
  }, [paint, frameMs])

  const request = useCallback(
    (quick = false) => {
      if (!quick) overview.current.stale = true
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => paint(quick))
      if (quick) settleLater()
    },
    [paint, settleLater],
  )

  const startGesture = useCallback(() => {
    fitted.current = false
    if (moving.current) return
    moving.current = true
    if (isSlow()) opts.current.surface?.keepFrame()
  }, [isSlow])

  // Glide to a view: the zoom changes evenly and the middle of the screen moves with it, slowing towards the end.
  const easeTo = useCallback(
    (target: View) => {
      cancelAnimationFrame(ease.current)
      const from = view.current
      const surface = opts.current.surface
      if (!from || !surface || from.flipped !== target.flipped) {
        view.current = target
        request()
        return
      }
      const { width, height } = surface
      const a = toWorld(from, width, width / 2, height / 2)
      const b = toWorld(target, width, width / 2, height / 2)
      startGesture()
      const start = performance.now()
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / EASE_MS)
        const e = 1 - (1 - t) ** 3
        const zoom = from.zoom * (target.zoom / from.zoom) ** e
        const x = a.x + (b.x - a.x) * e
        const y = a.y + (b.y - a.y) * e
        view.current = { zoom, panX: width / 2 - x * zoom, panY: height / 2 - y * zoom, flipped: target.flipped }
        paint(true)
        settleLater()
        if (t < 1) ease.current = requestAnimationFrame(step)
      }
      ease.current = requestAnimationFrame(step)
    },
    [paint, request, settleLater, startGesture],
  )

  const fit = useCallback(
    (smooth = false) => {
      const { surface, bounds, flipped } = opts.current
      if (!surface || !bounds || !canvas.current) return
      const rect = canvas.current.getBoundingClientRect()
      const target = fitView(bounds, rect.width, rect.height, flipped)
      if (smooth) easeTo(target)
      else {
        cancelAnimationFrame(ease.current)
        view.current = target
        request()
      }
      fitted.current = true
    },
    [canvas, request, easeTo],
  )

  const zoomAt = useCallback(
    (sx: number, sy: number, factor: number) => {
      const v = view.current
      const surface = opts.current.surface
      if (!v || !surface) return
      cancelAnimationFrame(ease.current)
      startGesture()
      const zoom = Math.max(1e-3, Math.min(1e5, v.zoom * factor))
      const real = zoom / v.zoom
      const x = v.flipped ? surface.width - sx : sx
      view.current = { ...v, zoom, panX: x - (x - v.panX) * real, panY: sy - (sy - v.panY) * real }
      request(true)
    },
    [request, startGesture],
  )

  const panBy = useCallback(
    (dx: number, dy: number) => {
      const v = view.current
      if (!v) return
      cancelAnimationFrame(ease.current)
      startGesture()
      view.current = { ...v, panX: v.panX + (v.flipped ? -dx : dx), panY: v.panY + dy }
      request(true)
    },
    [request, startGesture],
  )

  useEffect(() => {
    const el = canvas.current
    const surface = options.surface
    if (!el || !surface) return
    const observer = new ResizeObserver(() => {
      const rect = el.getBoundingClientRect()
      const before = size.current
      size.current = { width: rect.width, height: rect.height }
      surface.resize(rect.width, rect.height)
      const v = view.current
      if (!v || fitted.current) fit()
      else {
        // Keep what was in the middle in the middle.
        view.current = {
          ...v,
          panX: v.panX + (rect.width - before.width) / 2,
          panY: v.panY + (rect.height - before.height) / 2,
        }
        request()
      }
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [canvas, options.surface, fit, request])

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const pointers = new Map<number, { x: number; y: number }>()
    let down: { x: number; y: number; id: number } | null = null
    let pinch = 0

    const local = (e: { clientX: number; clientY: number }) => {
      const rect = el.getBoundingClientRect()
      return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    }

    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const p = local(e)
      if (e.shiftKey) {
        panBy(-(e.deltaY || e.deltaX), 0)
        return
      }
      const scale = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
      zoomAt(p.x, p.y, Math.exp((-e.deltaY * scale) / 500))
    }

    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse' && e.button !== 1) return
      el.setPointerCapture(e.pointerId)
      const p = local(e)
      pointers.set(e.pointerId, p)
      if (pointers.size === 1) down = { ...p, id: e.pointerId }
      else down = null
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        pinch = Math.hypot(a.x - b.x, a.y - b.y)
      }
    }

    const onMove = (e: PointerEvent) => {
      const p = local(e)
      const before = pointers.get(e.pointerId)
      if (!before) {
        if (view.current && opts.current.onHover) opts.current.onHover(p.x, p.y, view.current)
        return
      }
      pointers.set(e.pointerId, p)
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()]
        const distance = Math.hypot(a.x - b.x, a.y - b.y)
        if (pinch > 0) zoomAt((a.x + b.x) / 2, (a.y + b.y) / 2, distance / pinch)
        pinch = distance
        panBy((p.x - before.x) / 2, (p.y - before.y) / 2)
        return
      }
      if (down && Math.hypot(p.x - down.x, p.y - down.y) < CLICK_SLOP) return
      if (down) down = null
      panBy(p.x - before.x, p.y - before.y)
    }

    const onUp = (e: PointerEvent) => {
      const p = local(e)
      if (down && down.id === e.pointerId && view.current && opts.current.onClick)
        opts.current.onClick(p.x, p.y, view.current)
      pointers.delete(e.pointerId)
      down = null
      if (pointers.size < 2) pinch = 0
    }

    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointercancel', onUp)
    return () => {
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointercancel', onUp)
    }
  }, [canvas, panBy, zoomAt])

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current)
      cancelAnimationFrame(ease.current)
      cancelAnimationFrame(pace.current.frame)
      window.clearTimeout(settle.current)
      window.clearTimeout(overview.current.timer)
    },
    [],
  )

  const zoomTo = useCallback(
    (bounds: Bounds, margin = 0.3) => {
      const el = canvas.current
      if (!el || !view.current) return
      const rect = el.getBoundingClientRect()
      const framed = fitView(bounds, rect.width, rect.height, view.current.flipped, margin)
      view.current = { ...framed, zoom: Math.min(framed.zoom, view.current.zoom * 8) }
      fitted.current = false
      const cx = (bounds.minX + bounds.maxX) / 2
      const cy = (bounds.minY + bounds.maxY) / 2
      view.current.panX = rect.width / 2 - cx * view.current.zoom
      view.current.panY = rect.height / 2 - cy * view.current.zoom
      request()
    },
    [canvas, request],
  )

  const setFlipped = useCallback(
    (flipped: boolean) => {
      if (!view.current) return
      view.current = { ...view.current, flipped }
      request()
    },
    [request],
  )

  const world = useCallback(
    (sx: number, sy: number) => (view.current ? toWorld(view.current, opts.current.surface?.width ?? 0, sx, sy) : null),
    [],
  )

  const zoomBy = useCallback(
    (factor: number) => {
      const v = view.current
      const surface = opts.current.surface
      if (!v || !surface) return
      const zoom = Math.max(1e-3, Math.min(1e5, v.zoom * factor))
      const real = zoom / v.zoom
      const [cx, cy] = [surface.width / 2, surface.height / 2]
      easeTo({ ...v, zoom, panX: cx - (cx - v.panX) * real, panY: cy - (cy - v.panY) * real })
    },
    [easeTo],
  )

  // One object for as long as its functions last, so effects that use the stage don't run again on every render.
  return useMemo(
    () => ({ request, fit, zoomTo, zoomBy, setFlipped, world, view }),
    [request, fit, zoomTo, zoomBy, setFlipped, world, view],
  )
}
