import type { Design } from '../pcb/model'
export function extractKiCad(sources: { name: string; text: string }[]): Promise<Design>
export function strokeText(
  text: string,
  x: number,
  y: number,
  options: {
    size: number
    thickness?: number
    angle?: number
    h?: 'left' | 'center' | 'right'
    v?: 'top' | 'center' | 'bottom'
    mirror?: boolean
    italic?: boolean
  },
): Float64Array[]
