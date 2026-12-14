import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * Copy-to-clipboard feedback for the viewer's copy buttons: `copied` is true for 1.5s after a copy lands.
 *
 * The timer restarts on every copy (clearing the old one, unmount included): the three hand-rolled
 * versions this replaces each set a bare `setTimeout` with no rejection handler, so a denied clipboard
 * was an unhandled rejection and a second click's feedback could clear on the first click's timer.
 * A failed copy leaves `copied` false. This tree stays self-contained, so it mirrors rather than
 * imports Half Life's `useCopyState`.
 */
export function useCopied(): readonly [boolean, (text: string) => Promise<void>] {
  const [copied, setCopied] = useState(false)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  const copy = useCallback(async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return
    }
    window.clearTimeout(timer.current)
    setCopied(true)
    timer.current = window.setTimeout(() => setCopied(false), 1500)
  }, [])

  return [copied, copy] as const
}
