import type { JointKind, JointRange } from '../model/analyze'
import { contextKey, findMatrix, string, type DesignOccurrence, type Segment } from './design'

const JOINT = '8DFDD543-F823-43AA-BDAF-C638E023F0A0'
const AS_BUILT = 'AA8B3D40-B67D-4AF1-B3CF-E1E00279B5F0'
const JOINT_DATA = '7F5A0426-1D2A-4DC4-9F06-58631F69D2F5'
const KEYFRAME = '2E3AC990-483D-4A55-8662-C064B976A957'
const TRACK = '549FBB80-B890-473E-A5C0-415D3D9BF4E6'
const PARAMETER_LINK = 'D91D429C-1BB5-4640-B49F-69AF14F463E9'
const PARAMETER = '7A6A3D31-BE74-4E19-9115-20642944C2E4'
const COMPONENT_LINK = '2D6E13A1-BBEF-4FB3-9277-00D99F634136'
const COMPONENT = 'E03784ED-5E19-4E14-B9F2-3B07017018CD'
const CONSTRAINT = 'D0F69AAA-7BA0-4C9C-8A6D-7D01ADB39593'
const SAME = 1e-9
const MAX_DEPTH = 32
const KINDS: JointKind[] = ['rigid', 'revolute', 'slider', 'cylindrical', 'pin-slot', 'planar', 'ball']
const TITLES = ['Rigid', 'Revolute', 'Slider', 'Cylindrical', 'Pin Slot', 'Planar', 'Ball']
const MATRIX_BYTES = 128
const LOCAL_REF = 11
const FOREIGN_REF = 23
const FOREIGN_FLAG = 9
const FOREIGN_LENGTH = 19
const SLOTS = 6
const MAX_MOTION_SPAN = 512
const SLOT_HEADER = 4
const MOTION_FLAGS = 12
const RECORD_BYTES = 55
const TYPE_TO_MATRIX = 15
const NUMBER_TO_MATRIX = 10
const MATRIX_MARK = 2
const MARK_TO_MATRIX = 5
const PARAMETER_INDEX = 20
const PARAMETER_VALUE = 25
const KEYFRAME_SLACK = 4
const MAX_ROLE = 32
const ROLE = /^(Rotate|Slide)(Minimum|Maximum)$/
const CM = 10
const TOLERANCE = 0.01
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]

export interface DesignMotion {
  axis: number
  rotation: boolean
  max: number
  min: number
  value: number
}

export interface DesignJoint {
  name: string
  kind: JointKind
  one: number | null
  two: number | null
  frames: [number[], number[]]
  motions: DesignMotion[]
  limits: Map<string, number>
}

interface Parsed {
  entry: number
  kind: JointKind
  number: number
  candidates: number[]
  frames: [number[], number[]]
  motions: DesignMotion[]
}

function view(data: Uint8Array) {
  return new DataView(data.buffer, data.byteOffset, data.byteLength)
}

function multiply(a: number[], b: number[]) {
  const out = new Array<number>(16).fill(0)
  for (let row = 0; row < 4; row++)
    for (let column = 0; column < 4; column++)
      for (let k = 0; k < 4; k++) out[row * 4 + column] += a[row * 4 + k] * b[k * 4 + column]
  return out
}

function gap(a: number[], b: number[]) {
  return Math.hypot(a[3] - b[3], a[7] - b[7], a[11] - b[11])
}

function matrixFrom(data: Uint8Array, from: number, to = data.length) {
  for (let at = from; at + MATRIX_BYTES <= Math.min(to, data.length); at++) {
    const found = findMatrix(data.subarray(at, at + MATRIX_BYTES))
    if (found) return { at, matrix: found }
  }
  return null
}

function occurrenceList(data: Uint8Array) {
  const dv = view(data)
  if (data.length < 9 || data[4] !== 1) return null
  const count = dv.getUint32(5, true)
  const local: number[] = []
  let at = 9
  for (let i = 0; i < count; i++) {
    if (at + LOCAL_REF + 4 > data.length || data[at] !== 1) return null
    const id = dv.getUint32(at + 1, true)
    if (data[at + FOREIGN_FLAG] === 1) {
      if (at + FOREIGN_REF > data.length) return null
      at += FOREIGN_REF + dv.getUint32(at + FOREIGN_LENGTH, true) + 1
    } else {
      local.push(id)
      at += LOCAL_REF
    }
    at += 4
  }
  return { local, end: at }
}

function motions(data: Uint8Array, from: number, self: number) {
  const dv = view(data)
  const records: number[] = []
  for (let at = from; at + RECORD_BYTES <= data.length && at < from + MAX_MOTION_SPAN; at++)
    if (data[at] === 1 && dv.getUint32(at + 1, true) === self && dv.getUint32(at + 5, true) === 0) {
      if (dv.getUint32(at - SLOT_HEADER, true) !== 1) return null
      records.push(at - SLOT_HEADER)
      at += RECORD_BYTES - SLOT_HEADER - 1
    }
  const after = records.length ? records[records.length - 1] + RECORD_BYTES : from
  let type = -1
  for (let at = after; at + TYPE_TO_MATRIX <= data.length && at < after + MAX_MOTION_SPAN; at++)
    if (
      dv.getUint32(at + TYPE_TO_MATRIX - MARK_TO_MATRIX, true) === MATRIX_MARK &&
      dv.getUint32(at, true) < KINDS.length &&
      data[at + 4] === 0 &&
      data[at + 9] === 0 &&
      dv.getUint32(at + TYPE_TO_MATRIX - NUMBER_TO_MATRIX, true) > 0 &&
      (data[at + TYPE_TO_MATRIX - 1] === 1 ||
        (data[at + TYPE_TO_MATRIX - 1] === 0 &&
          !!findMatrix(data.subarray(at + TYPE_TO_MATRIX, at + TYPE_TO_MATRIX + MATRIX_BYTES))))
    ) {
      type = at
      break
    }
  if (type < 0) return null
  const found: DesignMotion[] = []
  let slot = SLOTS
  let next = type
  for (const at of [...records].reverse()) {
    slot -= 1 + (next - at - RECORD_BYTES) / SLOT_HEADER
    if (slot < 0 || !Number.isInteger(slot)) return null
    const values = at + SLOT_HEADER + LOCAL_REF + MOTION_FLAGS
    found.unshift({
      axis: slot % 3,
      rotation: slot < 3,
      max: dv.getFloat64(values, true),
      min: dv.getFloat64(values + 8, true),
      value: dv.getFloat64(values + 16, true),
    })
    next = at
  }
  return { motions: found, end: type }
}

function parse(segment: Segment, entry: number, id: number): Parsed | null {
  const data = segment.data(id)
  const list = occurrenceList(data)
  if (!list) return null
  const motion = motions(data, list.end, id)
  if (!motion) return null
  const dv = view(data)
  const first = motion.end + TYPE_TO_MATRIX
  const type = dv.getUint32(motion.end, true)
  const stored = data[first - 1] === 0
  const one = stored ? findMatrix(data.subarray(first, first + MATRIX_BYTES)) : IDENTITY
  const two = one && matrixFrom(data, stored ? first + MATRIX_BYTES : first)
  if (!KINDS[type] || !one || !two) return null
  return {
    entry,
    kind: KINDS[type],
    number: dv.getUint32(first - NUMBER_TO_MATRIX, true),
    candidates: list.local,
    frames: [one, two.matrix],
    motions: motion.motions,
  }
}

function limits(segment: Segment, entry: number) {
  const found = new Map<string, number>()
  for (const ref of segment.refs(segment.data(entry))) {
    if (segment.guidOf(ref.id) !== PARAMETER_LINK) continue
    const data = segment.data(ref.id)
    if (data.length < PARAMETER_VALUE + 8 || view(data).getUint32(PARAMETER_INDEX, true) < 4) continue
    const parameter = segment.refs(data).find((inner) => segment.guidOf(inner.id) === PARAMETER)
    const role = parameter && roleOf(segment.data(parameter.id))
    if (role) found.set(role, view(data).getFloat64(PARAMETER_VALUE, true))
  }
  return found
}

function roleOf(data: Uint8Array) {
  const dv = view(data)
  for (let at = 0; at + 4 <= data.length; at++) {
    const length = dv.getUint32(at, true)
    if (length < 4 || length > MAX_ROLE) continue
    const found = string(data, at)
    if (found && ROLE.test(found.value)) return found.value
  }
  return null
}

function tracks(segment: Segment, occurrences: Map<number, DesignOccurrence>) {
  const owners = new Map<number, number>()
  const keyframes = new Map<number, Map<number, number[]>>()
  for (const id of segment.objects(TRACK)) {
    const data = segment.data(id)
    const refs = segment.refs(data)
    const parent = refs.findIndex((ref) => segment.guidOf(ref.id) === COMPONENT)
    const creator = parent >= 0 ? refs[parent + 1] : undefined
    if (!creator) continue
    const found = new Set<number>()
    for (const chunk of segment.all(creator.id))
      for (const link of segment.refs(chunk)) {
        if (segment.guidOf(link.id) !== COMPONENT_LINK) continue
        for (const ref of segment.refs(segment.data(link.id)))
          if (occurrences.get(ref.id)?.parent === refs[parent].id) found.add(ref.id)
      }
    if (found.size !== 1) continue
    const occurrence = [...found][0]
    owners.set(id, occurrence)
    const frames = new Map<number, number[]>()
    for (const ref of refs.slice(parent + 1)) {
      const matrix = matrixFrom(data, ref.end, ref.end + KEYFRAME_SLACK + MATRIX_BYTES)
      if (matrix) frames.set(ref.id, matrix.matrix)
    }
    keyframes.set(occurrence, frames)
  }
  return { owners, keyframes }
}

function constrained(
  segment: Segment,
  keyframes: Map<number, Map<number, number[]>>,
  occurrences: Map<number, DesignOccurrence>,
  root: number,
  solved: Map<number, number[]>,
) {
  for (const [id, frames] of keyframes) {
    const occurrence = occurrences.get(id)
    const list = [...frames]
    if (!occurrence || occurrence.parent !== root || solved.has(id) || list.length < 2) continue
    const [feature, last] = list[list.length - 1]
    const stored = occurrence.matrix ?? IDENTITY
    if (segment.guidOf(feature) !== CONSTRAINT || !list[0][1].every((v, k) => Math.abs(v - stored[k]) < SAME)) continue
    solved.set(id, last)
  }
}

function movingSide(segment: Segment, entry: number, link: number, owners: Map<number, number>) {
  const refs = segment.refs(segment.data(entry))
  const before = refs.findIndex((ref) => ref.id === link)
  const keys = refs.slice(0, before).filter((ref) => segment.guidOf(ref.id) === KEYFRAME)
  const track = keys.length >= 2 ? segment.refs(segment.data(keys[keys.length - 2].id))[0] : undefined
  return track && segment.guidOf(track.id) === TRACK ? (owners.get(track.id) ?? null) : null
}

export function readJoints(
  segment: Segment,
  entries: number[],
  occurrences: Map<number, DesignOccurrence>,
  placed: Map<string, number[]>,
  root: number,
) {
  const joints: DesignJoint[] = []
  const solved = new Map<number, number[]>()
  const { owners, keyframes } = tracks(segment, occurrences)
  const byComponent = new Map<number, number>()
  for (const occurrence of occurrences.values())
    if (occurrence.component !== null && !byComponent.has(occurrence.component))
      byComponent.set(occurrence.component, occurrence.id)
  const chain = (id: number) => {
    const ids = [id]
    for (let parent = occurrences.get(id)?.parent; parent !== undefined && parent !== null && parent !== root; ) {
      const above = byComponent.get(parent)
      if (above === undefined || ids.length > MAX_DEPTH) return null
      ids.unshift(above)
      parent = occurrences.get(above)?.parent
    }
    return ids
  }
  const placement = (id: number | null): number[] | null => {
    if (id === null) return IDENTITY
    const ids = chain(id)
    if (!ids) return null
    const absolute = placed.get(contextKey(ids, new Map()))
    if (absolute) return absolute
    let matrix = IDENTITY
    for (const step of ids) matrix = multiply(matrix, solved.get(step) ?? occurrences.get(step)?.matrix ?? IDENTITY)
    return matrix
  }
  const top = (id: number | null) => id === null || occurrences.get(id)?.parent === root
  for (const entry of entries) {
    const guid = segment.guidOf(entry)
    if (guid !== JOINT && guid !== AS_BUILT) continue
    try {
      const link = segment.refs(segment.data(entry)).find((ref) => segment.guidOf(ref.id) === JOINT_DATA)
      const parsed = link && parse(segment, entry, link.id)
      if (!parsed) continue
      const candidates = [...parsed.candidates, null]
      const moving = movingSide(segment, entry, link.id, owners)
      const ones = moving !== null && parsed.candidates.includes(moving) ? [moving] : candidates
      let best: { one: number | null; two: number | null; gap: number } | null = null
      for (const one of ones)
        for (const two of candidates) {
          const [a, b] = [placement(one), placement(two)]
          if (one === two || !a || !b) continue
          const distance = gap(multiply(a, parsed.frames[0]), multiply(b, parsed.frames[1]))
          if (!best || distance < best.gap) best = { one, two, gap: distance }
        }
      const keyed = moving === null ? undefined : keyframes.get(moving)?.get(entry)
      if (keyed && top(moving) && (!best || best.gap > TOLERANCE))
        for (const two of candidates) {
          const fixed = two === moving ? null : placement(two)
          if (!fixed) continue
          if (gap(multiply(keyed, parsed.frames[0]), multiply(fixed, parsed.frames[1])) > TOLERANCE) continue
          solved.set(moving!, keyed)
          best = { one: moving, two, gap: 0 }
          break
        }
      const one = best?.one ?? moving ?? parsed.candidates[0] ?? null
      const two = best?.two ?? parsed.candidates.find((id) => id !== one) ?? null
      joints.push({
        name: `${TITLES[KINDS.indexOf(parsed.kind)]}${parsed.number}`,
        kind: parsed.kind,
        one,
        two,
        frames: parsed.frames,
        motions: parsed.motions,
        limits: limits(segment, entry),
      })
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
    }
  }
  constrained(segment, keyframes, occurrences, root, solved)
  return { joints, solved }
}

function relative(one: number[], two: number[]) {
  const at = (m: number[], row: number, column: number) => m[column * 4 + row]
  const rotation = (row: number, column: number) =>
    [0, 1, 2].reduce((sum, k) => sum + at(two, k, row) * at(one, k, column), 0)
  const offset = (row: number) =>
    [0, 1, 2].reduce((sum, k) => sum + at(two, k, row) * (at(one, k, 3) - at(two, k, 3)), 0)
  return { rotation, offset }
}

function within(angle: number, min: number | null, max: number | null) {
  const low = min ?? (max === null ? -Math.PI : max - 2 * Math.PI)
  const turns = Math.ceil((low - angle) / (2 * Math.PI) - SAME)
  return angle + turns * 2 * Math.PI
}

export function jointRanges(joint: DesignJoint, one: number[], two: number[]) {
  const pose = relative(one, two)
  const range = (rotation: boolean): JointRange | null => {
    const motion = joint.motions.find((candidate) => candidate.rotation === rotation)
    if (!motion) return null
    const prefix = rotation ? 'Rotate' : 'Slide'
    const scale = rotation ? 1 : CM
    const limit = (name: string) => {
      const value = joint.limits.get(`${prefix}${name}`)
      return value === undefined ? null : value * scale
    }
    const [min, max] = [limit('Minimum'), limit('Maximum')]
    const [i, j] = [(motion.axis + 1) % 3, (motion.axis + 2) % 3]
    const value = rotation
      ? within(Math.atan2(pose.rotation(j, i), pose.rotation(i, i)), min, max)
      : pose.offset(motion.axis)
    return { min, max, value: Math.min(max ?? Infinity, Math.max(min ?? -Infinity, value)) }
  }
  return { rotation: range(true), translation: range(false) }
}
