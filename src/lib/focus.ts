/**
 * Keyboard access for the dense tables. A table is one tab stop: Tab reaches
 * the selected row (or the first), the arrows move between rows, and Enter or
 * Space does what a click does.
 */

import { useCallback, useEffect, useRef, type KeyboardEvent } from 'react'

/** The row Tab lands on: the selected one when it is listed, else the first. */
export function tabStop(keys: readonly string[], selected: string | null | undefined): string | null {
  return keys.find((key) => key === selected) ?? keys[0] ?? null
}

const isRow = (element: Element | null): element is HTMLElement => Boolean(element?.hasAttribute('tabindex'))

function rowTarget(row: HTMLElement, key: string): Element | null | undefined {
  switch (key) {
    case 'ArrowDown':
    case 'j':
      return row.nextElementSibling
    case 'ArrowUp':
    case 'k':
      return row.previousElementSibling
    case 'Home':
      return row.parentElement?.firstElementChild
    case 'End':
      return row.parentElement?.lastElementChild
    default:
      return undefined
  }
}

export interface RowProps {
  tabIndex: 0 | -1
  'aria-current': 'true' | undefined
  onClick: () => void
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void
}

/** Spread onto a clickable `<tr>`. Controls inside the row keep their own keys. */
export function rowProps({ tabbable, selected, activate }: {
  tabbable: boolean
  selected?: boolean
  activate: () => void
}): RowProps {
  return {
    tabIndex: tabbable ? 0 : -1,
    'aria-current': selected ? 'true' : undefined,
    onClick: activate,
    onKeyDown: (event) => {
      if (event.target !== event.currentTarget || event.metaKey || event.ctrlKey || event.altKey) return
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        activate()
        return
      }
      const target = rowTarget(event.currentTarget, event.key.length === 1 ? event.key.toLowerCase() : event.key)
      if (target === undefined) return
      event.preventDefault()
      if (isRow(target)) target.focus()
    },
  }
}

/** A scrolling region without focusable content still has to scroll by keyboard. */
export const scrollRegion = (label: string) => ({ role: 'region', tabIndex: 0, 'aria-label': label }) as const

const REMOVES = '[data-removes]'

/**
 * Removing a row also removes the button that was pressed, which would drop
 * keyboard focus back to the top of the page. Put `ref` on the list, mark its
 * remove buttons `data-removes`, and call `removing` when one is pressed; focus
 * then lands on the next row's button, or on the list once it is empty.
 */
export function useRemovalFocus<T extends HTMLElement>(count: number) {
  const ref = useRef<T>(null)
  const pending = useRef<{ index: number; count: number } | null>(null)
  const removing = useCallback((button: Element) => {
    pending.current = { index: [...(ref.current?.querySelectorAll(REMOVES) ?? [])].indexOf(button), count }
  }, [count])
  useEffect(() => {
    if (!pending.current || count >= pending.current.count) return
    const { index } = pending.current
    pending.current = null
    // The user has already moved on; do not pull them back.
    if (document.activeElement && document.activeElement !== document.body) return
    const left = ref.current?.querySelectorAll<HTMLElement>(REMOVES)
    ;(left?.[Math.min(index, left.length - 1)] ?? ref.current)?.focus()
  }, [count])
  return { ref, removing }
}
