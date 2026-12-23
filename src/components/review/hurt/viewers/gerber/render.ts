import type { FileSource, HurtFile } from '../../types'
import { readDesign } from '../../pcb/load'
import { gerberBoards } from './sets'

function boardKey(source: FileSource, files: HurtFile[]) {
  const names = files
    .map((f) => f.path)
    .sort()
    .join('\n')
  let hash = 2166136261
  for (let i = 0; i < names.length; i++) hash = Math.imul(hash ^ names.charCodeAt(i), 16777619)
  return `${source.id}|${(hash >>> 0).toString(36)}`
}

export function gerberSet(source: FileSource, file: HurtFile) {
  return gerberBoards(source.files).find((board) => board.files.includes(file))
}

export function renderBoard(
  source: FileSource,
  files: HurtFile[],
  onProgress?: (message: string) => void,
  signal?: AbortSignal,
) {
  return readDesign(
    'gerber',
    boardKey(source, files),
    async () => {
      onProgress?.('Downloading layers')
      return Promise.all(files.map(async (f) => ({ name: f.name, bytes: await source.read(f.path, { signal }) })))
    },
    { title: files[0]?.dir.split('/').pop() ?? '', signal, onProgress },
  )
}
