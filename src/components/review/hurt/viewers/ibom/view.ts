import type { Board } from '../../pcb/model'
import type { IbomDocument } from './decode'
import { ibomBoard } from './board'
import type { Side } from './geometry'

export interface IbomPart {
  ref: string
  side: Side
  row: number
  excluded: boolean
}

// The BOM table and the board, whose parts are the BOM's footprints in the same order.
export interface IbomView {
  format: IbomDocument['format']
  generator: string
  metadata: IbomDocument['metadata']
  columns: string[]
  rows: { ids: number[]; values: string[] }[]
  parts: IbomPart[]
  excludedLabel: string
  board: Board
}

export function readView(doc: IbomDocument): IbomView {
  const rowOf = new Map<number, number>()
  doc.rows.forEach((row, i) => row.ids.forEach((id) => rowOf.set(id, i)))
  const valueColumn = doc.columns.findIndex((c) => /^value$/i.test(c))
  const values = (id: number) => {
    const row = rowOf.get(id)
    return row === undefined || valueColumn < 0 ? undefined : doc.rows[row].values[valueColumn] || undefined
  }
  return {
    format: doc.format,
    generator: doc.generator,
    metadata: doc.metadata,
    columns: doc.columns,
    rows: doc.rows,
    parts: doc.footprints.map((fp, id) => ({
      ref: fp.ref,
      side: fp.side,
      row: rowOf.get(id) ?? -1,
      excluded: fp.excluded || !rowOf.has(id),
    })),
    excludedLabel: doc.excludedLabel,
    board: ibomBoard(doc, values),
  }
}
