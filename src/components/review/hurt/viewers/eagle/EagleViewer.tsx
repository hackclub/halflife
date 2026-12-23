import { useMemo, useState } from 'react'
import type { ViewerProps } from '../../types'
import { useLoad } from '../../core/useLoad'
import { formatBytes } from '../../core/format'
import { detectEda } from '../../core/eda'
import { Gate, TextToggle, Toolbar } from '../../ui/parts'
import PcbViewer from '../../pcb/PcbViewer'
import LegacyEdaViewer from '../LegacyEdaViewer'
import { loadEagle, type EagleInfo } from './load'
import { useEscape } from '../../ui/useEscape'

const KIND_LABEL = { board: 'Eagle board', schematic: 'Eagle schematic', library: 'Eagle library' }

export default function EagleViewer(props: ViewerProps) {
  const { file, source } = props
  const [panel, setPanel] = useState(false)
  useEscape(panel, () => setPanel(false))
  const state = useLoad(
    async ({ signal, progress }) => {
      const head = source.head
        ? await source.head(file.path, 4096, { signal })
        : new Uint8Array(await source.read(file.path, { signal }))
      if (detectEda(head, file.ext) !== 'eagle') return null
      return loadEagle(source, file, { signal, onProgress: (message) => progress(null, message) })
    },
    [source.id, file.path],
  )

  if (state.status === 'ready' && !state.value) return <LegacyEdaViewer {...props} />
  if (state.status !== 'ready' || !state.value)
    return (
      <div className="hurt-eagle">
        <Toolbar title={file.name} meta={formatBytes(file.size)} />
        <Gate state={state}>{() => null}</Gate>
      </div>
    )

  const design = state.value
  const info = design.eagle
  const version = info.version ? ` ${info.version}` : ''
  const library = info.kind === 'library'
  return (
    <PcbViewer
      design={design}
      title={file.name}
      meta={`${KIND_LABEL[info.kind]}${version} · ${formatBytes(file.size)}`}
      initial={info.kind === 'schematic' ? 'schematic' : 'board'}
      tools={
        info.parts.length > 0 && (
          <TextToggle active={panel} onClick={() => setPanel(!panel)}>
            {library ? 'Devices' : 'Parts'}
          </TextToggle>
        )
      }
    >
      {panel && <Parts info={info} />}
    </PcbViewer>
  )
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function Parts({ info }: { info: EagleInfo }) {
  const rows = useMemo(() => [...info.parts].sort((a, b) => collator.compare(a.name, b.name)), [info])
  const library = info.kind === 'library'
  const devices = rows.some((part) => part.device)
  const libraries = !library && rows.some((part) => part.library)
  return (
    <aside className="hurt-eagle__parts" aria-label={library ? 'Devices' : 'Parts'}>
      <table className="hurt-grid">
        <thead>
          <tr>
            <th>{library ? 'Device' : 'Name'}</th>
            {!library && <th>Value</th>}
            {!library && devices && <th>Device</th>}
            <th>Package</th>
            {libraries && <th>Library</th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((part, i) => (
            <tr key={`${part.name}-${i}`}>
              <td>{part.name}</td>
              {!library && <td>{part.value}</td>}
              {!library && devices && <td>{part.device}</td>}
              <td>{part.package}</td>
              {libraries && <td>{part.library}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </aside>
  )
}
