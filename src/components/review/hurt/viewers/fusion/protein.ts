import { isZip, openZip } from '../../core/archive'

const INSTANCES = /AssetData\/InstanceProperties\.bin$/
const DEFINITIONS = 'DefinitionIteratorProperties.bin'
const PAGE_HEADER = 16
const RECORD_HEADER = 8
const ASSET_START = 1
const ASSET_ID = 36
const MAX_STRING = 4096
const FALLBACK_SCHEMA = 'GenericSchema'
const GENERIC_LAYOUT = 41
const GENERIC_MODERN = 2
const GENERIC_COLOUR = [108, 112]
const GENERIC_TEXTURE = 10
const PRISM_TEXTURE = 32
const COLOUR_AT: Record<string, number> = {
  PrismOpaqueSchema: 8,
  PrismMetalSchema: 8,
  PrismLayeredSchema: 62,
  PrismTransparentSchema: 121,
}

const GENERIC_DATA = 298
const GENERIC_METAL = 166
const GENERIC_TRANSPARENCY = 281
const GENERIC_FLAGS = [69, 102, 111, 144, 165, 183, 192, 217, 227, 268, 289]
const METAL_SCHEMA = 'PrismMetalSchema'
const PRISM = /^Prism/
const SWATCH = 'Swatch'
const ROUGHNESS_BEFORE_SWATCH = 13
const URN_BEFORE_SWATCH = 5
const STRUCTURAL = /^Structural/
const UNIT_FLOATS_AT = 16
const UNIT_FLOAT = 12
const UNIT_KIND = 16
const DENSITY_UNIT = 1
const MAX_UNIT_FLOATS = 4
const MIN_DENSITY = 10
const MAX_DENSITY = 25_000
const KG_PER_G_CM3 = 1000
const PRECISION = 1000
const PHYSICAL = 'PhysMatSchema'
const GUID_TEXT = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/
const MAX_NAME = 48
const LIBRARY_KEY = /^[A-Za-z]+(?:[-_][A-Za-z]+)*[-_]\d+[A-Za-z]?$/

const latin1 = new TextDecoder('latin1')

export interface ProteinAsset {
  schema: string
  name: string | null
  metal: boolean | null
  roughness: number | null
  opacity: number | null
  density: number | null
  links: string[]
}

function assets(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const size = data.length >= PAGE_HEADER ? view.getUint32(0, true) : 0
  const out: Uint8Array[][] = []
  if (size <= RECORD_HEADER) return []
  for (let at = PAGE_HEADER; at + RECORD_HEADER <= data.length; at += size) {
    const length = view.getUint16(at + 4, true)
    if (view.getUint16(at + 6, true) & ASSET_START || out.length === 0) out.push([])
    out[out.length - 1].push(data.subarray(at + RECORD_HEADER, Math.min(at + RECORD_HEADER + length, data.length)))
  }
  return out.map((parts) => {
    const asset = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
    let at = 0
    for (const part of parts) {
      asset.set(part, at)
      at += part.length
    }
    return asset
  })
}

function colour(asset: Uint8Array) {
  const view = new DataView(asset.buffer, asset.byteOffset, asset.byteLength)
  let at = 0
  const text = () => {
    if (at + 4 > asset.length) return null
    const length = view.getUint32(at, true)
    if (length > MAX_STRING || at + 4 + length > asset.length) return null
    const value = latin1.decode(asset.subarray(at + 4, at + 4 + length))
    at += 4 + length
    return value
  }
  const [schema, id, , base] = [text(), text(), text(), text()]
  const offset = schema === FALLBACK_SCHEMA ? genericOffset(asset, at) : schema === null ? undefined : COLOUR_AT[schema]
  if (!id || base === null || offset === undefined || at + offset + PRISM_TEXTURE + 3 > asset.length) return null
  const flags = asset.subarray(at + offset + PRISM_TEXTURE, at + offset + PRISM_TEXTURE + 3)
  if (schema !== FALLBACK_SCHEMA && flags.every((flag) => flag === 1)) return null
  const rgb = [0, 1, 2].map((k) => view.getFloat64(at + offset + k * 8, true))
  return rgb.every((v) => v >= 0 && v <= 1)
    ? { id: id.slice(0, ASSET_ID).toUpperCase(), rgb, fallback: schema === FALLBACK_SCHEMA }
    : null
}

function genericOffset(asset: Uint8Array, at: number) {
  const offset = GENERIC_COLOUR[Number(asset[at + GENERIC_LAYOUT] === GENERIC_MODERN)]
  return asset[at + offset - GENERIC_TEXTURE] === 0 ? offset : undefined
}

function reader(data: Uint8Array, at = 0) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  return {
    get at() {
      return at
    },
    skip(bytes: number) {
      at += bytes
    },
    count() {
      if (at + 4 > data.length) return null
      at += 4
      return view.getUint32(at - 4, true)
    },
    text() {
      if (at + 4 > data.length) return null
      const length = view.getUint32(at, true)
      if (length > MAX_STRING || at + 4 + length > data.length) return null
      const value = latin1.decode(data.subarray(at + 4, at + 4 + length))
      at += 4 + length
      return value
    },
  }
}

function header(asset: Uint8Array) {
  const read = reader(asset)
  const [schema, id, , base] = [read.text(), read.text(), read.text(), read.text()]
  return schema && id && base !== null ? { schema, id: id.slice(0, ASSET_ID).toUpperCase(), at: read.at } : null
}

function displayName(definition: Uint8Array) {
  const read = reader(definition)
  const schema = read.text()
  read.skip(1)
  const name = read.text()
  read.text()
  const categories = read.count()
  if (schema === null || name === null || categories === null || categories > MAX_STRING) return { schema, name: null }
  for (let i = 0; i < categories; i++) if (read.text() === null) return { schema, name: null }
  const description = read.text()
  if (name && !LIBRARY_KEY.test(name)) return { schema, name }
  const named = description && description.length <= MAX_NAME && !description.endsWith('.')
  return { schema, name: named ? description : null }
}

function unit(value: number) {
  return value >= 0 && value <= 1 ? value : null
}

function prismRoughness(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (let at = data.length - SWATCH.length - 4; at >= ROUGHNESS_BEFORE_SWATCH; at--) {
    const length = view.getUint32(at, true)
    if (length < SWATCH.length || length > MAX_STRING || at + 4 + length > data.length) continue
    if (latin1.decode(data.subarray(at + 4, at + 4 + SWATCH.length)) !== SWATCH) continue
    if (data[at - URN_BEFORE_SWATCH] !== 0 || view.getUint32(at - 4, true) !== 0) return null
    return unit(view.getFloat64(at - ROUGHNESS_BEFORE_SWATCH, true))
  }
  return null
}

function genericLook(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  if (data.length < GENERIC_DATA || data[GENERIC_LAYOUT] !== GENERIC_MODERN) return null
  if (GENERIC_FLAGS.some((at) => data[at] !== 0) || data[GENERIC_METAL] > 1) return null
  const transparency = unit(view.getFloat64(GENERIC_TRANSPARENCY, true))
  return { metal: data[GENERIC_METAL] === 1, opacity: transparency === null ? null : 1 - transparency }
}

function density(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  for (let i = 0, at = UNIT_FLOATS_AT; i < MAX_UNIT_FLOATS && at + UNIT_FLOAT <= data.length; i++, at += UNIT_FLOAT) {
    if (data[at] !== 1 || data[at + 1] !== UNIT_KIND || data[at + 3] !== 0) return null
    if (data[at + 2] !== DENSITY_UNIT) continue
    const value = view.getFloat64(at + 4, true)
    return value >= MIN_DENSITY && value <= MAX_DENSITY
      ? Math.round(value * PRECISION) / PRECISION / KG_PER_G_CM3
      : null
  }
  return null
}

function links(data: Uint8Array) {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const found: string[] = []
  for (let at = 0; at + 4 + ASSET_ID <= data.length; at++) {
    if (view.getUint32(at, true) !== ASSET_ID) continue
    const value = latin1.decode(data.subarray(at + 4, at + 4 + ASSET_ID))
    if (!GUID_TEXT.test(value)) continue
    found.push(value.toUpperCase())
    at += 3 + ASSET_ID
  }
  return found
}

function merge(into: Map<string, ProteinAsset>, id: string, found: ProteinAsset) {
  const known = into.get(id)
  if (!known) return void into.set(id, found)
  const prism = PRISM.test(found.schema) && !PRISM.test(known.schema)
  const [first, second] = prism ? [found, known] : [known, found]
  into.set(id, {
    schema: first.schema,
    name: first.name ?? second.name,
    metal: first.metal ?? second.metal,
    roughness: first.roughness ?? second.roughness,
    opacity: first.opacity ?? second.opacity,
    density: first.density ?? second.density,
    links: first.links.length ? first.links : second.links,
  })
}

function describeAsset(asset: Uint8Array, name: string | null): (ProteinAsset & { id: string }) | null {
  const head = header(asset)
  if (!head) return null
  const data = asset.subarray(head.at)
  const { schema, id } = head
  const generic = schema === FALLBACK_SCHEMA ? genericLook(data) : null
  return {
    id,
    schema,
    name: schema === FALLBACK_SCHEMA ? null : name,
    metal: PRISM.test(schema) ? schema === METAL_SCHEMA : (generic?.metal ?? null),
    roughness: PRISM.test(schema) ? prismRoughness(data) : null,
    opacity: generic?.opacity ?? null,
    density: STRUCTURAL.test(schema) ? density(data) : null,
    links: schema === PHYSICAL ? links(data) : [],
  }
}

export async function readProteinAssets(bytes: Uint8Array) {
  const colours = new Map<string, number[]>()
  const described = new Map<string, ProteinAsset>()
  if (!isZip(bytes)) return { colours, assets: described }
  const archive = openZip(bytes.slice().buffer as ArrayBuffer)
  for (const entry of archive.entries.filter((e) => INSTANCES.test(e.name))) {
    const definitions = archive.entries.find((e) => e.name === entry.name.replace(/[^/]+$/, DEFINITIONS))
    const names = definitions ? assets(await archive.read(definitions)).map(displayName) : []
    assets(await archive.read(entry)).forEach((asset, i) => {
      const found = colour(asset)
      if (found && !(found.fallback && colours.has(found.id))) colours.set(found.id, found.rgb)
      const head = header(asset)
      const name = head && names[i]?.schema === head.schema ? names[i].name : null
      const info = describeAsset(asset, name)
      if (info) {
        const { id, ...rest } = info
        merge(described, id, rest)
      }
    })
  }
  return { colours, assets: described }
}

export async function readProtein(bytes: Uint8Array) {
  return (await readProteinAssets(bytes)).colours
}
