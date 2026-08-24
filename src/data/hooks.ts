/**
 * Data hooks over `RotationRepository`.
 *
 * Two behaviours here are product decisions, not conveniences:
 *
 *  1. `keepPrevious` — a refetch never blanks the screen. New data replaces
 *     old data only once it arrives; until then the previous snapshot stays
 *     up. Blanking a table during a reconnect is a trading hazard
 *     (UI_ARCHITECTURE §5).
 *  2. Errors do not discard data. An error alongside a previous snapshot
 *     renders as a banner over frozen rows, which is what a terminal should do.
 *
 * Loading is DERIVED (`settled key !== requested key`) rather than set at the
 * top of the effect — no synchronous setState, no cascading render.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  MarketEvent,
  OverviewSnapshot,
  RotationPage,
  RotationQuery,
  Sector,
  Snapshot,
  SymbolDetail,
} from '@contracts/types'
import { useRepository } from './repository'
import { useAppData } from './app-state'

export interface AsyncResult<T> {
  /** Last successful snapshot, or null before the first one lands. */
  snapshot: Snapshot<T> | null
  data: T | null
  loading: boolean
  /** True while refetching with a previous snapshot still on screen. */
  refreshing: boolean
  error: Error | null
  reload: () => void
}

export type PresentationState = 'INITIALIZING' | 'HEALTHY' | 'PARTIAL_DATA' | 'STALE' | 'EMPTY' | 'ERROR' | 'UNSUPPORTED'

/** One display-state vocabulary for every cached v0.4 resource. */
export function presentationState<T>(result: AsyncResult<T>, empty = false): PresentationState {
  if (result.error?.message.startsWith('UNSUPPORTED:')) return 'UNSUPPORTED'
  if (result.error && !result.snapshot) return 'ERROR'
  if (result.loading && !result.snapshot) return 'INITIALIZING'
  if (result.snapshot?.stale) return 'STALE'
  if (result.error && result.snapshot) return 'PARTIAL_DATA'
  if (empty) return 'EMPTY'
  return 'HEALTHY'
}

interface Settled<T> {
  key: string
  snapshot: Snapshot<T> | null
  error: Error | null
}

function useAsync<T>(
  /**
   * `key` is the semantic request identity. `run` may be an inline callback:
   * renders update the latest callback without restarting the request. When
   * real request parameters change, callers must encode them in `key`; the
   * effect then restarts and invokes the callback from that same render.
   */
  run: () => Promise<Snapshot<T>>,
  key: string,
  enabled = true,
): AsyncResult<T> {
  const [nonce, setNonce] = useState(0)
  const requestKey = `${key}#${nonce}`
  const [settled, setSettled] = useState<Settled<T>>({ key: '', snapshot: null, error: null })
  const latestRun = useRef(run)
  useEffect(() => {
    latestRun.current = run
  }, [run])

  useEffect(() => {
    if (!enabled) return
    let live = true
    latestRun.current()
      .then((next) => {
        if (live) setSettled({ key: requestKey, snapshot: next, error: null })
      })
      .catch((e: unknown) => {
        if (!live) return
        const error = e instanceof Error ? e : new Error(String(e))
        // Keep the previous snapshot on screen behind the error.
        setSettled((prev) => ({ key: requestKey, snapshot: prev.snapshot, error }))
      })
    return () => {
      live = false
    }
  }, [requestKey, enabled])

  const done = settled.key === requestKey
  const hasData = settled.snapshot !== null
  const reload = useCallback(() => setNonce((n) => n + 1), [])

  return {
    snapshot: settled.snapshot,
    data: settled.snapshot?.data ?? null,
    loading: enabled && !done && !hasData,
    refreshing: enabled && !done && hasData,
    error: done ? settled.error : null,
    reload,
  }
}

/**
 * Shared bounded polling for v0.4 cached backend resources.
 *
 * The previous completed snapshot remains visible during refreshes and failures.
 * A missing repository capability fails once with an explicit UNSUPPORTED message;
 * page components never fall back to a raw fetch.
 */
export function usePollingSnapshot<T>(
  run: (() => Promise<Snapshot<T>>) | undefined,
  key: string,
  intervalMs: number,
  enabled = true,
): AsyncResult<T> {
  const [nonce, setNonce] = useState(0)
  const [tick, setTick] = useState(0)
  const requestKey = `${key}:${tick}:${nonce}`
  const execute = async () => {
    if (!run) throw new Error('UNSUPPORTED: repository capability is unavailable')
    return run()
  }
  const result = useAsync(execute, requestKey, enabled)

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return
    const timer = window.setInterval(() => setTick((value) => value + 1), intervalMs)
    return () => window.clearInterval(timer)
  }, [enabled, intervalMs])

  return { ...result, reload: () => setNonce((value) => value + 1) }
}

export function useActiveEvent(): AsyncResult<MarketEvent | null> {
  const app = useAppData()
  return {
    snapshot: app.eventSnapshot,
    data: app.event,
    loading: app.state === 'INITIALIZING',
    refreshing: app.refreshing,
    error: app.error,
    reload: app.reload,
  }
}

export function useOverview(eventId: string | undefined): AsyncResult<OverviewSnapshot> {
  const repo = useRepository()
  const run = useCallback(() => repo.getOverview(eventId!), [repo, eventId])
  return useAsync(run, `overview:${eventId}`, Boolean(eventId))
}

export function useRotation(query: RotationQuery | null): AsyncResult<RotationPage> {
  const repo = useRepository()
  // The serialised query IS the identity. Re-parsing it inside the callback
  // means the request can only ever carry the key it was fetched under.
  const key = query ? JSON.stringify(query) : ''
  const run = useCallback(
    () => repo.queryRotation(JSON.parse(key) as RotationQuery),
    [repo, key],
  )
  return useAsync(run, `rotation:${key}`, Boolean(query))
}

export function useMarketMap(eventId: string | undefined, sector: Sector | 'All') {
  const repo = useRepository()
  const run = useCallback(() => repo.getMarketMap(eventId!, sector), [repo, eventId, sector])
  return useAsync(run, `map:${eventId}:${sector}`, Boolean(eventId))
}

/**
 * Symbol detail, memoised per (event, symbol) for the session.
 *
 * The Rotation inspector calls this for the selected row, which doubles as a
 * prefetch: pressing Enter then opens the full detail page from cache with no
 * second wait. Row data itself never comes from here — the inspector renders
 * immediately from the row already in the table.
 */
const detailCache = new Map<string, Snapshot<SymbolDetail>>()

export function useSymbolDetail(
  eventId: string | undefined,
  symbol: string | null,
): AsyncResult<SymbolDetail> {
  const repo = useRepository()
  const key = eventId && symbol ? `${eventId}:${symbol}` : ''
  const [settled, setSettled] = useState<Settled<SymbolDetail>>({
    key: '',
    snapshot: null,
    error: null,
  })
  const [reloadNonce, setReloadNonce] = useState(0)

  useEffect(() => {
    if (!key || !eventId || !symbol) return
    // A cache hit needs no state at all — the render body reads the cache
    // directly, so there is nothing to synchronise.
    if (detailCache.has(key)) return
    let live = true
    repo
      .getSymbolDetail(eventId, symbol)
      .then((next) => {
        detailCache.set(key, next)
        if (live) setSettled({ key, snapshot: next, error: null })
      })
      .catch((e: unknown) => {
        if (!live) return
        setSettled({
          key,
          snapshot: null,
          error: e instanceof Error ? e : new Error(String(e)),
        })
      })
    return () => {
      live = false
    }
  }, [repo, key, eventId, symbol, reloadNonce])

  // A cache hit is available on the very first render, before the effect runs.
  const cached = key ? detailCache.get(key) : undefined
  const resolved = settled.key === key ? settled : null
  const snapshot = resolved?.snapshot ?? cached ?? null
  const done = Boolean(resolved) || Boolean(cached)

  const reload = useCallback(() => {
    if (key) {
      detailCache.delete(key)
      setSettled((previous) => ({ key: '', snapshot: previous.snapshot, error: null }))
      setReloadNonce((nonce) => nonce + 1)
    }
  }, [key])

  return {
    snapshot,
    data: snapshot?.data ?? null,
    loading: Boolean(key) && !done,
    refreshing: false,
    error: resolved?.error ?? null,
    reload,
  }
}

/** Watchlist lives in the repository so it survives the swap to a live one. */
export function useWatchlist() {
  const repo = useRepository()
  const [symbols, setSymbols] = useState<string[] | null>(null)

  useEffect(() => {
    let live = true
    repo.getWatchlist().then((s) => {
      if (live) setSymbols(s.data)
    })
    return () => {
      live = false
    }
  }, [repo])

  // The persist call lives OUTSIDE the updater: React invokes updaters twice
  // under StrictMode, and a write to the repository is not something to do
  // twice per click.
  const toggle = useCallback(
    (symbol: string) => {
      setSymbols((prev) => {
        const base = prev ?? []
        return base.includes(symbol) ? base.filter((s) => s !== symbol) : [...base, symbol]
      })
    },
    [],
  )

  useEffect(() => {
    if (symbols === null) return
    void repo.setWatchlist(symbols)
  }, [repo, symbols])

  const list = useMemo(() => symbols ?? [], [symbols])
  return {
    symbols: list,
    loading: symbols === null,
    toggle,
    has: (s: string) => list.includes(s),
  }
}
