// Half Life: Next bundles a worker only when it sees `new Worker(new URL(...))` written out, so this is a factory rather than Vite's `?worker&url` import.
const pcbWorker = (name: string) => new Worker(new URL('./pcb.worker.ts', import.meta.url), { name, type: 'module' })
import { cacheGet, cachePut, sizeOf } from '../core/cache'
import { WorkerClient } from '../core/workers'
import type { Connectivity } from './connect'
import type { Board, Design } from './model'

export type DesignFormat = 'kicad' | 'gerber' | 'eagle' | 'altium' | 'easyeda' | 'librepcb' | 'ibom' | 'fritzing'

export interface DesignFile {
  name: string
  bytes?: ArrayBuffer
  text?: string
}

const VERSION = 10
const worker = new WorkerClient(pcbWorker, 'PCB reader')
const jobs = new Map<string, Promise<Design>>()

export function readDesign<T extends Design = Design>(
  format: DesignFormat,
  key: string,
  files: () => Promise<DesignFile[]>,
  options: {
    title?: string
    signal?: AbortSignal
    onProgress?: (message: string) => void
    // Format-specific choices passed on to the reader; key must already tell them apart.
    params?: Record<string, unknown>
  } = {},
): Promise<T> {
  const id = `pcb@${VERSION}|${format}|${key}`
  let job = jobs.get(id) as Promise<T> | undefined
  if (!job) {
    job = (async () => {
      const cached = await cacheGet<T>(id)
      if (cached) return cached
      const payload = await files()
      const design = await worker.call<T>(
        format,
        { ...options.params, files: payload, title: options.title ?? '' },
        { signal: options.signal, onProgress: options.onProgress },
      )
      await cachePut(id, design, sizeOf(design))
      return design
    })()
    jobs.set(id, job)
    void job.finally(() => jobs.delete(id)).catch(() => undefined)
  }
  return job
}

const connections = new WeakMap<Board, Promise<Connectivity>>()

export function connectivity(board: Board) {
  let job = connections.get(board)
  if (!job) {
    job = worker.call<Connectivity>('connect', { board })
    connections.set(board, job)
  }
  return job
}
