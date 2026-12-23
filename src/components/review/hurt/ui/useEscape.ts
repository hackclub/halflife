import { useEffect, useRef } from 'react'

// Escape closes whatever was opened last: menus, panels, selections and tool modes each register while open.
const open: { close: () => void }[] = []

function press(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing || !open.length) return
  event.preventDefault()
  event.stopPropagation()
  open[open.length - 1].close()
}

export function useEscape(active: boolean, close: () => void) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!active) return
    const entry = { close: () => latest.current() }
    if (!open.length) document.addEventListener('keydown', press, true)
    open.push(entry)
    return () => {
      open.splice(open.indexOf(entry), 1)
      if (!open.length) document.removeEventListener('keydown', press, true)
    }
  }, [active])
}
