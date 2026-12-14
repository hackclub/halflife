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

// Likewise Half Life's one count-and-noun reading, grouped in en-US rather than the viewer's locale.
export { plural } from '@/lib/numbers'

export function formatNumber(n: number) {
  if (!Number.isFinite(n)) return String(n)
  return String(Number.isInteger(n) ? n : Number(n.toPrecision(12)))
}
