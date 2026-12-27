/**
 * The watchlist, held once for the whole app.
 *
 * Writes are per symbol and only ever follow a click. The list is never sent
 * back wholesale: a tab that failed to read it, or read it an hour ago, must
 * not be able to replace what another tab saved. Until the first read
 * succeeds the contents are unknown, so nothing can be toggled.
 */

import { createContext, use, useCallback, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Snapshot } from '@contracts/types'
import { usePollingSnapshot } from './hooks'
import { useRepository, type TerminalRepository } from './repository'
import { toError } from './errors'

export const WATCHLIST_POLL_MS = 60_000

export interface WatchlistValue {
  symbols: string[]
  /** False until the stored list has been read at least once. */
  ready: boolean
  readError: Error | null
  writeError: Error | null
  has: (symbol: string) => boolean
  /** The list is unread, or a write for this symbol is still in flight. */
  locked: (symbol: string) => boolean
  toggle: (symbol: string) => void
  reload: () => void
}

const WatchlistContext = createContext<WatchlistValue | null>(null)

export async function writeWatchlistEntry(
  repo: TerminalRepository,
  symbol: string,
  watched: boolean,
): Promise<Snapshot<string[]>> {
  if (repo.addToWatchlist && repo.removeFromWatchlist) {
    return watched ? repo.addToWatchlist(symbol) : repo.removeFromWatchlist(symbol)
  }
  // Only the in-memory mock lacks per-symbol writes. Edit a fresh read, never
  // the copy on screen.
  const current = await repo.getWatchlist()
  const others = current.data.filter((item) => item !== symbol)
  const data = watched ? [...others, symbol] : others
  await repo.setWatchlist(data)
  return { ...current, data }
}

export function WatchlistProvider({ children }: { children: ReactNode }) {
  const repo = useRepository()
  const read = usePollingSnapshot(() => repo.getWatchlist(), 'watchlist', WATCHLIST_POLL_MS)
  const [written, setWritten] = useState<Snapshot<string[]> | null>(null)
  const [writeError, setWriteError] = useState<Error | null>(null)
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set())
  // One write at a time, so the last response is also the newest list.
  const queue = useRef<Promise<void>>(Promise.resolve())
  // `pending` for the screen; this for a second click before the next render.
  const writing = useRef(new Set<string>())

  // Both carry the server's own time; a poll that started before a write can
  // therefore never undo it on screen.
  const latest = written && (!read.snapshot || written.computedAt >= read.snapshot.computedAt)
    ? written
    : read.snapshot
  const list = latest?.data ?? null
  const { reload: reloadRead } = read

  const toggle = useCallback(
    (symbol: string) => {
      if (list === null || writing.current.has(symbol)) return
      const watched = !list.includes(symbol)
      writing.current.add(symbol)
      setPending((prev) => new Set(prev).add(symbol))
      queue.current = queue.current.then(async () => {
        try {
          setWritten(await writeWatchlistEntry(repo, symbol, watched))
          setWriteError(null)
        } catch (error) {
          setWriteError(toError(error))
          // The write may have landed before the failure; ask, don't guess.
          reloadRead()
        }
        writing.current.delete(symbol)
        setPending((prev) => {
          const next = new Set(prev)
          next.delete(symbol)
          return next
        })
      })
    },
    [repo, list, reloadRead],
  )

  const reload = useCallback(() => {
    setWriteError(null)
    reloadRead()
  }, [reloadRead])

  const value = useMemo<WatchlistValue>(() => ({
    symbols: list ?? [],
    ready: list !== null,
    readError: read.error,
    writeError,
    has: (symbol) => list?.includes(symbol) ?? false,
    locked: (symbol) => list === null || pending.has(symbol),
    toggle,
    reload,
  }), [list, read.error, writeError, pending, toggle, reload])

  return <WatchlistContext value={value}>{children}</WatchlistContext>
}

export function useWatchlist(): WatchlistValue {
  const value = use(WatchlistContext)
  if (!value) throw new Error('useWatchlist must be used inside <WatchlistProvider>')
  return value
}
