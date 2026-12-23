import type { BoardLayer } from '../model'

// A KiCad layer name's kind and side, for formats that map their own layers onto KiCad's.
export function kicadLayer(name: string, label?: string): BoardLayer {
  const layer = (kind: BoardLayer['kind'], side: BoardLayer['side']): BoardLayer =>
    label && label !== name ? { name, kind, side, label } : { name, kind, side }
  if (/^In\d+\.Cu$/.test(name)) return layer('copper', 'inner')
  const sided = /^([FB])\.(\w+)$/.exec(name)
  if (sided) {
    const side = sided[1] === 'F' ? 'top' : 'bottom'
    const kinds: Record<string, BoardLayer['kind']> = {
      Cu: 'copper',
      Mask: 'mask',
      Paste: 'paste',
      SilkS: 'silk',
      Adhes: 'adhesive',
      Fab: 'fab',
      CrtYd: 'courtyard',
    }
    return layer(kinds[sided[2]] ?? 'user', side)
  }
  if (name === 'Edge.Cuts') return layer('edge', 'none')
  if (name === 'Margin') return layer('margin', 'none')
  return layer('user', 'none')
}

// Layers are created as items first land on them, so a board lists only the layers it uses.
export class LayerTable {
  layers: BoardLayer[] = []
  #index = new Map<string, number>()
  #labels = new Map<string, Set<string>>()

  // A key other than the name keeps a second layer of the same KiCad kind apart, such as one format layer that can be
  // shown and hidden on its own.
  get(name: string, label?: string, key = name) {
    let index = this.#index.get(key)
    if (index === undefined) {
      index = this.layers.length
      this.layers.push(kicadLayer(name))
      this.#index.set(key, index)
    }
    if (label && label !== name) {
      let labels = this.#labels.get(key)
      if (!labels) this.#labels.set(key, (labels = new Set()))
      if (!labels.has(label)) {
        labels.add(label)
        this.layers[index].label = [...labels].join(', ')
      }
    }
    return index
  }

  has(name: string) {
    return this.#index.has(name)
  }
}
