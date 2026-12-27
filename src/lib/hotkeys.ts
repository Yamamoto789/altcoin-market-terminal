import { useEffect, useRef } from 'react'

export type Hotkeys = Record<string, (() => void) | undefined>

const isTyping = (target: HTMLElement | null) =>
  target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT' || target?.isContentEditable === true

/**
 * Page-level keys. Single letters are matched case-insensitively. Browser
 * shortcuts, open menus and text fields always win; Esc leaves a text field.
 */
export function useHotkeys(bindings: Hotkeys) {
  const latest = useRef(bindings)
  useEffect(() => {
    latest.current = bindings
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (isTyping(target)) {
        if (event.key === 'Escape') target?.blur()
        return
      }
      if (target?.closest?.('[role="menu"]')) return
      // A control reached with the keyboard keeps its own Enter.
      if (event.key === 'Enter' && target?.matches?.('button:focus-visible, a:focus-visible')) return
      const run = latest.current[event.key.length === 1 ? event.key.toLowerCase() : event.key]
      if (!run) return
      event.preventDefault()
      run()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
