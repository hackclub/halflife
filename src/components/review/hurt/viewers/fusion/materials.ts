import type { PartLook } from '../model/analyze'
import type { ProteinAsset } from './protein'

export type Finish = Pick<PartLook, 'appearance' | 'opacity' | 'metalness' | 'roughness'>

const NOT_APPEARANCE = /^(Structural|Thermal|PhysMat)/
const PHYSICAL = 'PhysMatSchema'

export function finishOf(assets: Map<string, ProteinAsset>, id: string | null | undefined): Finish | null {
  const asset = id ? assets.get(id) : undefined
  if (!asset || NOT_APPEARANCE.test(asset.schema)) return null
  return {
    appearance: asset.name,
    opacity: asset.opacity,
    metalness: asset.metal === null ? null : Number(asset.metal),
    roughness: asset.roughness,
  }
}

export function physicalOf(assets: Map<string, ProteinAsset>, id: string | null | undefined) {
  const asset = id ? assets.get(id) : undefined
  if (!asset || asset.schema !== PHYSICAL) return null
  const linked = asset.links.flatMap((link) => {
    const found = assets.get(link)
    return found ? [{ link, found }] : []
  })
  return {
    material: asset.name,
    density: linked.find(({ found }) => found.density !== null)?.found.density ?? null,
    appearance: linked.find(({ found }) => !NOT_APPEARANCE.test(found.schema))?.link ?? null,
  }
}

export function dressed(material: ReturnType<typeof physicalOf>, finish: Finish | null): PartLook | null {
  if (!material && !finish) return null
  return {
    material: material?.material ?? null,
    density: material?.density ?? null,
    appearance: finish?.appearance ?? null,
    opacity: finish?.opacity ?? null,
    metalness: finish?.metalness ?? null,
    roughness: finish?.roughness ?? null,
  }
}
