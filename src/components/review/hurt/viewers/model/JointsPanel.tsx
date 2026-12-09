import { memo, useEffect, useMemo, useRef, useState } from 'react'
import HurtIcon from '../../ui/HurtIcon'
import type { ModelData, ModelUnit } from './analyze'
import { formatLength } from './measure'
import { JOINT_KINDS, rotationRange, sideName, slides, translationRange, turns, type JointDrive } from './joints'

const DEGREES = 180 / Math.PI
const PLAY_SECONDS = 4

export default memo(function JointsPanel({
  model,
  unit,
  size,
  active,
  drives,
  onActive,
  onDrive,
  onReset,
  dragging,
}: {
  model: ModelData
  unit: ModelUnit
  size: number
  active: number | null
  drives: Map<number, JointDrive>
  onActive: (index: number | null) => void
  onDrive: (index: number, drive: JointDrive) => void
  onReset: () => void
  dragging: boolean
}) {
  const joints = model.joints ?? []
  const names = useMemo(
    () =>
      joints.map((joint) => {
        const name = (part: number) => model.parts[part]?.name ?? 'Part'
        return { moving: sideName(model.root, joint.moving, name), fixed: sideName(model.root, joint.fixed, name) }
      }),
    [joints, model],
  )
  const [playing, setPlaying] = useState(false)
  const joint = active === null ? null : joints[active]
  const drive = active === null ? undefined : drives.get(active)
  const rotation = joint && turns(joint) ? rotationRange(joint) : null
  const translation = joint && slides(joint) ? translationRange(joint, size) : null
  const play = useRef({ onDrive, active, rotation, translation })
  play.current = { onDrive, active, rotation, translation }

  useEffect(() => setPlaying(false), [active])
  useEffect(() => {
    if (dragging) setPlaying(false)
  }, [dragging])

  useEffect(() => {
    if (!playing) return
    let frame = 0
    const start = performance.now()
    const tick = (now: number) => {
      const { onDrive: drive, active: index, rotation: turn, translation: shift } = play.current
      if (index === null) return
      const wave = (1 - Math.cos(((now - start) / 1000 / PLAY_SECONDS) * Math.PI * 2)) / 2
      const along = (range: { min: number; max: number; value: number } | null) =>
        range ? range.min + (range.max - range.min) * wave : undefined
      drive(index, { rotation: along(turn), translation: along(shift) })
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  return (
    <div className="hurt-joints">
      <div className="hurt-joints__list" role="listbox" aria-label="Joints">
        {joints.map((item, i) => (
          <div
            key={i}
            role="option"
            aria-selected={active === i}
            aria-label={`${item.name}, ${JOINT_KINDS[item.kind].toLowerCase()}`}
            className={`hurt-tree__row hurt-joints__row${active === i ? ' is-selected' : ''}${item.suppressed ? ' is-hidden' : ''}`}
            onClick={() => onActive(active === i ? null : i)}
          >
            <HurtIcon name="joint" />
            <span className="hurt-tree__name">{item.name}</span>
            <span className="hurt-tree__count">{JOINT_KINDS[item.kind]}</span>
          </div>
        ))}
      </div>
      {joint && active !== null && (
        <div className="hurt-joints__detail">
          <dl className="hurt-readings">
            <dt>{joint.name}</dt>
            <dd>
              {JOINT_KINDS[joint.kind]} joint{joint.suppressed ? ', suppressed' : ''}
            </dd>
            <div className="hurt-readings__row">
              <dt>Moves</dt>
              <dd>{names[active].moving}</dd>
            </div>
            <div className="hurt-readings__row">
              <dt>Onto</dt>
              <dd>{names[active].fixed}</dd>
            </div>
          </dl>
          {rotation && (
            <label className="hurt-joints__control">
              <span>
                Angle <strong>{((drive?.rotation ?? rotation.value) * DEGREES).toFixed(1)}°</strong>
                {joint.rotation?.min == null && joint.rotation?.max == null ? '' : ' (limited)'}
              </span>
              <input
                type="range"
                min={rotation.min}
                max={rotation.max}
                step={(rotation.max - rotation.min) / 720}
                value={drive?.rotation ?? rotation.value}
                aria-label={`${joint.name} angle`}
                onChange={(e) => {
                  setPlaying(false)
                  onDrive(active, { ...drive, rotation: Number(e.target.value) })
                }}
              />
            </label>
          )}
          {translation && (
            <label className="hurt-joints__control">
              <span>
                Distance <strong>{formatLength(drive?.translation ?? translation.value, unit)}</strong>
                {joint.translation?.min == null && joint.translation?.max == null ? '' : ' (limited)'}
              </span>
              <input
                type="range"
                min={translation.min}
                max={translation.max}
                step={(translation.max - translation.min) / 720}
                value={drive?.translation ?? translation.value}
                aria-label={`${joint.name} distance`}
                onChange={(e) => {
                  setPlaying(false)
                  onDrive(active, { ...drive, translation: Number(e.target.value) })
                }}
              />
            </label>
          )}
          {(rotation || translation) && (
            <div className="hurt-joints__actions">
              <button type="button" className="hurt-tool hurt-tool--text" onClick={() => setPlaying((v) => !v)}>
                <HurtIcon name={playing ? 'pause' : 'play'} />
                <span>{playing ? 'Stop' : 'Animate'}</span>
              </button>
              <button
                type="button"
                className="hurt-tool hurt-tool--text"
                disabled={drives.size === 0}
                onClick={() => {
                  setPlaying(false)
                  onReset()
                }}
              >
                <HurtIcon name="undo" />
                <span>Reset all</span>
              </button>
            </div>
          )}
          {!rotation && !translation && joint.kind !== 'rigid' && (
            <p className="hurt-model__hint">This joint's motion axis couldn't be read, so it can't be moved here.</p>
          )}
          {(rotation || translation) && (
            <p className="hurt-model__hint">
              Drag the highlighted parts to move this joint{rotation && translation ? ' (hold Shift to slide)' : ''}.
              Parts jointed to the moving side go with it. Closed loops aren't solved: in one, only rigidly joined parts
              follow.
            </p>
          )}
        </div>
      )}
      {active === null && joints.some((item) => turns(item) || slides(item)) && (
        <p className="hurt-model__hint hurt-joints__detail">
          Pick a joint here or click a part to pick the joint that moves it. Then drag its highlighted parts.
        </p>
      )}
    </div>
  )
})
