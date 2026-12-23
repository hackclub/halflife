// Half Life's one byte-size reading (lib/numbers): the tree's own copy stopped at GB and rounded
// differently, so the same file read three sizes across surfaces. The one deliberate cross-import.
export { formatBytes } from '@/lib/numbers'

export function relativeTime(iso: string | null) {
  if (!iso) return ''
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return ''
  const minutes = Math.round((Date.now() - then) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days}d ago`
  return new Date(then).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

const AGES: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 60],
  ['month', 30 * 24 * 60],
  ['week', 7 * 24 * 60],
  ['day', 24 * 60],
  ['hour', 60],
  ['minute', 1],
]
const ageFormat = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' })

// How long ago in words, the way GitHub's file list puts it: "3 days ago", "last month", "2 years ago".
export function age(iso: string | null) {
  const then = Date.parse(iso ?? '')
  if (Number.isNaN(then)) return ''
  const minutes = (Date.now() - then) / 60000
  const [unit, length] = AGES.find(([, size]) => minutes >= size) ?? ['minute', 0]
  return length ? ageFormat.format(-Math.floor(minutes / length), unit) : 'now'
}

// Likewise Half Life's one count-and-noun reading, grouped in en-US rather than the viewer's locale.
export { plural } from '@/lib/numbers'

export function formatNumber(n: number) {
  if (!Number.isFinite(n)) return String(n)
  return String(Number.isInteger(n) ? n : Number(n.toPrecision(12)))
}
