import { useEffect, useMemo, useRef, useState } from 'react'
import type { ViewerProps } from '../../types'
import { useLoad } from '../../core/useLoad'
import { formatBytes, plural } from '../../core/format'
import { Gate, TextToggle, ToolButton, ToolDivider, Toolbar } from '../../ui/parts'
import PanZoom, { type PanZoomHandle } from '../../ui/PanZoom'
import { svgDataUrl } from '../../core/svg'
import PcbViewer from '../../pcb/PcbViewer'
import { readDesign } from '../../pcb/load'
import PartsTable from '../altium/PartsTable'

// Bumped when the reader changes what it makes of a sketch, so designs cached by an older one are read again.
const READER = 2
import { loadFritzing, type FzItem, type FzResult, type FzScene } from './fritzing'

type Tab = 'breadboard' | 'board' | 'schematic' | 'parts'

export default function FritzingViewer({ file, source }: ViewerProps) {
  const [tab, setTab] = useState<Tab | null>(null)
  const state = useLoad(
    async ({ signal, progress }) => {
      const bytes = await source.read(file.path, {
        signal,
        onProgress: (l, t) => progress(t ? l / t : null, 'Downloading'),
      })
      progress(null, 'Loading Fritzing parts')
      const result = await loadFritzing(bytes)
      const pcb = result.scenes.find((s) => s.view === 'pcbView')
      const schematic = result.scenes.find((s) => s.view === 'schematicView')
      const design =
        pcb || schematic
          ? await readDesign(
              'fritzing',
              `${READER}|${source.id}|${file.path}`,
              async () => [{ name: 'scenes.json', text: JSON.stringify({ pcb, schematic }) }],
              { title: file.name, signal, onProgress: (message) => progress(null, message) },
            )
          : null
      return { result, design }
    },
    [source.id, file.path],
  )
  const value = state.status === 'ready' ? state.value : null
  const result = value?.result ?? null
  const breadboard = result?.scenes.find((s) => s.view === 'breadboardView')
  const hasBoard = Boolean(value?.design?.board && value.design.board.items.length + value.design.board.holes.length)
  const hasSchematic = Boolean(value?.design?.schematic?.sheets[0]?.shapes.length)
  const current: Tab = tab ?? (breadboard ? 'breadboard' : hasBoard ? 'board' : hasSchematic ? 'schematic' : 'parts')
  const wires = result ? result.scenes.reduce((sum, s) => sum + s.wires.length, 0) : 0
  const meta = result
    ? (result.mode === 'part'
        ? ['Fritzing part', formatBytes(file.size)]
        : ['Fritzing sketch', plural(result.parts.length, 'part'), plural(wires, 'wire'), formatBytes(file.size)]
      ).join(' · ')
    : formatBytes(file.size)

  const tabs = result && (
    <>
      {breadboard && (
        <TextToggle active={current === 'breadboard'} onClick={() => setTab('breadboard')}>
          Breadboard
        </TextToggle>
      )}
      {(current === 'breadboard' || current === 'parts') && hasSchematic && (
        <TextToggle active={false} onClick={() => setTab('schematic')}>
          Schematic
        </TextToggle>
      )}
      {(current === 'breadboard' || current === 'parts') && hasBoard && (
        <TextToggle active={false} onClick={() => setTab('board')}>
          PCB
        </TextToggle>
      )}
      <TextToggle active={current === 'parts'} onClick={() => setTab('parts')}>
        Parts
      </TextToggle>
    </>
  )

  if (value?.design && (current === 'board' || current === 'schematic'))
    return (
      <PcbViewer
        key={current}
        design={value.design}
        title={file.name}
        meta={meta}
        initial={current}
        tools={
          <>
            <ToolDivider />
            {tabs}
          </>
        }
      />
    )

  return (
    <div className="hurt-fritzing">
      <Toolbar title={file.name} meta={meta}>
        {tabs}
      </Toolbar>
      <Gate state={state}>
        {({ result }) =>
          current === 'breadboard' && breadboard ? <Breadboard scene={breadboard} /> : <Parts result={result} />
        }
      </Gate>
    </div>
  )
}

function Parts({ result }: { result: FzResult }) {
  const rows = useMemo(
    () =>
      result.parts
        .map((p) => [
          p.label,
          p.title,
          Object.entries(p.properties)
            .filter(([k, v]) => k && v && v.length < 200 && !/^(family|editable pin labels|shape)$/i.test(k))
            .map(([k, v]) => `${k}: ${v}`)
            .join(' · '),
        ])
        .sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })),
    [result],
  )
  return <PartsTable columns={['Label', 'Part', 'Properties']} rows={rows} />
}

function useSvgUrls(items: FzItem[]) {
  const [urls, setUrls] = useState<Map<string, string>>(new Map())
  useEffect(() => {
    const next = new Map<string, string>()
    for (const it of items)
      if (it.svg && !next.has(it.svg))
        next.set(it.svg, svgDataUrl(it.svg))
    setUrls(next)
    return () => next.forEach((url) => URL.revokeObjectURL(url))
  }, [items])
  return urls
}

// The breadboard view is a picture of the parts on a breadboard, so it is drawn from their own images.
function Breadboard({ scene }: { scene: FzScene }) {
  const pan = useRef<PanZoomHandle>(null)
  const urls = useSvgUrls(scene.items)
  const missing = scene.items.filter((it) => it.kind === 'box').length
  const { x, y, width, height } = scene.bounds
  return (
    <>
      {missing > 0 && (
        <p className="hurt-note">
          {missing === 1 ? 'One part' : `${missing} parts`} in this view {missing === 1 ? 'has' : 'have'} no drawing the
          viewer can load, so {missing === 1 ? 'it shows' : 'they show'} as a labelled outline.
        </p>
      )}
      <div className="hurt-fritzing__stage is-paper">
        <div className="hurt-easyeda__tools">
          <ToolButton icon="minus" label="Zoom out" onClick={() => pan.current?.zoom(0.8)} />
          <ToolButton icon="plus" label="Zoom in" onClick={() => pan.current?.zoom(1.25)} />
          <ToolButton icon="fit" label="Fit" onClick={() => pan.current?.fit()} />
        </div>
        <PanZoom ref={pan} key={scene.view} width={width} height={height}>
          <svg width={width} height={height} viewBox={`${x} ${y} ${width} ${height}`}>
            {scene.items.map((it, i) => (
              <g key={i} transform={`translate(${it.x} ${it.y}) matrix(${it.matrix.join(' ')})`}>
                <Item item={it} url={it.svg ? urls.get(it.svg) : undefined} />
              </g>
            ))}
            {scene.wires.map((w, i) => (
              <path
                key={i}
                d={`M${w.x1} ${w.y1}${w.curve ? `C${w.curve.join(' ')} ` : 'L'}${w.x2} ${w.y2}`}
                fill="none"
                stroke={w.color}
                strokeWidth={w.width}
                strokeLinecap="round"
              />
            ))}
          </svg>
        </PanZoom>
      </div>
    </>
  )
}

function Item({ item, url }: { item: FzItem; url?: string }) {
  if (item.kind === 'image')
    return url ? <image href={url} width={item.w} height={item.h} preserveAspectRatio="none" /> : null
  if (item.kind === 'board') return <rect className="hurt-fritzing__board" width={item.w} height={item.h} />
  if (item.kind === 'note') {
    const perLine = Math.min(200, Math.max(12, Math.floor(item.w / 6) || 0))
    const lines = item.label.match(new RegExp(`.{1,${perLine}}(\\s|$)`, 'g'))?.slice(0, 10) ?? []
    return (
      <g className="hurt-fritzing__note">
        <rect width={item.w} height={Math.max(item.h, lines.length * 12 + 8)} />
        {lines.map((line, i) => (
          <text key={i} x={4} y={14 + i * 12} fontSize={10}>
            {line.trim()}
          </text>
        ))}
      </g>
    )
  }
  return (
    <g className="hurt-fritzing__missing">
      <rect width={item.w} height={item.h} />
      <text x={item.w / 2} y={item.h / 2} fontSize={8} textAnchor="middle" dominantBaseline="middle">
        {item.label.length > 24 ? `${item.label.slice(0, 23)}…` : item.label}
      </text>
    </g>
  )
}
