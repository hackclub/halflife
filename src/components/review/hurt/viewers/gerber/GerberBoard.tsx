import type { ReactNode } from 'react'
import type { FileSource, HurtFile } from '../../types'
import { useLoad } from '../../core/useLoad'
import { Gate, Toolbar } from '../../ui/parts'
import PcbViewer from '../../pcb/PcbViewer'
import { renderBoard } from './render'

export default function GerberBoard({
  source,
  files,
  title,
  tabs,
}: {
  source: FileSource
  files: HurtFile[]
  title: string
  tabs?: ReactNode
}) {
  const state = useLoad(
    ({ progress, signal }) => renderBoard(source, files, (message) => progress(null, message), signal),
    [source.id, files.map((f) => f.path).join('|')],
  )
  if (state.status !== 'ready')
    return (
      <div className="hurt-gerber">
        <Toolbar title={title}>{tabs}</Toolbar>
        <Gate state={state}>{() => null}</Gate>
      </div>
    )
  return <PcbViewer design={state.value} title={title} meta={`${files.length} files`} tools={tabs} />
}
