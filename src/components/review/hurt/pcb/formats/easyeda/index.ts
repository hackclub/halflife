import { isZip } from '../../../core/archive'
import { plural } from '../../../core/format'
import { readEasyEdaExtra, type Preview } from '../../../viewers/easyeda/easyedaExtra'
import { extractPrimaryEasyEdaArchiveJsonDocument, tryParseJsonContent } from '../../../viewers/easyeda/inspect'
import {
  extractEasyEdaProArchive,
  parseProDocument,
  type ProArchive,
  type ProDocument,
} from '../../../viewers/easyeda/pro'
import { emptyBounds, hasArea, shapeBounds, type Board, type Design, type Sheet } from '../../model'
import { readProBoard, readProSheet } from './pro'
import { listStdDocuments, readStdBoard, readStdSheet } from './std'

export type { Preview }

// Every board in the file (PCBs, or the footprints of a library) and every schematic page, plus the pictures EasyEDA
// saved of pages that cannot be drawn. `board` is the first of `boards`.
export interface EasyEdaDesign extends Design {
  boards: { label: string; board: Board }[]
  previews: Preview[]
  summary: string
  // A file that holds no EasyEDA document: an ordinary archive, or JSON shown as text.
  fallback?: { kind: 'archive' } | { kind: 'text'; label: string; text: string }
}

type Files = { name: string; bytes: ArrayBuffer }[]

const EMPTY_ARCHIVE: ProArchive = {
  projectInfo: null,
  pcbs: new Map(),
  schematicSheets: new Map(),
  footprints: new Map(),
  symbols: new Map(),
}
const PREVIEW_TEXT = 20000

function extOf(name: string) {
  return /\.([^./]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
}

function hasDrawing(board: Board) {
  return board.items.length + board.holes.length > 0
}

function design(
  title: string,
  boards: EasyEdaDesign['boards'],
  sheets: Sheet[],
  previews: Preview[],
  summary: string,
): EasyEdaDesign {
  const drawn = sheets.filter((s) => s.shapes.length > 0)
  if (!boards.length && !drawn.length && !previews.length)
    throw new Error('This EasyEDA file has nothing the viewer can draw.')
  return {
    board: boards[0]?.board ?? null,
    schematic: drawn.length ? { title, sheets: drawn, nets: [], notes: [] } : null,
    boards,
    previews,
    summary,
  }
}

function proDesign(archive: ProArchive, title: string, previews: Preview[]): EasyEdaDesign {
  const boards: EasyEdaDesign['boards'] = []
  const pcbOrder = [
    ...(archive.projectInfo?.pcbs.map((p) => p.uuid).filter((id) => archive.pcbs.has(id)) ?? []),
    ...archive.pcbs.keys(),
  ]
  for (const id of new Set(pcbOrder)) {
    const name = archive.projectInfo?.pcbs.find((p) => p.uuid === id)?.name ?? id
    const board = readProBoard(archive, archive.pcbs.get(id)!, id, name)
    if (hasDrawing(board)) boards.push({ label: name, board })
  }
  const schematics = archive.projectInfo?.schematics ?? []
  const ordered: string[] = []
  for (const schematic of schematics)
    for (const sheet of schematic.sheets) {
      const key = `${schematic.uuid}/${sheet.id}`
      const byUuid = `${schematic.uuid}/${sheet.uuid}`
      if (archive.schematicSheets.has(key)) ordered.push(key)
      else if (archive.schematicSheets.has(byUuid)) ordered.push(byUuid)
    }
  for (const key of archive.schematicSheets.keys()) if (!ordered.includes(key)) ordered.push(key)
  const named = new Set(ordered.map((k) => k.split('/')[0])).size > 1
  const sheets = ordered.map((key) => {
    const [uuid, sheetId] = key.split('/')
    const schematic = schematics.find((s) => s.uuid === uuid)
    const info = schematic?.sheets.find((s) => String(s.id) === sheetId || s.uuid === sheetId)
    const name = info?.name ?? key
    return readProSheet(
      archive,
      archive.schematicSheets.get(key)!,
      named && schematic ? `${schematic.name} · ${name}` : name,
      key,
    )
  })
  // The viewer counts the sheets and describes the board on show, so only what it does not say is listed here.
  const summary = [
    boards.length > 1 ? plural(boards.length, 'PCB') : '',
    previews.length ? plural(previews.length, 'preview') : '',
  ]
    .filter(Boolean)
    .join(' · ')
  return design(title, boards, sheets, previews, summary)
}

function library(
  archive: ProArchive,
  items: { footprints: { key: string; name: string }[]; symbols: { key: string; name: string }[] },
  title: string,
  summary: string,
) {
  const boards = items.footprints.flatMap(({ key, name }) => {
    const board = readProBoard(archive, archive.footprints.get(key)!, key, name)
    // A footprint's edge lines (an edge connector's, say) are not a board outline, so the view fits everything.
    const bounds = emptyBounds()
    for (const item of board.items) shapeBounds(item.shape, bounds)
    if (hasArea(bounds)) board.bounds = bounds
    return hasDrawing(board) ? [{ label: `Footprint · ${name}`, board }] : []
  })
  const sheets = items.symbols.map(({ key, name }) => {
    const placed: ProDocument = {
      docType: 'SCH',
      records: [
        ['COMPONENT', 'symbol', '', 0, 0, 0, 0],
        ['ATTR', 'symbol-ref', 'symbol', 'Symbol', key, 0, 0],
      ],
    }
    return readProSheet(
      { ...archive, symbols: new Map([[key, archive.symbols.get(key)!]]) },
      placed,
      name,
      `symbol:${key}`,
    )
  })
  return design(title, boards, sheets, [], summary)
}

function stdDesign(value: unknown, name: string, text: string): EasyEdaDesign {
  const documents = listStdDocuments(value, name)
  if (!documents.length)
    return {
      board: null,
      schematic: null,
      boards: [],
      previews: [],
      summary: '',
      fallback: {
        kind: 'text',
        label: 'EasyEDA document',
        text: text.length > PREVIEW_TEXT ? `${text.slice(0, PREVIEW_TEXT)}\n…` : text,
      },
    }
  const boards = documents
    .filter((d) => d.kind === 'pcb')
    .map((d) => ({ label: d.label, board: readStdBoard(d.record, d.label) }))
    .filter((d) => hasDrawing(d.board))
  const sheets = documents
    .filter((d) => d.kind === 'schematic')
    .map((d, i) => readStdSheet(d.record, d.label, `sheet:${i}`))
  // One board or one sheet says enough about itself in the viewer's own summary.
  const summary =
    boards.length + sheets.length > 1
      ? [plural(boards.length, 'PCB'), plural(sheets.length, 'sheet')].filter((p) => !p.startsWith('0 ')).join(' · ')
      : ''
  return design(name.replace(/\.[^.]+$/, ''), boards, sheets, [], summary)
}

// The nearest EasyEDA Pro project, for a lone board or sheet whose footprints and symbols live in the project.
async function projectLibrary(files: Files): Promise<ProArchive> {
  for (const { name, bytes } of files) {
    try {
      const archive =
        (await readEasyEdaExtra(bytes, extOf(name), name))?.archive ??
        (isZip(new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength))) ? await extractEasyEdaProArchive(bytes) : null)
      if (archive && (archive.symbols.size > 0 || archive.footprints.size > 0)) return archive
    } catch {
      continue
    }
  }
  return EMPTY_ARCHIVE
}

export async function readEasyEda(files: Files, progress: (message: string) => void): Promise<EasyEdaDesign> {
  const [main, ...rest] = files
  if (!main) throw new Error('This file is empty.')
  const { name, bytes } = main
  const ext = extOf(name)
  const title = name.replace(/\.[^.]+$/, '')
  progress('Reading the EasyEDA project')
  const extra = await readEasyEdaExtra(bytes, ext, name)
  if (extra) {
    progress('Drawing the EasyEDA project')
    if (extra.library) return library(extra.archive, extra.library, title, extra.summary)
    return proDesign(extra.archive, title, extra.previews)
  }
  if (isZip(new Uint8Array(bytes, 0, Math.min(4, bytes.byteLength)))) {
    const archive = await extractEasyEdaProArchive(bytes)
    if (archive.pcbs.size > 0 || archive.schematicSheets.size > 0) {
      progress('Drawing the EasyEDA project')
      return proDesign(archive, title, [])
    }
    const json = await extractPrimaryEasyEdaArchiveJsonDocument(bytes)
    if (!json)
      return { board: null, schematic: null, boards: [], previews: [], summary: '', fallback: { kind: 'archive' } }
    return stdDesign(json.value, json.name, json.text)
  }
  const parsed = tryParseJsonContent(bytes)
  if (parsed) return stdDesign(parsed.value, name, parsed.text)
  const doc = parseProDocument(new TextDecoder().decode(bytes))
  if (!doc) throw new Error('This file is not an EasyEDA document the viewer can read.')
  progress('Reading parts from the EasyEDA project')
  const archive = await projectLibrary(rest)
  const pcb = ext === 'epcb' || /^pcb$/i.test(doc.docType) || /FOOTPRINT/i.test(doc.docType)
  return pcb
    ? design(title, [{ label: name, board: readProBoard(archive, doc, title, name) }], [], [], '')
    : design(title, [], [readProSheet(archive, doc, name, name)], [], '')
}
