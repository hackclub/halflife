import type { FileSource, HurtFile } from '../../types'
import { archiveSource } from '../../core/source'
import { readDesign, type DesignFile } from '../../pcb/load'

// Bumped when the reader changes what it makes of a file, so designs cached by an older one are read again.
const READER = 2
import type { Design } from '../../pcb/model'

export interface LibrePcbOpened {
  design: Design
  kind: 'project' | 'symbol' | 'package'
  // Each board.lp in the project, relative to its root, and the one read into the design.
  boards: string[]
  board: string | null
  // The file that was opened, relative to the project's root, when it is a board or a schematic.
  entry: string | null
}

interface LoadOptions {
  signal?: AbortSignal
  onProgress?: (fraction: number | null, message: string) => void
  board?: string | null
}

const MAX_BYTES = 64 * 1024 * 1024
const MAX_FILES = 6000
const PARALLEL = 8
const PROJECT_FILE = /^(boards|schematics|circuit|project|library)\/.+\.lp$/
const BOARD_FILE = /^boards\/[^/]+\/board\.lp$/
const PROJECT_ROOT = /^\s*\(librepcb_(board|schematic)\s/
const ELEMENT_ROOT = /^\s*\(librepcb_(symbol|package)\s/

async function readProject(source: FileSource, root: string, options: LoadOptions): Promise<DesignFile[]> {
  const wanted = source.files
    .filter((f) => f.path.startsWith(root) && PROJECT_FILE.test(f.path.slice(root.length)))
    .slice(0, MAX_FILES)
  const total = wanted.reduce((sum, f) => sum + f.size, 0)
  if (total > MAX_BYTES) throw new Error('This LibrePCB project is too large to draw in the browser.')
  const files: DesignFile[] = []
  let next = 0
  let done = 0
  const pull = async () => {
    while (next < wanted.length) {
      const file = wanted[next++]
      files.push({
        name: file.path.slice(root.length),
        bytes: await source.read(file.path, { signal: options.signal }),
      })
      options.onProgress?.(++done / wanted.length, 'Downloading the project')
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, pull))
  return files
}

// The project's boards in the order boards/boards.lp lists them, then any it doesn't.
async function boardsOf(source: FileSource, root: string, signal?: AbortSignal) {
  const found = source.files
    .map((f) => f.path)
    .filter((p) => p.startsWith(root) && BOARD_FILE.test(p.slice(root.length)))
    .map((p) => p.slice(root.length))
    .sort()
  const index = source.byPath.get(`${root}boards/boards.lp`)
  if (!index || found.length < 2) return found
  const text = new TextDecoder().decode(await source.read(index.path, { signal }))
  const listed = [...text.matchAll(/\(board\s+"([^"]+)"\)/g)].map((m) => m[1]).filter((p) => found.includes(p))
  return [...new Set([...listed, ...found])]
}

async function openProject(
  source: FileSource,
  key: string,
  root: string,
  entry: string | null,
  options: LoadOptions,
): Promise<LibrePcbOpened> {
  const boards = await boardsOf(source, root, options.signal)
  const board =
    (options.board && boards.includes(options.board) ? options.board : null) ??
    (entry && boards.includes(entry) ? entry : (boards[0] ?? null))
  const design = await readDesign(
    'librepcb',
    `${READER}|${key}|${board ?? ''}`,
    () => readProject(source, root, options),
    {
      title: root.replace(/\/$/, '').split('/').pop() || 'LibrePCB project',
      signal: options.signal,
      onProgress: (message) => options.onProgress?.(null, message),
      params: board ? { board } : {},
    },
  )
  return { design, kind: 'project', boards, board, entry }
}

function projectRoot(files: HurtFile[]) {
  const circuits = files
    .filter((f) => /(^|\/)circuit\/circuit\.lp$/.test(f.path))
    .sort((a, b) => a.path.split('/').length - b.path.split('/').length)
  return circuits[0] ? circuits[0].path.slice(0, -'circuit/circuit.lp'.length) : ''
}

export async function loadLibrePcb(
  source: FileSource,
  file: HurtFile,
  options: LoadOptions = {},
): Promise<LibrePcbOpened | null> {
  const key = `${source.id}|${file.path}`
  if (file.ext === 'lppz') {
    const { source: inner } = await archiveSource(source, file.path, {
      signal: options.signal,
      onProgress: (loaded, total) => options.onProgress?.(total ? loaded / total : null, 'Downloading'),
    })
    return openProject(inner, key, projectRoot(inner.files), null, options)
  }
  if (file.ext === 'lpp') return openProject(source, key, file.dir ? `${file.dir}/` : '', null, options)
  const bytes = await source.read(file.path, {
    signal: options.signal,
    onProgress: (loaded, total) => options.onProgress?.(total ? loaded / total : null, 'Downloading'),
  })
  const head = new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 256)))
  if (PROJECT_ROOT.test(head)) {
    const parts = file.path.split('/')
    const root = parts.length > 3 ? `${parts.slice(0, -3).join('/')}/` : ''
    return openProject(source, `${source.id}|${root}`, root, file.path.slice(root.length), options)
  }
  const element = ELEMENT_ROOT.exec(head)
  if (!element) return null
  const design = await readDesign('librepcb', `${READER}|${key}`, async () => [{ name: file.name, bytes }], {
    title: file.name,
    signal: options.signal,
  })
  return { design, kind: element[1] === 'symbol' ? 'symbol' : 'package', boards: [], board: null, entry: null }
}
