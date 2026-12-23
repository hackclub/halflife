import { serveWorker, transferablesOf } from '../../core/workers'
import { decodeBomHtml } from './decode'
import { readView } from './view'

async function read(payload: Record<string, unknown>, progress: (message: string) => void) {
  progress('Unpacking BOM data')
  const doc = decodeBomHtml(new TextDecoder().decode(payload.bytes as ArrayBuffer))
  progress('Reading the board')
  const result = readView(doc)
  return { result, transfer: transferablesOf(result) }
}

serveWorker({ read })
