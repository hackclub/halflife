import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { compileBoard } from './compile'
import type { Board } from './model'
import { buildBoard, FINISHES, MASKS, type BoardScene } from './board3d'
import { useEscape } from '../ui/useEscape'

type Preset = 'angle' | 'top' | 'bottom'

const BACKGROUND = '#001023'

export default function Board3D({ board, views }: { board: Board; views?: ReactNode }) {
  const mount = useRef<HTMLDivElement>(null)
  const [mask, setMask] = useState(0)
  const [finish, setFinish] = useState(0)
  const [showParts, setShowParts] = useState(true)
  const [picked, setPicked] = useState<number | null>(null)
  useEscape(picked !== null, () => setPicked(null))
  const [failed, setFailed] = useState<string | null>(null)
  const compiled = useMemo(() => compileBoard(board), [board])
  const api = useRef<{
    scene: BoardScene
    view(preset: Preset): void
    render(): void
  } | null>(null)

  const look = useMemo(
    () => ({ mask: MASKS[mask].mask, silk: MASKS[mask].silk, finish: FINISHES[finish].color }),
    [mask, finish],
  )
  const firstLook = useRef(look)

  useEffect(() => {
    const host = mount.current
    if (!host) return
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    } catch {
      setFailed('This browser could not start WebGL, which the 3D view needs.')
      return
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    renderer.setClearColor(BACKGROUND)
    renderer.domElement.className = 'hurt-pcb__canvas'
    host.prepend(renderer.domElement)

    const scene = new THREE.Scene()
    const pmrem = new THREE.PMREMGenerator(renderer)
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
    scene.environmentIntensity = 0.55
    pmrem.dispose()
    const key = new THREE.DirectionalLight('#ffffff', 1.3)
    key.position.set(-0.6, -0.9, 1.6)
    const fill = new THREE.DirectionalLight('#ffffff', 0.6)
    fill.position.set(0.6, 0.8, -1.5)
    scene.add(key, fill)

    const built = buildBoard(board, compiled, Math.min(4096, renderer.capabilities.maxTextureSize), firstLook.current)
    scene.add(built.group)
    const size = Math.max(built.bounds.maxX - built.bounds.minX, built.bounds.maxY - built.bounds.minY)

    const camera = new THREE.PerspectiveCamera(35, 1, size / 200, size * 50)
    camera.up.set(0, 0, 1)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.enableDamping = true
    controls.dampingFactor = 0.12
    controls.screenSpacePanning = true

    let frame = 0
    const render = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        const moving = controls.update()
        renderer.render(scene, camera)
        if (moving) render()
      })
    }
    controls.addEventListener('change', render)

    const view = (preset: Preset) => {
      const distance = (size / 2 / Math.tan((camera.fov * Math.PI) / 360)) * 1.25
      const at =
        preset === 'top'
          ? new THREE.Vector3(0, -0.0001, distance)
          : preset === 'bottom'
            ? new THREE.Vector3(0, -0.0001, -distance)
            : new THREE.Vector3(0, -distance * 0.75, distance * 0.75)
      camera.position.copy(at)
      controls.target.set(0, 0, 0)
      camera.lookAt(0, 0, 0)
      controls.update()
      render()
    }

    const resize = () => {
      const rect = host.getBoundingClientRect()
      renderer.setSize(Math.max(1, rect.width), Math.max(1, rect.height), false)
      camera.aspect = Math.max(1, rect.width) / Math.max(1, rect.height)
      camera.updateProjectionMatrix()
      render()
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    resize()
    view('angle')

    const raycaster = new THREE.Raycaster()
    let down: { x: number; y: number } | null = null
    const onDown = (e: PointerEvent) => (down = { x: e.clientX, y: e.clientY })
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return
      const rect = renderer.domElement.getBoundingClientRect()
      const pointer = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      )
      raycaster.setFromCamera(pointer, camera)
      const hit = built.parts.visible ? raycaster.intersectObjects(built.pickable, false)[0] : undefined
      setPicked(hit ? (hit.object.userData.part as number) : null)
    }
    renderer.domElement.addEventListener('pointerdown', onDown)
    renderer.domElement.addEventListener('pointerup', onUp)

    api.current = { scene: built, view, render }
    return () => {
      api.current = null
      cancelAnimationFrame(frame)
      observer.disconnect()
      renderer.domElement.removeEventListener('pointerdown', onDown)
      renderer.domElement.removeEventListener('pointerup', onUp)
      controls.dispose()
      built.dispose()
      scene.environment?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      renderer.domElement.remove()
    }
  }, [board, compiled])

  useEffect(() => {
    if (!api.current || look === firstLook.current) return
    api.current.scene.repaint(look)
    api.current.render()
  }, [look])

  useEffect(() => {
    if (!api.current) return
    api.current.scene.parts.visible = showParts
    api.current.render()
  }, [showParts])

  const part = picked !== null ? board.parts[picked] : null
  const hasParts = board.parts.length > 0

  return (
    <div className="hurt-pcb__body">
      {views && (
        <aside className="hurt-pcb__side" aria-label="View">
          <div className="hurt-pcb__view">{views}</div>
        </aside>
      )}
      <div className="hurt-pcb__stage" ref={mount}>
        {failed && (
          <div className="hurt-state">
            <p>{failed}</p>
          </div>
        )}
        <div className="hurt-pcb__corner">
          <button type="button" className="hurt-pcb__chip" onClick={() => api.current?.view('top')}>
            Top
          </button>
          <button type="button" className="hurt-pcb__chip" onClick={() => api.current?.view('bottom')}>
            Bottom
          </button>
          <button type="button" className="hurt-pcb__chip" onClick={() => api.current?.view('angle')}>
            Angle
          </button>
          {hasParts && (
            <button
              type="button"
              className="hurt-pcb__chip"
              aria-pressed={showParts}
              onClick={() => setShowParts(!showParts)}
            >
              Parts
            </button>
          )}
          <select
            className="hurt-pcb__chip"
            value={mask}
            onChange={(e) => setMask(Number(e.target.value))}
            aria-label="Solder mask colour"
          >
            {MASKS.map((m, i) => (
              <option key={m.name} value={i}>
                {m.name} mask
              </option>
            ))}
          </select>
          <select
            className="hurt-pcb__chip"
            value={finish}
            onChange={(e) => setFinish(Number(e.target.value))}
            aria-label="Pad finish"
          >
            {FINISHES.map((f, i) => (
              <option key={f.name} value={i}>
                {f.name} ({f.detail})
              </option>
            ))}
          </select>
        </div>
        {hasParts && showParts && !part && (
          <p className="hurt-pcb__hint is-dark">
            Parts are boxes from their footprints, with estimated heights. Click one to see what it is.
          </p>
        )}
        {part && (
          <div className="hurt-pcb__info" role="region" aria-label="Selection">
            <div className="hurt-pcb__info-head">
              <div>
                <strong>{part.ref}</strong>
                <span>{[part.value, part.footprint].filter(Boolean).join(' · ')}</span>
              </div>
              <button
                type="button"
                className="hurt-pcb__close"
                aria-label="Clear selection"
                onClick={() => setPicked(null)}
              >
                ×
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
