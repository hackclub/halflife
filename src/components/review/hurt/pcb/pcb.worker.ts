import { extractKiCad } from '../vendor/kicanvas-extract.js'
import { serveWorker, transferablesOf } from '../core/workers'
import { fillSheetNets } from './sheetNets'
import { isLegacyLibrary, isLegacySchematic, readLegacySchematic } from './formats/kicadLegacy'
import { connect } from './connect'
import type { Board, Design } from './model'
import { readGerbers } from './formats/gerber'
import { readEagle } from './formats/eagle'
import { readAltium } from './formats/altium'
import { readEasyEda } from './formats/easyeda'
import { readLibrePcb } from './formats/librepcb'
import { readFritzing } from '../viewers/fritzing/design'

type Files = { name: string; bytes?: ArrayBuffer; text?: string }[]

const decoder = new TextDecoder()

function binaryOf(files: Files) {
  return files.map(({ name, bytes, text }) => ({
    name,
    bytes: bytes ?? (new TextEncoder().encode(text ?? '').buffer as ArrayBuffer),
  }))
}

function done(design: Design) {
  if (design.schematic) fillSheetNets(design.schematic)
  return { result: design, transfer: transferablesOf(design) }
}

serveWorker({
  kicad: async ({ files, title }, progress) => {
    progress('Reading the KiCad files')
    const sources = (files as Files).map(({ name, bytes, text }) => ({ name, text: text ?? decoder.decode(bytes) }))
    const legacy = sources.filter((s) => isLegacySchematic(s.text) || isLegacyLibrary(s.text))
    const modern = sources.filter((s) => !legacy.includes(s))
    const design = modern.length ? await extractKiCad(modern) : { board: null, schematic: null }
    if (!design.schematic && legacy.some((s) => isLegacySchematic(s.text)))
      design.schematic = readLegacySchematic(
        legacy,
        (title as string | undefined) ?? design.board?.title ?? 'Schematic',
      )
    return done(design)
  },
  gerber: async ({ files, title }, progress) => {
    progress('Reading the Gerber files')
    return done({ board: readGerbers(binaryOf(files as Files), title as string), schematic: null })
  },
  eagle: async ({ files }, progress) => {
    progress('Reading the Eagle files')
    const sources = (files as Files).map(({ name, bytes, text }) => ({ name, text: text ?? decoder.decode(bytes) }))
    return done(readEagle(sources))
  },
  altium: async ({ files, title }, progress) => {
    progress('Reading the Altium files')
    try {
      return done(readAltium(binaryOf(files as Files), title as string))
    } catch (error) {
      if (error instanceof Error && error.constructor === Error) throw error
      throw new Error('This Altium file is damaged or uses a layout the viewer does not know.')
    }
  },
  easyeda: async ({ files }, progress) => done(await readEasyEda(binaryOf(files as Files), progress)),
  librepcb: async ({ files, title, board }, progress) => {
    progress('Reading the LibrePCB project')
    const sources = (files as Files).map(({ name, bytes, text }) => ({ name, text: text ?? decoder.decode(bytes) }))
    return done(readLibrePcb(sources, title as string, board as string | undefined))
  },
  fritzing: async ({ files, title }, progress) => {
    progress('Reading the Fritzing sketch')
    const [file] = files as Files
    const scenes = JSON.parse(file?.text ?? decoder.decode(file?.bytes))
    return done(readFritzing(scenes, title as string))
  },
  connect: async ({ board }, progress) => {
    progress('Working out what is connected')
    const result = connect(board as Board)
    return { result, transfer: transferablesOf(result) }
  },
})
