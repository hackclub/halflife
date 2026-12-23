import type { Schematic } from './model'

// For schematics read without nets: wires joined where their ends meet or a junction sits on them, pins where they
// meet a wire's end, and net labels wherever they sit on a wire and to every label of the same name, as KiCad joins
// them.

const key = (x: number, y: number) => `${Math.round(x * 1000)},${Math.round(y * 1000)}`
const EPS = 0.01

function onLine(x: number, y: number, pts: Float64Array) {
  for (let k = 2; k < pts.length; k += 2) {
    const ax = pts[k - 2]!
    const ay = pts[k - 1]!
    const dx = pts[k]! - ax
    const dy = pts[k + 1]! - ay
    const len = dx * dx + dy * dy
    const t = len === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len))
    if (Math.hypot(ax + dx * t - x, ay + dy * t - y) < EPS) return true
  }
  return false
}

export function fillSheetNets(schematic: Schematic) {
  if (
    schematic.sheets.some((s) => s.pins.some((p) => p.net !== undefined) || s.shapes.some((x) => x.net !== undefined))
  )
    return
  const parent: number[] = []
  const add = () => parent.push(parent.length) - 1
  const find = (a: number): number => {
    while (parent[a] !== a) a = parent[a] = parent[parent[a]!]!
    return a
  }
  const join = (a: number, b: number) => {
    const ra = find(a)
    const rb = find(b)
    if (ra !== rb) parent[rb] = ra
  }
  const byName = new Map<string, number>()
  const labelNames = new Map<number, { name: string; rank: number }>()
  const linkPins = new Map<string, number>()
  const hier: { sheet: number; name: string; node: number }[] = []
  const sheets = schematic.sheets.map((sheet, sheetIndex) => {
    const shapeNode = new Map<number, number>()
    const wires: { node: number; pts: Float64Array }[] = []
    const points = new Map<string, number>()
    const at = (x: number, y: number, node: number) => {
      const k = key(x, y)
      const other = points.get(k)
      if (other === undefined) points.set(k, node)
      else join(other, node)
    }
    sheet.shapes.forEach((s, i) => {
      if (s.role !== 'wire' || s.shape.t !== 'line' || s.shape.pts.length < 4) return
      const node = add()
      shapeNode.set(i, node)
      const p = s.shape.pts
      wires.push({ node, pts: p })
      // Every corner of a wire is the end of one of its segments, where pins and other wires can meet it.
      for (let k = 0; k + 1 < p.length; k += 2) at(p[k]!, p[k + 1]!, node)
    })
    for (const [x1, y1, x2, y2] of sheet.ties ?? []) {
      const node = add()
      at(x1, y1, node)
      at(x2, y2, node)
    }
    const onWires = (x: number, y: number, node: number) => {
      for (const w of wires) if (onLine(x, y, w.pts)) join(w.node, node)
    }
    sheet.shapes.forEach((s, i) => {
      if (s.role !== 'junction' || s.shape.t !== 'circle') return
      const node = add()
      shapeNode.set(i, node)
      onWires(s.shape.x, s.shape.y, node)
    })
    const prefix = sheet.namePath ? `/${sheet.namePath.map((n) => `${n}/`).join('')}` : ''
    for (const label of sheet.labels ?? []) {
      const node = add()
      at(label.x, label.y, node)
      onWires(label.x, label.y, node)
      if (label.scope === 'hier') {
        hier.push({
          sheet: sheetIndex,
          name: schematic.netNamesIgnoreCase ? label.name.toLowerCase() : label.name,
          node,
        })
        labelNames.set(node, { name: prefix + label.name, rank: 1 })
        continue
      }
      const local = label.scope === 'local'
      const name = schematic.netNamesIgnoreCase ? label.name.toLowerCase() : label.name
      const k = local ? `${sheetIndex}|${name}` : name
      const other = byName.get(k)
      if (other === undefined) byName.set(k, node)
      else join(other, node)
      labelNames.set(node, local ? { name: prefix + label.name, rank: 2 } : { name: label.name, rank: 3 })
    }
    for (const link of sheet.links)
      for (const pin of link.pins ?? []) {
        const node = add()
        at(pin.x, pin.y, node)
        onWires(pin.x, pin.y, node)
        linkPins.set(`${link.sheet}|${schematic.netNamesIgnoreCase ? pin.name.toLowerCase() : pin.name}`, node)
      }
    const pinNodes = sheet.pins.map((pin) => {
      const node = add()
      at(pin.x, pin.y, node)
      return node
    })
    return { shapeNode, pinNodes }
  })
  if (!parent.length) return
  for (const h of hier) {
    const pin = linkPins.get(`${h.sheet}|${h.name}`)
    if (pin !== undefined) join(pin, h.node)
  }

  const best = new Map<number, { name: string; rank: number }>()
  for (const [node, label] of labelNames) {
    const root = find(node)
    const current = best.get(root)
    if (
      !current ||
      label.rank > current.rank ||
      (label.rank === current.rank &&
        (label.name.split('/').length < current.name.split('/').length ||
          (label.name.split('/').length === current.name.split('/').length && label.name < current.name)))
    )
      best.set(root, label)
  }
  const names = new Map<number, string>()
  for (const [root, label] of best) names.set(root, label.name)
  const pinCount = new Map<number, number>()
  schematic.sheets.forEach((sheet, s) =>
    sheet.pins.forEach((pin, i) => {
      const root = find(sheets[s]!.pinNodes[i]!)
      pinCount.set(root, (pinCount.get(root) ?? 0) + 1)
      const ref = sheet.symbols[pin.part]?.ref
      if (!ref) return
      const name = `Net-(${ref}-${!schematic.padNetNames && pin.name ? pin.name : `Pad${pin.number}`})`
      const current = names.get(root)
      if (!current || (current.startsWith('Net-(') && name < current)) names.set(root, name)
    }),
  )
  const netOf = new Map<number, number>()
  const net = (node: number) => {
    const root = find(node)
    let n = netOf.get(root)
    if (n === undefined) {
      n = schematic.nets.length
      const lone = !labelNames.size || ![...labelNames.keys()].some((l) => find(l) === root)
      const name = names.get(root)
      schematic.nets.push(
        name && lone && !schematic.padNetNames && pinCount.get(root) === 1 && name.startsWith('Net-')
          ? name.replace(/^Net-/, 'unconnected-')
          : (name ?? `Unnamed net ${n + 1}`),
      )
      netOf.set(root, n)
    }
    return n
  }
  schematic.sheets.forEach((sheet, s) => {
    const { shapeNode, pinNodes } = sheets[s]!
    for (const [i, node] of shapeNode) sheet.shapes[i]!.net = net(node)
    sheet.pins.forEach((pin, i) => {
      const root = find(pinNodes[i]!)
      // A pin that touches nothing gets no net, so clicking it says so rather than naming one.
      if (pinCount.get(root) === 1 && ![...shapeNode.values()].some((n) => find(n) === root)) return
      pin.net = net(pinNodes[i]!)
    })
  })
}
