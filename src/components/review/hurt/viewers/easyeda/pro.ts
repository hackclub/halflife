import { openZip } from '../../core/archive'

export type ProRecord = unknown[]

export interface ProDocument {
  docType: string
  records: ProRecord[]
}

export interface ProArchive {
  projectInfo: ProjectInfo | null
  pcbs: Map<string, ProDocument>
  schematicSheets: Map<string, ProDocument> // key: sheetUuid (folder)/sheetId
  footprints: Map<string, ProDocument>
  symbols: Map<string, ProDocument>
}

export interface ProjectInfo {
  schematics: Array<{
    uuid: string
    name: string
    sheets: Array<{ id: number | string; name: string; uuid: string }>
  }>
  pcbs: Array<{ uuid: string; name: string }>
  deviceSymbols?: Map<string, string>
  // Each device's attributes (Symbol, Footprint, Name, …), for parts that name only their device.
  devices?: Map<string, Map<string, string>>
}

export function parseProDocument(text: string): ProDocument | null {
  const lines = text.split(/\r?\n/)
  const records: ProRecord[] = []
  let docType = ''
  for (const raw of lines) {
    const line = raw.trim()
    if (!line) continue
    let record: unknown
    try {
      record = JSON.parse(line)
    } catch {
      continue
    }
    if (!Array.isArray(record) || record.length === 0) continue
    const tag = record[0]
    if (typeof tag !== 'string') continue
    if (tag === 'DOCTYPE' && typeof record[1] === 'string') {
      docType = record[1]
    }
    records.push(record as ProRecord)
  }
  if (records.length === 0) return null
  return { docType, records }
}

const PRO_TEXT_EXTENSIONS = ['.epcb', '.esch', '.efoo', '.esym']
const TEXT_DECODER = new TextDecoder('utf-8')

function isProTextEntry(name: string): boolean {
  const lower = name.toLowerCase()
  return PRO_TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

function entryBaseId(name: string): string {
  const lastSlash = name.lastIndexOf('/')
  const file = lastSlash >= 0 ? name.slice(lastSlash + 1) : name
  const dot = file.lastIndexOf('.')
  return dot >= 0 ? file.slice(0, dot) : file
}

export async function extractEasyEdaProArchive(content: ArrayBuffer): Promise<ProArchive> {
  const zip = openZip(content)

  const archive: ProArchive = {
    projectInfo: null,
    pcbs: new Map(),
    schematicSheets: new Map(),
    footprints: new Map(),
    symbols: new Map(),
  }

  for (const entry of zip.entries) {
    if (entry.dir) continue
    const lower = entry.name.toLowerCase()
    try {
      if (lower.endsWith('project.json')) {
        const data = await zip.read(entry)
        const text = TEXT_DECODER.decode(data)
        archive.projectInfo = parseProjectInfo(text)
      } else if (isProTextEntry(entry.name)) {
        const data = await zip.read(entry)
        const text = TEXT_DECODER.decode(data)
        const doc = parseProDocument(text)
        if (!doc) continue
        if (lower.endsWith('.epcb')) {
          archive.pcbs.set(entryBaseId(entry.name), doc)
        } else if (lower.endsWith('.esch')) {
          // .esch lives at SHEET/{schematicUuid}/{sheetId}.esch
          const key = sheetKey(entry.name)
          archive.schematicSheets.set(key, doc)
        } else if (lower.endsWith('.efoo')) {
          archive.footprints.set(entryBaseId(entry.name), doc)
        } else if (lower.endsWith('.esym')) {
          archive.symbols.set(entryBaseId(entry.name), doc)
        }
      }
    } catch {}
  }

  return archive
}

function sheetKey(entryName: string): string {
  // For SHEET/{schUuid}/{sheetId}.esch we want "{schUuid}/{sheetId}".
  const parts = entryName.split('/')
  if (parts.length >= 2) {
    const file = parts[parts.length - 1]
    const sheetId = file.replace(/\.esch$/i, '')
    const schUuid = parts[parts.length - 2]
    return `${schUuid}/${sheetId}`
  }
  return entryBaseId(entryName)
}

function parseProjectInfo(text: string): ProjectInfo | null {
  try {
    const value = JSON.parse(text) as unknown
    if (!value || typeof value !== 'object') return null
    const record = value as Record<string, unknown>
    const schematicsRaw = (record.schematics as Record<string, unknown> | undefined) ?? undefined
    const pcbsRaw = (record.pcbs as Record<string, unknown> | undefined) ?? undefined

    const schematics: ProjectInfo['schematics'] = []
    if (schematicsRaw && typeof schematicsRaw === 'object') {
      for (const [uuid, rawEntry] of Object.entries(schematicsRaw)) {
        if (!rawEntry || typeof rawEntry !== 'object') continue
        const entry = rawEntry as Record<string, unknown>
        const name = typeof entry.name === 'string' ? entry.name : uuid
        const sheets: ProjectInfo['schematics'][number]['sheets'] = []
        if (Array.isArray(entry.sheets)) {
          for (const sheet of entry.sheets) {
            if (!sheet || typeof sheet !== 'object') continue
            const s = sheet as Record<string, unknown>
            sheets.push({
              id: typeof s.id === 'number' || typeof s.id === 'string' ? s.id : '',
              name: typeof s.name === 'string' ? s.name : String(s.id ?? ''),
              uuid: typeof s.uuid === 'string' ? s.uuid : '',
            })
          }
        }
        schematics.push({ uuid, name, sheets })
      }
    }

    const pcbs: ProjectInfo['pcbs'] = []
    if (pcbsRaw && typeof pcbsRaw === 'object') {
      for (const [uuid, entry] of Object.entries(pcbsRaw)) {
        const title =
          (entry as { title?: unknown; name?: unknown } | null)?.title ?? (entry as { name?: unknown })?.name
        pcbs.push({ uuid, name: typeof entry === 'string' ? entry : typeof title === 'string' && title ? title : uuid })
      }
    }

    const deviceSymbols = new Map<string, string>()
    const devices = new Map<string, Map<string, string>>()
    if (record.devices && typeof record.devices === 'object') {
      for (const [uuid, device] of Object.entries(record.devices as Record<string, unknown>)) {
        const attributes = (device as { attributes?: unknown } | null)?.attributes
        if (!attributes || typeof attributes !== 'object') continue
        const map = new Map<string, string>()
        for (const [key, value] of Object.entries(attributes)) if (typeof value === 'string') map.set(key, value)
        devices.set(uuid, map)
        const symbol = map.get('Symbol')
        if (symbol) deviceSymbols.set(uuid, symbol)
      }
    }

    return { schematics, pcbs, deviceSymbols, devices }
  } catch {
    return null
  }
}
