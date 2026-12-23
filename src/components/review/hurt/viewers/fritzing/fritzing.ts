import { openZip } from '../../core/archive'
import { cacheGet, cachePut } from '../../core/cache'

export type FritzingView = 'breadboardView' | 'schematicView' | 'pcbView'
const VIEWS: FritzingView[] = ['breadboardView', 'schematicView', 'pcbView']

const FOLDER: Record<FritzingView, string> = {
  breadboardView: 'breadboard',
  schematicView: 'schematic',
  pcbView: 'pcb',
}
const PARTS_SHA = '27535f2fd02097be9bed229b75aa8e9be282a4a0'
const PARTS = `https://raw.githubusercontent.com/fritzing/fritzing-parts/${PARTS_SHA}`
const DPI = 90
const RATSNEST = 16
const PCB_TRACE = 4
const SCHEMATIC_TRACE = 128
const MAX_INSTANCES = 20000
const MAX_ENTRY_BYTES = 16 * 1024 * 1024
const MAX_TOTAL_BYTES = 64 * 1024 * 1024
const FETCH_SLOTS = 6
const NOT_A_PART =
  /^(WireModuleID|NoteModuleID|.*RectanglePCBModuleID|.*Breadboard.*|GroundModuleID|PowerLabelModuleID|.*NetLabel.*|LogoTextModuleID|SchematicLogoTextModuleID|.*LogoImage.*|.*Ruler.*|GroundPlaneModuleID)$/i

export type Matrix = [number, number, number, number, number, number]

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0]

// A part's label as Fritzing places it in a view: its top left corner, size in points and what it shows.
export interface FzTitle {
  x: number
  y: number
  size: number
  matrix: Matrix
  lines: string[]
}

interface Placement {
  x: number
  y: number
  z: number
  layer: string
  matrix: Matrix
  title?: { x: number; y: number; size: number; matrix: Matrix; keys: string[] }
  bottom: boolean
}

interface Instance {
  moduleId: string
  label: string
  properties: Record<string, string>
  fzpPath: string
  views: Partial<Record<FritzingView, Placement>>
  // Pin names given in the sketch, such as a generic chip's, by connector id.
  pins: Record<string, string>
}

export interface FzWire {
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
  width: number
  // The view layer it is drawn on, such as copper0trace (the bottom) or copper1trace (the top) for a PCB trace.
  layer: string
  // A curved wire's two control points, when it is a cubic Bézier curve.
  curve?: [number, number, number, number]
}

export interface FzItem {
  kind: 'image' | 'box' | 'board' | 'note'
  label: string
  x: number
  y: number
  z: number
  w: number
  h: number
  matrix: Matrix
  svg?: string
  // Connector ids, such as connector0, to the names the part gives them.
  connectors?: Record<string, string>
  // The part's own layer ids in this view, from its fzp.
  layers?: string[]
  // The view layer the part sits on, such as copper0 for a through-hole part.
  layer?: string
  // Placed on the bottom of the board.
  bottom?: boolean
  properties?: Record<string, string>
  // A via or a drilled hole, which Fritzing draws from its size alone, in millimetres.
  hole?: { drill: number; ring: number; via: boolean }
  title?: FzTitle
}

export interface FzScene {
  view: FritzingView
  items: FzItem[]
  wires: FzWire[]
  bounds: { x: number; y: number; width: number; height: number }
}

export interface FzPart {
  label: string
  title: string
  properties: Record<string, string>
}

export interface FzResult {
  mode: 'sketch' | 'part'
  scenes: FzScene[]
  parts: FzPart[]
}

interface FzpInfo {
  title: string
  images: Partial<Record<FritzingView, string>>
  layers: Partial<Record<FritzingView, string[]>>
  properties: Record<string, string>
  connectors: Record<string, string>
}

const decoder = new TextDecoder()

function xml(text: string) {
  const doc = new DOMParser().parseFromString(text, 'text/xml')
  return doc.getElementsByTagName('parsererror').length > 0 ? null : doc.documentElement
}

function child(el: Element | null | undefined, name: string) {
  if (!el) return null
  for (const c of el.children) if (c.tagName === name) return c
  return null
}

function attr(el: Element | null | undefined, name: string, fallback = 0) {
  const v = parseFloat(el?.getAttribute(name) ?? '')
  return Number.isFinite(v) ? v : fallback
}

const matrixOf = (t: Element | null): Matrix =>
  t ? [attr(t, 'm11', 1), attr(t, 'm12'), attr(t, 'm21'), attr(t, 'm22', 1), attr(t, 'm31'), attr(t, 'm32')] : IDENTITY

function placement(view: Element): Placement | null {
  const g = child(view, 'geometry')
  if (!g) return null
  const at: Placement = {
    x: attr(g, 'x'),
    y: attr(g, 'y'),
    z: attr(g, 'z'),
    layer: view.getAttribute('layer') ?? '',
    matrix: matrixOf(child(g, 'transform')),
    bottom: view.getAttribute('bottom') === 'true',
  }
  const title = child(view, 'titleGeometry')
  if (title && title.getAttribute('visible') === 'true')
    at.title = {
      x: attr(title, 'x'),
      y: attr(title, 'y'),
      size: attr(title, 'fontSize', 5),
      matrix: matrixOf(child(title, 'transform')),
      keys: [...title.children].filter((c) => c.tagName === 'displayKey').map((c) => c.getAttribute('key') ?? ''),
    }
  return at
}

function parseSketch(text: string) {
  const root = xml(text)
  if (!root || root.tagName !== 'module') throw new Error('This file is not a Fritzing sketch the viewer can read.')
  const instances: Instance[] = []
  const wires: Record<FritzingView, FzWire[]> = { breadboardView: [], schematicView: [], pcbView: [] }
  const notes: { text: string; x: number; y: number; w: number; h: number }[] = []
  const all = [...(child(root, 'instances')?.children ?? [])].slice(0, MAX_INSTANCES)
  for (const inst of all) {
    if (inst.tagName !== 'instance') continue
    const moduleId = inst.getAttribute('moduleIdRef') ?? ''
    const views = child(inst, 'views')
    if (moduleId === 'WireModuleID') {
      const any = child(views, 'breadboardView') ?? child(views, 'schematicView') ?? child(views, 'pcbView')
      const flags = attr(child(any, 'geometry'), 'wireFlags')
      if (flags & RATSNEST) continue
      const view: FritzingView =
        flags & SCHEMATIC_TRACE ? 'schematicView' : flags & PCB_TRACE ? 'pcbView' : 'breadboardView'
      const el = child(views, view)
      const g = child(el, 'geometry')
      if (!g) continue
      const extras = child(el, 'wireExtras')
      const x = attr(g, 'x')
      const y = attr(g, 'y')
      const bezier = child(extras, 'bezier')
      const cp0 = child(bezier, 'cp0')
      const cp1 = child(bezier, 'cp1')
      wires[view].push({
        ...(cp0 && cp1
          ? { curve: [x + attr(cp0, 'x'), y + attr(cp0, 'y'), x + attr(cp1, 'x'), y + attr(cp1, 'y')] }
          : {}),
        x1: x + attr(g, 'x1'),
        y1: y + attr(g, 'y1'),
        x2: x + attr(g, 'x2'),
        y2: y + attr(g, 'y2'),
        color: extras?.getAttribute('color') || (view === 'pcbView' ? '#f7bd13' : '#404040'),
        width: (attr(extras, 'mils', 22.2222) / 1000) * DPI,
        layer: el?.getAttribute('layer') ?? '',
      })
      continue
    }
    if (moduleId === 'NoteModuleID') {
      const g = child(child(views, 'breadboardView'), 'geometry')
      const html = child(inst, 'text')?.textContent ?? ''
      const body = (new DOMParser().parseFromString(html, 'text/html').body.textContent ?? '')
        .replace(/\s+/g, ' ')
        .trim()
      if (g && body)
        notes.push({ text: body, x: attr(g, 'x'), y: attr(g, 'y'), w: attr(g, 'width', 150), h: attr(g, 'height', 60) })
      continue
    }
    const properties: Record<string, string> = {}
    for (const p of inst.children)
      if (p.tagName === 'property') properties[p.getAttribute('name') ?? ''] = p.getAttribute('value') ?? ''
    const instance: Instance = {
      moduleId,
      label: child(inst, 'title')?.textContent ?? '',
      properties,
      fzpPath: (inst.getAttribute('path') ?? '').replace(/\\/g, '/'),
      views: {},
      pins: {},
    }
    for (const c of child(inst, 'localConnectors')?.children ?? [])
      if (c.tagName === 'localConnector' && c.getAttribute('id'))
        instance.pins[c.getAttribute('id')!] = c.getAttribute('name') ?? ''
    for (const view of VIEWS) {
      const el = child(views, view)
      const at = el && placement(el)
      if (at) instance.views[view] = at
    }
    instances.push(instance)
  }
  return { instances, wires, notes }
}

function parseFzp(text: string): FzpInfo | null {
  const root = text ? xml(text) : null
  if (!root) return null
  const info: FzpInfo = {
    title: child(root, 'title')?.textContent?.trim() ?? '',
    images: {},
    layers: {},
    properties: {},
    connectors: {},
  }
  for (const p of child(root, 'properties')?.children ?? [])
    info.properties[p.getAttribute('name') ?? ''] = p.textContent?.trim() ?? ''
  for (const view of VIEWS) {
    const layers = child(child(child(root, 'views'), view), 'layers')
    const image = layers?.getAttribute('image')
    if (image) info.images[view] = image
    info.layers[view] = [...(layers?.children ?? [])].map((l) => l.getAttribute('layerId') ?? '').filter(Boolean)
  }
  for (const c of child(root, 'connectors')?.children ?? []) {
    const id = c.getAttribute('id')
    if (id) info.connectors[id] = c.getAttribute('name') ?? ''
  }
  return info
}

// Plain numbers and px are 90 to the inch, as Fritzing reads them, except in Illustrator's files, which use 72.
function svgLength(raw: string | undefined, px: number) {
  const n = parseFloat(raw ?? '')
  if (!Number.isFinite(n)) return NaN
  if (/in$/i.test(raw!)) return n * DPI
  if (/mm$/i.test(raw!)) return (n / 25.4) * DPI
  if (/cm$/i.test(raw!)) return (n / 2.54) * DPI
  if (/pt$/i.test(raw!)) return (n / 72) * DPI
  return n * px
}

function svgSize(svg: string) {
  const head = svg.slice(0, 8000)
  const tag = /<svg\b[^>]*>/i.exec(head)?.[0] ?? ''
  const read = (name: string) => new RegExp(`\\s${name}\\s*=\\s*["']([^"']*)["']`, 'i').exec(tag)?.[1]
  const px = /Adobe Illustrator/i.test(head) ? DPI / 72 : 1
  let w = svgLength(read('width'), px)
  let h = svgLength(read('height'), px)
  const box = read('viewBox')
    ?.trim()
    .split(/[\s,]+/)
    .map(Number)
  if ((!(w > 0) || !(h > 0)) && box?.length === 4) {
    w = box[2]
    h = box[3]
  }
  return w > 0 && h > 0 && w < 1e6 && h < 1e6 ? { w, h } : null
}

function millimetres(value: string | undefined) {
  const n = parseFloat(value ?? '')
  if (!Number.isFinite(n)) return NaN
  if (/in$/i.test(value!.trim())) return n * 25.4
  if (/mil$/i.test(value!.trim())) return n * 0.0254
  return n
}

// Fritzing makes the footprints of its generic DIP chips in code (MysteryPart::makePcbDipSvg); this draws the same.
function dipFootprint(moduleId: string) {
  const match = /^(?:generic_ic_dip|mystery_part_dip)_(\d+)_(\d+)mil/i.exec(moduleId)
  if (!match) return null
  const pins = Number(match[1])
  if (!(pins >= 4 && pins <= 128)) return null
  const spacing = Number(match[2])
  const width = 120 + spacing
  const height = (100 * pins) / 2 + 20
  const center = width / 2
  let svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width / 1000}in' height='${height / 1000}in' viewBox='0 0 ${width} ${height}'>` +
    `<g id='silkscreen'>` +
    `<line stroke='black' stroke-width='10' x1='10' x2='10' y1='10' y2='${height - 10}'/>` +
    `<line stroke='black' stroke-width='10' x1='10' x2='${width - 10}' y1='${height - 10}' y2='${height - 10}'/>` +
    `<line stroke='black' stroke-width='10' x1='${width - 10}' x2='${width - 10}' y1='${height - 10}' y2='10'/>` +
    `<line stroke='black' stroke-width='10' x1='10' x2='${center - 50}' y1='10' y2='10'/>` +
    `<line stroke='black' stroke-width='10' x1='${center + 50}' x2='${width - 10}' y1='10' y2='10'/>` +
    `</g><g id='copper1'><g id='copper0'>` +
    `<rect fill='none' height='55' stroke='rgb(255, 191, 0)' stroke-width='20' width='55' x='32.5' y='32.5'/>`
  const circle = (x: number, y: number, i: number) =>
    `<circle cx='${x}' cy='${y}' fill='none' id='connector${i}pin' r='27.5' stroke='rgb(255, 191, 0)' stroke-width='20'/>`
  for (let i = 0, y = 60; i < pins / 2; i++, y += 100) svg += circle(60, y, i) + circle(width - 60, y, pins - 1 - i)
  return `${svg}</g></g></svg>`
}

const spacingMils = (text: string) => {
  const m = /^(\d+(?:\.\d+)?)(mil|mm|in)$/i.exec(text)
  if (!m) return null
  const n = Number(m[1])
  return m[2].toLowerCase() === 'mil' ? n : m[2].toLowerCase() === 'mm' ? (n / 25.4) * 1000 : n * 1000
}

// Footprints Fritzing makes in code for a row of through-hole pins (PinHeader::makePcbSvg), named by the file a part
// asks for, such as pcb/jumper_2_100mil_pcb.svg: one or two rows of round pads, the first square on a jumper.
function headerFootprint(image: string) {
  const name = image.replace(/^.*\//, '').toLowerCase()
  if (!/^pcb\//i.test(image) || /smd|shrouded|longpad|molex/.test(name)) return null
  if (!/^(jumper|nsjumper|generic_sip|mystery_part_sip)_|pin_header/.test(name)) return null
  const pieces = name.replace(/\.svg$/, '').split('_')
  const pins = Number(pieces.find((p) => /^\d+$/.test(p)))
  if (!(pins >= 1 && pins <= 200)) return null
  const spacing = name.includes('mystery') ? 100 : (pieces.map(spacingMils).find((v) => v) ?? 100)
  const double = name.includes('double')
  const lock = !double && name.includes('alternating') ? 5 : 0
  const radius = 29
  const width = 15 * 2 + 10 * 2 + 7.5 * 2 + 27.5 * 2 + 20
  const center = width / 2
  const height = width + (double ? (spacing * pins) / 2 : spacing * pins) - spacing
  const total = double ? width + 100 : width
  const right = total - 15 - 5
  const bottom = height - 15 - 5
  let copper = name.startsWith('jumper')
    ? `<rect fill='none' height='${radius * 2}' width='${radius * 2}' stroke='rgb(255, 191, 0)' stroke-width='20' x='${center - radius + lock}' y='${center - radius}'/>`
    : ''
  const circle = (x: number, y: number, i: number) =>
    `<circle cx='${x}' cy='${y}' fill='none' id='connector${i}pin' r='${radius}' stroke='rgb(255, 191, 0)' stroke-width='20'/>`
  if (double) {
    for (let i = 0; i < pins / 2; i++) copper += circle(center, center + i * spacing, i)
    for (let i = Math.floor(pins / 2); i < pins; i++)
      copper += circle(center + 100, center + (pins - i - 1) * spacing, i)
  } else for (let i = 0; i < pins; i++) copper += circle(center + (i % 2 ? -lock : lock), center + i * spacing, i)
  return (
    `<svg xmlns='http://www.w3.org/2000/svg' width='${total / 1000}in' height='${height / 1000}in' viewBox='0 0 ${total} ${height}'>` +
    `<g id='silkscreen'>` +
    `<line stroke='black' stroke-width='10' x1='20' x2='20' y1='20' y2='${bottom}'/>` +
    `<line stroke='black' stroke-width='10' x1='20' x2='${right}' y1='${bottom}' y2='${bottom}'/>` +
    `<line stroke='black' stroke-width='10' x1='${right}' x2='${right}' y1='${bottom}' y2='20'/>` +
    `<line stroke='black' stroke-width='10' x1='${right}' x2='20' y1='20' y2='20'/>` +
    `<line stroke='black' stroke-width='5' x1='20' x2='55' y1='55' y2='20'/>` +
    `</g><g id='copper1'><g id='copper0'>${copper}</g></g></svg>`
  )
}

// Fritzing's generic pin headers have no part file either; their footprint is the jumper one of the same size.
function headerModule(moduleId: string) {
  const m = /^generic_(?:female|male)_pin_header_(\d+)_([\d.]+(?:mil|mm|in))(_double|_alternating)?$/i.exec(moduleId)
  return m ? headerFootprint(`pcb/jumper_${m[1]}_${m[2]}${m[3] ?? ''}_pcb.svg`) : null
}

// A generic single-row pin header's schematic symbol, as Fritzing builds it from its template
// (PinHeader::makeSchematicSvg): one pin per 0.1 in, a line and an arrow head pointing out (male) or in (female).
function headerSchematic(moduleId: string) {
  const m = /^generic_(female|male)_pin_header_(\d+)_([\d.]+(?:mil|mm|in))(_alternating)?$/i.exec(moduleId)
  const pins = Number(m?.[2])
  if (!m || !(pins >= 1 && pins <= 200)) return null
  const female = m[1].toLowerCase() === 'female'
  const step = 7.2
  let svg = `<svg xmlns='http://www.w3.org/2000/svg' width='0.2in' height='${pins / 10}in' viewBox='0 0 14.4 ${step * pins}'><g id='schematic'>`
  const line = `fill='none' stroke='#000000' stroke-width='0.7' stroke-linecap='round' stroke-linejoin='round'`
  for (let i = 0; i < pins; i++) {
    const y = (v: number) => v + i * step
    svg +=
      `<line id='connector${i}pin' ${line} x1='0.35' y1='${y(3.6)}' x2='${female ? 7.346 : 7.471}' y2='${y(3.6)}'/>` +
      (female
        ? `<polyline ${line} points='14.1,${y(5.557)} 9.928,${y(3.6)} 14.1,${y(1.643)}'/><line ${line} x1='10.11' y1='${y(3.6)}' x2='4.804' y2='${y(3.6)}'/>`
        : `<polyline ${line} points='9.898,${y(1.643)} 14.1,${y(3.6)} 9.898,${y(5.556)}'/><line ${line} x1='14.1' y1='${y(3.6)}' x2='4.781' y2='${y(3.6)}'/>`) +
      `<text class='pin' fill='#8c8c8c' font-size='2.5' x='5.05' y='${y(2.58)}' text-anchor='middle'>${i + 1}</text>`
  }
  return `${svg}</g></svg>`
}

// Advance widths of Droid Sans, the font Fritzing measures generated symbols with, in ems.
const advance = (text: string) =>
  [...text].reduce(
    (w, c) => w + (/\d/.test(c) ? 0.572 : c === ' ' ? 0.26 : /[A-Z]/.test(c) ? (c === 'I' ? 0.27 : 0.66) : 0.55),
    0,
  )

const escapeXml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

// Fritzing also makes the schematic symbols of its generic chips in code (SchematicRectConstants::genSchematicDIP, in
// thousandths of an inch): a box with numbered pins 0.1 in apart, half down the left and the rest up the right for a
// DIP, all down the left for a SIP or a mystery part, so the sketch's wires meet the pins where Fritzing put them.
function genericSchematic(moduleId: string, chipLabel: string | undefined, names: Record<string, string>) {
  const match = /^(?:generic_ic_dip|generic_sip|mystery_part_(sip|dip))_(\d+)_/i.exec(moduleId)
  if (!match) return null
  const pins = Number(match[2])
  if (!(pins >= 1 && pins <= 128)) return null
  const dip = /^generic_ic_dip/i.test(moduleId) || match[1]?.toLowerCase() === 'dip'
  const twoSided = /^generic_ic_dip/i.test(moduleId)
  const mystery = /^mystery_part_dip/i.test(moduleId)
  const labels = Array.from({ length: pins }, (_, i) => names[`connector${i}`] || String(i + 1))
  const lefts = twoSided ? labels.slice(0, pins / 2).map((_, i) => i) : labels.map((_, i) => i)
  const rights = twoSided ? lefts.map((i) => pins - 1 - i) : []
  const title = twoSided || !dip ? 'IC' : '?'
  const big = (1000 * 1.23472222) / 25.4
  const small = (1000 * 0.881944444) / 25.4
  const pin = (1000 * 0.246944) / 25.4
  const unit = 100
  const pinLength = 2 * unit
  const indent = (1000 * 0.246944 * 2) / 25.4
  const rectStroke = (1000 * 0.3175) / 25.4
  // Qt measures in pixels at 96 to the inch, which Fritzing then reads as points.
  const em = (((big * 72) / 1000) * 96) / 72
  const widthOf = (list: number[]) => Math.max(0, ...list.map((i) => advance(labels[i]) * em))
  let leftWidth = widthOf(lefts)
  let rightWidth = widthOf(rights)
  if (leftWidth > rightWidth && rightWidth > 0) rightWidth = leftWidth
  if (rightWidth > leftWidth && leftWidth > 0) leftWidth = rightWidth
  leftWidth = (1000 * leftWidth) / 72
  rightWidth = (1000 * rightWidth) / 72
  const titleWidth = (1000 * advance(title) * em) / 72
  const textWidth = leftWidth + rightWidth + titleWidth + (rightWidth > 0 ? indent : 0) + (leftWidth > 0 ? indent : 0)
  let width = Math.ceil(textWidth / unit) * unit
  if (lefts.length) width += pinLength
  if (rights.length) width += pinLength
  const rows = Math.max(0, lefts.length - 1, rights.length - 1, Math.ceil(big / unit))
  const height = 2 * unit + rows * unit
  const rectLeft = lefts.length ? pinLength : rectStroke / 2
  const rectMinus = (lefts.length ? pinLength : 0) + (rights.length ? pinLength : 0)
  const top = rectStroke / 2
  const label = escapeXml(chipLabel?.trim() || title)
  let svg =
    `<svg xmlns='http://www.w3.org/2000/svg' width='${width / 1000}in' height='${height / 1000}in' viewBox='0 0 ${width} ${height}'><g id='schematic'>` +
    `<rect x='${rectLeft}' y='${top}' fill='none' width='${width - rectMinus - rectStroke / 2}' height='${height - 2 * top}' stroke='#000000' stroke-width='${rectStroke}'/>` +
    `<text x='${rectLeft + (width - rectMinus) / 2}' y='${Math.max(unit, Math.floor(height / 2 / unit) * unit - big)}' font-size='${big}' text-anchor='middle' fill='#000000'>${label}</text>`
  const numberY = (1000 * (0.246944 + 0.246944 / 2)) / 25.4
  const side = (list: number[], right: boolean) =>
    list.forEach((index, row) => {
      const y = unit + row * unit
      const [x1, x2] = right ? [width - pinLength - pin / 2, width - pin / 2] : [pin / 2, pinLength]
      svg +=
        `<line class='pin' stroke='#787878' stroke-width='${pin}' x1='${x1}' y1='${y}' x2='${x2}' y2='${y}'/>` +
        `<rect id='connector${index}pin' x='${right ? width - pinLength : 0}' y='${y - pin / 2}' width='${pinLength}' height='${pin}' fill='none' stroke='none'/>` +
        `<text class='pin' x='${right ? width - pinLength - indent : pinLength + indent}' y='${y + pin}' font-size='${big}' text-anchor='${right ? 'end' : 'start'}' fill='#8c8c8c'>${escapeXml(labels[index])}</text>` +
        `<text class='pin' x='${right ? width - pinLength / 2 : pinLength / 2}' y='${y - numberY}' font-size='${small}' text-anchor='middle' fill='#8c8c8c'>${index + 1}</text>`
    })
  side(lefts, false)
  side(rights, true)
  if (mystery)
    svg +=
      `<circle cx='${width - rectStroke - unit / 2}' cy='${rectStroke + unit / 2}' r='${unit / 2}' fill='black'/>` +
      `<text x='${width - rectStroke - unit / 2}' y='${rectStroke + unit / 2 + unit / 3}' font-size='${unit}' text-anchor='middle' fill='#FFFFFF'>?</text>`
  return `${svg}</g></svg>`
}

function corePath(fzpPath: string) {
  if (/partfactory/i.test(fzpPath) || fzpPath.startsWith(':/resources/')) return null
  // Sketches that ship with Fritzing name their parts' files without a folder.
  if (/^[^/:]+\.fzp$/i.test(fzpPath)) return `core/${fzpPath}`
  return /(?:^|\/)((?:core|obsolete|contrib)\/[^/]+\.fzp)$/i.exec(fzpPath)?.[1] ?? null
}

const remote = new Map<string, Promise<string | null>>()

function fetchPart(path: string) {
  let pending = remote.get(path)
  if (!pending) {
    pending = (async () => {
      const key = `fritzing-parts@${PARTS_SHA}|${path}`
      const cached = await cacheGet<string>(key)
      if (cached !== undefined) return cached || null
      const url = `${PARTS}/${path.split('/').map(encodeURIComponent).join('/')}`
      const response = await fetch(url, { credentials: 'omit' }).catch(() => null)
      if (!response || (!response.ok && response.status !== 404)) {
        remote.delete(path)
        return null
      }
      const text = response.ok ? await response.text() : ''
      void cachePut(key, text, text.length * 2)
      return text || null
    })()
    remote.set(path, pending)
  }
  return pending
}

async function pool<T>(items: T[], run: (item: T) => Promise<void>) {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(FETCH_SLOTS, items.length) }, async () => {
      while (next < items.length) await run(items[next++])
    }),
  )
}

async function unzipText(bytes: ArrayBuffer) {
  const zip = openZip(bytes)
  const entries = new Map<string, string>()
  let budget = MAX_TOTAL_BYTES
  for (const entry of zip.entries) {
    if (entry.dir || entry.size > MAX_ENTRY_BYTES || !/\.(fz|fzp|svg)$/i.test(entry.name)) continue
    if ((budget -= entry.size) < 0) break
    const data = await zip.read(entry).catch(() => null)
    if (data) entries.set(entry.name.split('/').pop()!, decoder.decode(data))
  }
  return entries
}

function bounded(items: FzItem[], wires: FzWire[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  const add = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  for (const it of items) {
    const m = it.matrix
    for (const [px, py] of [
      [0, 0],
      [it.w, 0],
      [0, it.h],
      [it.w, it.h],
    ])
      add(it.x + m[0] * px + m[2] * py + m[4], it.y + m[1] * px + m[3] * py + m[5])
  }
  for (const w of wires) {
    add(w.x1 - w.width, w.y1 - w.width)
    add(w.x2 + w.width, w.y2 + w.width)
    if (w.curve) {
      add(w.curve[0], w.curve[1])
      add(w.curve[2], w.curve[3])
    }
  }
  const pad = 20
  return Number.isFinite(minX)
    ? { x: minX - pad, y: minY - pad, width: maxX - minX + 2 * pad, height: maxY - minY + 2 * pad }
    : null
}

export async function loadFritzing(bytes: ArrayBuffer): Promise<FzResult> {
  const entries = await unzipText(bytes)
  const fzps = new Map<string, { info: FzpInfo; core: string | null }>()
  for (const [name, text] of entries) {
    if (!/^part\..+\.fzp$/i.test(name)) continue
    const info = parseFzp(text)
    const moduleId = xml(text)?.getAttribute('moduleId')
    if (info && moduleId) fzps.set(moduleId, { info, core: null })
  }
  const embeddedSvg = (view: FritzingView, image: string) =>
    entries.get(`svg.${FOLDER[view]}.${image.split('/').pop()}`) ??
    entries.get(`svg.${image.split('/')[0]}.${image.split('/').pop()}`) ??
    null

  const sketchName = [...entries.keys()].find((n) => /\.fz$/i.test(n))
  if (!sketchName) {
    const scenes: FzScene[] = []
    const parts: FzPart[] = []
    for (const { info } of fzps.values()) {
      parts.push({ label: '', title: info.title, properties: info.properties })
      for (const view of VIEWS) {
        const image = info.images[view]
        const svg = image ? embeddedSvg(view, image) : null
        const size = svg && svgSize(svg)
        if (!svg || !size) continue
        const items: FzItem[] = [
          {
            kind: 'image',
            label: info.title,
            x: 0,
            y: 0,
            z: 0,
            w: size.w,
            h: size.h,
            matrix: IDENTITY,
            svg,
            connectors: info.connectors,
            layers: info.layers[view],
          },
        ]
        scenes.push({ view, items, wires: [], bounds: bounded(items, [])! })
      }
    }
    if (parts.length === 0) throw new Error('This file has no Fritzing sketch or part inside.')
    return { mode: 'part', scenes, parts }
  }

  const sketch = parseSketch(entries.get(sketchName)!)
  const wanted = new Map<string, string>()
  for (const inst of sketch.instances) {
    if (
      fzps.has(inst.moduleId) ||
      wanted.has(inst.moduleId) ||
      /(RectanglePCB|GroundPlane)ModuleID$/i.test(inst.moduleId)
    )
      continue
    const core = corePath(inst.fzpPath)
    if (core) wanted.set(inst.moduleId, core)
  }
  await pool([...wanted], async ([moduleId, core]) => {
    for (const path of new Set([core, core.replace(/^core\//, 'obsolete/')])) {
      const info = parseFzp((await fetchPart(path)) ?? '')
      if (info) return void fzps.set(moduleId, { info, core: path })
    }
  })

  const svgs = new Map<string, string | null>()
  const requests: { key: string; view: FritzingView; moduleId: string }[] = []
  for (const inst of sketch.instances)
    for (const view of VIEWS) {
      const key = `${inst.moduleId}|${view}`
      if (inst.views[view] && !svgs.has(key)) {
        svgs.set(key, null)
        requests.push({ key, view, moduleId: inst.moduleId })
      }
    }
  await pool(requests, async ({ key, view, moduleId }) => {
    const fzp = fzps.get(moduleId)
    const image = fzp?.info.images[view]
    if (!fzp || !image) return
    if (!fzp.core) return void svgs.set(key, embeddedSvg(view, image))
    const area = fzp.core.split('/')[0]
    svgs.set(
      key,
      (await fetchPart(`svg/${area}/${image}`)) ??
        (area === 'core' ? null : await fetchPart(`svg/core/${image}`)) ??
        headerFootprint(image),
    )
  })

  const scenes: FzScene[] = []
  for (const view of VIEWS) {
    const items: FzItem[] = []
    for (const inst of sketch.instances) {
      const at = inst.views[view]
      if (
        !at ||
        /^(icon|unknown)$/.test(at.layer) ||
        (view !== 'breadboardView' && at.layer.startsWith('breadboard')) ||
        (view !== 'schematicView' && at.layer.startsWith('schematic')) ||
        (view !== 'pcbView' && at.layer.startsWith('groundplane'))
      )
        continue
      const info = fzps.get(inst.moduleId)?.info
      const title = info?.title || inst.moduleId
      const label = inst.label || title
      const drilled = /^(Via|Hole)ModuleID$/.exec(inst.moduleId)
      if (drilled) {
        const [drill, ring] = (inst.properties['hole size'] ?? '').split(',').map(millimetres)
        if (view !== 'pcbView' || !(drill > 0)) continue
        const across = ((drill + 2 * (ring || 0)) / 25.4) * DPI
        const hole = { drill, ring: ring || 0, via: drilled[1] === 'Via' }
        items.push({ kind: 'image', label, x: at.x, y: at.y, z: at.z, w: across, h: across, matrix: at.matrix, hole })
        continue
      }
      if (view === 'pcbView' && /RectanglePCBModuleID$/i.test(inst.moduleId)) {
        const w = (parseFloat(inst.properties.width) / 25.4) * DPI
        const h = (parseFloat(inst.properties.height) / 25.4) * DPI
        if (w > 0 && h > 0) items.push({ kind: 'board', label, x: at.x, y: at.y, z: -1, w, h, matrix: at.matrix })
        continue
      }
      // Logos and copper fills keep their drawing in the sketch, on the one layer they are placed on.
      const own = inst.properties.shape ?? inst.properties.svg
      const logo = !svgs.get(`${inst.moduleId}|${view}`) && own?.trimStart().startsWith('<')
      const dip =
        logo || svgs.get(`${inst.moduleId}|${view}`)
          ? null
          : view === 'pcbView'
            ? (dipFootprint(inst.moduleId) ?? headerModule(inst.moduleId))
            : view === 'schematicView'
              ? (genericSchematic(inst.moduleId, inst.properties['chip label'], inst.pins) ??
                headerSchematic(inst.moduleId))
              : null
      const svg = logo ? own : (svgs.get(`${inst.moduleId}|${view}`) ?? dip)
      const size = svg && svgSize(svg)
      const properties = { ...info?.properties, ...inst.properties }
      const lines = (at.title?.keys ?? []).map((key) => (key ? (properties[key] ?? '') : label).trim()).filter(Boolean)
      const t = at.title
      const caption = t && lines.length ? { x: t.x, y: t.y, size: t.size, matrix: t.matrix, lines } : undefined
      if (svg && size)
        items.push({
          kind: 'image',
          label,
          x: at.x,
          y: at.y,
          z: at.z,
          w: size.w,
          h: size.h,
          matrix: at.matrix,
          svg,
          connectors: { ...info?.connectors, ...inst.pins },
          layers: logo
            ? [at.layer]
            : dip
              ? view === 'pcbView'
                ? ['silkscreen', 'copper0', 'copper1']
                : ['schematic']
              : info?.layers[view],
          layer: at.layer,
          ...(at.bottom ? { bottom: true } : {}),
          properties,
          ...(caption ? { title: caption } : {}),
        })
      else items.push({ kind: 'box', label, x: at.x, y: at.y, z: at.z, w: 60, h: 30, matrix: at.matrix })
    }
    if (view === 'breadboardView')
      for (const n of sketch.notes)
        items.push({ kind: 'note', label: n.text, x: n.x, y: n.y, z: 1e9, w: n.w, h: n.h, matrix: IDENTITY })
    items.sort((a, b) => a.z - b.z)
    const wires = sketch.wires[view]
    const bounds = bounded(items, wires)
    if (bounds) scenes.push({ view, items, wires, bounds })
  }

  const parts = sketch.instances
    .filter((inst) => !NOT_A_PART.test(inst.moduleId))
    .map((inst) => {
      const info = fzps.get(inst.moduleId)?.info
      return {
        label: inst.label,
        title: info?.title || inst.moduleId,
        properties: { ...info?.properties, ...inst.properties },
      }
    })
  return { mode: 'sketch', scenes, parts }
}
