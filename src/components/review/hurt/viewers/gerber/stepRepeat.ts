import {
  COORDINATE_FORMAT,
  DONE,
  GRAPHIC,
  INTERPOLATE_MODE,
  LOAD_POLARITY,
  STEP_REPEAT,
  TOOL_CHANGE,
  TRAILING,
  type Format,
  type GerberNode,
  type GerberTree,
  type ZeroSuppression,
} from '@tracespace/parser'

const MAX_NODES = 2_000_000
const CARRIED = new Set<string>([TOOL_CHANGE, LOAD_POLARITY, INTERPOLATE_MODE])

interface Layout {
  format: Format
  zeros: ZeroSuppression | null
}

function decimal(text: string, { format: [whole, fraction], zeros }: Layout) {
  if (text.includes('.')) return Number(text)
  const digits = text.replace(/^[+-]/, '')
  const padded = zeros === TRAILING ? digits.padEnd(whole + fraction, '0') : digits
  return (Number(padded) / 10 ** fraction) * (text.startsWith('-') ? -1 : 1)
}

/** The nodes of one step with every position written out, so a copy does not depend on where the last one ended. */
function* moved(block: GerberNode[], dx: number, dy: number, layout: Layout): Generator<GerberNode> {
  let [x, y] = [0, 0]
  for (const node of block) {
    if (node.type !== GRAPHIC) {
      yield node
      continue
    }
    const { coordinates } = node
    if (coordinates.x !== undefined) x = decimal(coordinates.x, layout)
    if (coordinates.y !== undefined) y = decimal(coordinates.y, layout)
    yield { ...node, coordinates: { ...coordinates, x: (x + dx).toFixed(8), y: (y + dy).toFixed(8) } }
  }
}

/** Writes out `%SR` blocks as copies, because the plotter reads the command but draws only the first step. */
export function repeatSteps(tree: GerberTree) {
  if (!tree.children.some((node) => node.type === STEP_REPEAT)) return
  const out: GerberNode[] = []
  const state = new Map<string, GerberNode>()
  let layout: Layout | null = null
  let room = MAX_NODES
  let open: { steps: { [_: string]: number }; before: GerberNode[]; block: GerberNode[] } | null = null

  const close = () => {
    if (!open || !layout) return
    const { steps, before, block } = open
    const [columns, rows] = [steps.x ?? 1, steps.y ?? 1]
    const copies = columns * rows - 1
    if (!(copies > 0) || block.length === 0) return
    const size = copies * (before.length + block.length)
    if (size > room) throw new Error('This Gerber layer repeats too many times to draw.')
    room -= size
    for (let row = 0; row < rows; row++)
      for (let column = 0; column < columns; column++) {
        if (row === 0 && column === 0) continue
        for (const node of before) out.push(node)
        for (const node of moved(block, column * (steps.i ?? 0), row * (steps.j ?? 0), layout)) out.push(node)
      }
  }

  for (const node of tree.children) {
    if (node.type === STEP_REPEAT || node.type === DONE) {
      close()
      open = node.type === STEP_REPEAT ? { steps: node.stepRepeat, before: [...state.values()], block: [] } : null
    } else open?.block.push(node)
    if (node.type === COORDINATE_FORMAT && node.format) layout = { format: node.format, zeros: node.zeroSuppression }
    if (CARRIED.has(node.type)) state.set(node.type, node)
    out.push(node)
  }
  close()
  tree.children = out
}
