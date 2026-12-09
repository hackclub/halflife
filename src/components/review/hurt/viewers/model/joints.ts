import * as THREE from 'three'
import type { ModelJoint, ModelNode } from './analyze'

export interface JointDrive {
  rotation?: number
  translation?: number
}

export const JOINT_KINDS: Record<ModelJoint['kind'], string> = {
  rigid: 'Rigid',
  revolute: 'Revolute',
  slider: 'Slider',
  cylindrical: 'Cylindrical',
  'pin-slot': 'Pin-slot',
  planar: 'Planar',
  ball: 'Ball',
}

const TURNING = new Set<ModelJoint['kind']>(['revolute', 'cylindrical', 'pin-slot', 'planar', 'ball'])
const SLIDING = new Set<ModelJoint['kind']>(['slider', 'cylindrical', 'pin-slot'])

export function turns(joint: ModelJoint) {
  return TURNING.has(joint.kind) && !!joint.axis
}

export function slides(joint: ModelJoint) {
  return SLIDING.has(joint.kind) && !!slideAxis(joint)
}

function slideAxis(joint: ModelJoint) {
  return joint.kind === 'pin-slot' ? (joint.slide ?? null) : joint.axis
}

export function rotationRange(joint: ModelJoint) {
  const value = joint.rotation?.value ?? 0
  return {
    min: joint.rotation?.min ?? value - Math.PI,
    max: joint.rotation?.max ?? value + Math.PI,
    value,
  }
}

export function translationRange(joint: ModelJoint, size: number) {
  const value = joint.translation?.value ?? 0
  return {
    min: joint.translation?.min ?? value - size / 2,
    max: joint.translation?.max ?? value + size / 2,
    value,
  }
}

export function carried(joints: ModelJoint[], index: number) {
  const joint = joints[index]
  const fixed = new Set(joint.fixed)
  const spread = (rigidOnly: boolean) => {
    const set = new Set(joint.moving.filter((part) => !fixed.has(part)))
    let loop = false
    for (let grew = true; grew; ) {
      grew = false
      joints.forEach((other, i) => {
        if (i === index || other.suppressed || (rigidOnly && other.kind !== 'rigid')) return
        for (const [from, to] of [
          [other.moving, other.fixed],
          [other.fixed, other.moving],
        ]) {
          if (to.length === 0 || !from.some((part) => set.has(part))) continue
          if (to.some((part) => fixed.has(part))) {
            loop = true
            continue
          }
          for (const part of to)
            if (!set.has(part)) {
              set.add(part)
              grew = true
            }
        }
      })
    }
    return { set, loop }
  }
  const all = spread(false)
  return [...(all.loop ? spread(true).set : all.set)]
}

function motion(joint: ModelJoint, drive: JointDrive) {
  const matrix = new THREE.Matrix4()
  const origin = new THREE.Vector3().fromArray(joint.origin)
  const slide = slideAxis(joint)
  const along = drive.translation === undefined ? 0 : drive.translation - (joint.translation?.value ?? 0)
  if (along && slide && slides(joint))
    matrix.makeTranslation(new THREE.Vector3().fromArray(slide).normalize().multiplyScalar(along))
  const angle = drive.rotation === undefined ? 0 : drive.rotation - (joint.rotation?.value ?? 0)
  if (angle && joint.axis && turns(joint)) {
    const axis = new THREE.Vector3().fromArray(joint.axis).normalize()
    matrix
      .multiply(new THREE.Matrix4().makeTranslation(origin))
      .multiply(new THREE.Matrix4().makeRotationAxis(axis, angle))
      .multiply(new THREE.Matrix4().makeTranslation(origin.clone().negate()))
  }
  return matrix
}

export function jointPoses(joints: ModelJoint[], drives: Map<number, JointDrive>) {
  const order = [...drives.keys()]
    .map((index) => ({ index, parts: carried(joints, index) }))
    .sort((a, b) => a.parts.length - b.parts.length)
  const poses = new Map<number, THREE.Matrix4>()
  for (const { index, parts } of order) {
    const step = motion(joints[index], drives.get(index)!)
    for (const part of parts) poses.set(part, step.clone().multiply(poses.get(part) ?? new THREE.Matrix4()))
  }
  return poses
}

export function sideName(root: ModelNode, parts: number[], partName: (part: number) => string) {
  if (parts.length === 0) return 'Origin'
  if (parts.length === 1) return partName(parts[0])
  const wanted = new Set(parts)
  let best: { name: string; depth: number } | null = null
  const visit = (node: ModelNode, depth: number): Set<number> => {
    const all = new Set(node.parts)
    for (const child of node.children) for (const part of visit(child, depth + 1)) all.add(part)
    if (node.name && (!best || depth > best.depth) && [...wanted].every((part) => all.has(part)))
      best = { name: node.name, depth }
    return all
  }
  visit(root, 0)
  return (best as { name: string } | null)?.name ?? `${parts.length} parts`
}

export function drivable(joint: ModelJoint) {
  return !joint.suppressed && (turns(joint) || slides(joint))
}

export function jointOf(joints: ModelJoint[], part: number) {
  let best: { index: number; size: number } | null = null
  joints.forEach((joint, index) => {
    if (!drivable(joint)) return
    const parts = carried(joints, index)
    if (parts.includes(part) && (!best || parts.length < best.size)) best = { index, size: parts.length }
  })
  return (best as { index: number } | null)?.index ?? null
}

const NEAR_PARALLEL = 0.08

export function startDrag(
  joint: ModelJoint,
  frame: THREE.Matrix4 | undefined,
  ray: THREE.Ray,
  drive: JointDrive | undefined,
  size: number,
  slide: boolean,
) {
  const origin = new THREE.Vector3().fromArray(joint.origin)
  if (frame) origin.applyMatrix4(frame)
  const direction = (values: number[]) => {
    const axis = new THREE.Vector3().fromArray(values)
    if (frame) axis.transformDirection(frame)
    return axis.normalize()
  }
  const along = slideAxis(joint)
  if (slides(joint) && along && (slide || !turns(joint))) {
    const axis = direction(along)
    const range = translationRange(joint, size)
    const base = drive?.translation ?? range.value
    const at = (current: THREE.Ray) => {
      const point = new THREE.Vector3()
      current.distanceSqToSegment(
        origin.clone().addScaledVector(axis, -size * 10),
        origin.clone().addScaledVector(axis, size * 10),
        undefined,
        point,
      )
      return point.sub(origin).dot(axis)
    }
    const start = at(ray)
    return (current: THREE.Ray): JointDrive => ({
      ...drive,
      translation: THREE.MathUtils.clamp(base + at(current) - start, range.min, range.max),
    })
  }
  if (!turns(joint) || !joint.axis) return null
  const axis = direction(joint.axis)
  const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(axis, origin)
  const toward = (current: THREE.Ray) => {
    if (Math.abs(current.direction.dot(axis)) < NEAR_PARALLEL) return null
    const point = current.intersectPlane(plane, new THREE.Vector3())
    return point && point.sub(origin).lengthSq() > 0 ? point : null
  }
  let previous = toward(ray)
  if (!previous) return null
  const limits = joint.rotation
  let value = drive?.rotation ?? limits?.value ?? 0
  return (current: THREE.Ray): JointDrive | null => {
    const next = toward(current)
    if (!next || !previous) return null
    const turn = Math.atan2(previous.clone().cross(next).dot(axis), previous.dot(next))
    previous = next
    value = THREE.MathUtils.clamp(value + turn, limits?.min ?? -Infinity, limits?.max ?? Infinity)
    return { ...drive, rotation: value }
  }
}
