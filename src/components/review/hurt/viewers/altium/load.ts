import type { FileSource, HurtFile } from '../../types'
import { readDesign, type DesignFile } from '../../pcb/load'
import type { Design } from '../../pcb/model'
import { parseProject, type AltiumProject } from './project'

export interface AltiumDesign {
  design: Design
  // The sheet of the file that was opened, when it is a schematic.
  sheet: number
  project: { file: HurtFile; documents: AltiumProject['documents'] } | null
  missing: string[]
}

const MAX_SHEETS = 64
const MAX_PROJECTS = 8

const isPcb = (path: string) => /\.pcbdoc$/i.test(path)
const isSch = (path: string) => /\.schdoc$/i.test(path)

async function readProject(source: FileSource, file: HurtFile, signal?: AbortSignal) {
  return parseProject(new TextDecoder().decode(await source.read(file.path, { signal })), file.dir)
}

function lookup(source: FileSource, path: string) {
  return source.byPath.get(path) ?? source.files.find((f) => f.path.toLowerCase() === path.toLowerCase())
}

// The project a document belongs to: a PrjPcb in its folder or one above that lists it.
async function findProject(source: FileSource, file: HurtFile, signal?: AbortSignal) {
  const candidates = source.files
    .filter((f) => f.ext === 'prjpcb' && (f.dir === '' || file.dir === f.dir || file.dir.startsWith(`${f.dir}/`)))
    .sort((a, b) => b.dir.length - a.dir.length)
    .slice(0, MAX_PROJECTS)
  for (const candidate of candidates) {
    try {
      const project = await readProject(source, candidate, signal)
      if (project.documents.some((d) => d.path.toLowerCase() === file.path.toLowerCase()))
        return { file: candidate, project }
    } catch (error) {
      if (signal?.aborted) throw error
    }
  }
  return null
}

// Everything that draws with the opened file: its project's schematics in project order and its board (the opened
// one, or the project's first), or for a document outside any project, the file itself with the schematics in its
// folder that it may place as sheets.
export async function loadAltiumDesign(
  source: FileSource,
  file: HurtFile,
  options: { signal?: AbortSignal; onProgress?: (message: string) => void } = {},
): Promise<AltiumDesign> {
  const { signal, onProgress } = options
  onProgress?.('Reading the Altium files')
  const found =
    file.ext === 'prjpcb'
      ? { file, project: await readProject(source, file, signal) }
      : await findProject(source, file, signal)

  const missing: string[] = []
  let schematics: HurtFile[] = []
  let board: HurtFile | undefined
  if (found) {
    for (const d of found.project.documents) {
      if (!isPcb(d.path) && !isSch(d.path)) continue
      const target = lookup(source, d.path)
      if (!target) missing.push(d.name.replace(/\\/g, '/'))
      else if (isSch(target.path)) schematics.push(target)
      else board ??= target
    }
    if (isPcb(file.path)) board = file
  } else if (isPcb(file.path)) board = file
  else schematics = [file, ...source.files.filter((f) => f !== file && f.dir === file.dir && f.ext === 'schdoc')]
  schematics = schematics.slice(0, MAX_SHEETS)
  const parts = [...schematics, ...(board ? [board] : [])]
  if (!parts.length)
    return {
      design: { board: null, schematic: null },
      sheet: 0,
      project: found && { file: found.file, documents: found.project.documents },
      missing,
    }

  const key = [source.id, found?.file.path ?? file.path, ...parts.map((f) => f.path)].join('|')
  const design = await readDesign(
    'altium',
    key,
    async () => {
      onProgress?.('Downloading')
      const files: DesignFile[] = await Promise.all(
        parts.map(async (f) => ({ name: f.path, bytes: await source.read(f.path, { signal }) })),
      )
      // Without a project, the first schematic is the top sheet and only the sheets it places are kept.
      if (found) files.unshift({ name: found.file.path, bytes: await source.read(found.file.path, { signal }) })
      return files
    },
    { title: (found?.file ?? file).name, signal, onProgress },
  )
  // The opened schematic's sheet, or the project's top sheet.
  const sheets = design.schematic?.sheets ?? []
  const opened = sheets.findIndex((s) => s.file === file.path)
  const sheet = Math.max(0, opened >= 0 ? opened : sheets.findIndex((s) => s.parent < 0))
  return {
    design,
    sheet,
    project: found && { file: found.file, documents: found.project.documents },
    missing,
  }
}
