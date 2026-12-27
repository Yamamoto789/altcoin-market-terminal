/**
 * Data hooks over `RotationRepository`.
 *
 * Three behaviours here are product decisions, not conveniences:
 *
 *  1. `keepPrevious`, within one identity — a refetch never blanks the screen.
 *     New data replaces old data only once it arrives (UI_ARCHITECTURE §5).
 *  2. Never across identities. Once the symbol, event or filter changes, the
 *     previous answer belongs to a different question; it is not shown, not
 *     even behind an error.
 *  3. Errors do not discard data. An error alongside a previous snapshot of
 *     the same identity renders as a banner over frozen rows.
 *
 * Loading is DERIVED (nothing settled for this key yet) rather than set at the
 * top of the effect — no synchronous setState, no cascading render.
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  MarketEvent,
  OverviewSnapshot,
  QuickFilter,
  RotationPage,
  RotationQuery,
  Sector,
  Snapshot,
  SymbolDetail,
} from '@contracts/types'
import { useRepository, type TerminalRepository } from './repository'
import { useAppData } from './app-state'
import { ApiError, isNotFound, toError } from './errors'

export interface AsyncResult<T> {
  /** Last successful snapshot for THIS key, or null before the first one lands. */
  snapshot: Snapshot<T> | null
  data: T | null
  /** Nothing has settled for this key yet. */
  loading: boolean
  /** True while refetching with a previous outcome still on screen. */
  refreshing: boolean
  /** Outcome of the latest settled request; it survives until one succeeds. */
  error: Error | null
  reload: () => void
}

export type PresentationState = 'INITIALIZING' | 'HEALTHY' | 'STALE' | 'EMPTY' | 'ERROR' | 'UNSUPPORTED'

/** One display-state vocabulary for every cached v0.4 resource. */
export function presentationState<T>(result: AsyncResult<T>, empty = false): PresentationState {
  if (result.error?.message.startsWith('UNSUPPORTED:')) return 'UNSUPPORTED'
  if (result.error && !result.snapshot) return 'ERROR'
  if (result.loading) return 'INITIALIZING'
  // Never requested: the mounted repository does not offer this resource.
  if (!result.snapshot) return 'UNSUPPORTED'
  // A failed refresh freezes the last snapshot, whatever its own flag said.
  if (result.snapshot?.stale || result.error) return 'STALE'
  if (empty) return 'EMPTY'
  return 'HEALTHY'
}

/** Resources without their own cadence still recover by themselves after a failure. */
export const ERROR_RETRY_MS = 30_000

interface AsyncOptions {
  enabled?: boolean
  /**
   * Version of the same resource, e.g. the event snapshot's `computedAt`.
   * A new revision refetches while the previous one stays on screen.
   */
  revision?: string | number | null
  pollMs?: number
}

interface Settled<T> {
  key: string
  request: string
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
  run: (() => Promise<Snapshot<T>>) | undefined,
  key: string,
  { enabled = true, revision = null, pollMs = 0 }: AsyncOptions = {},
): AsyncResult<T> {
  const [attempt, setAttempt] = useState(0)
  const requestKey = `${key}@${revision ?? ''}#${attempt}`
  const [settled, setSettled] = useState<Settled<T>>({ key: '', request: '', snapshot: null, error: null })
  const latestRun = useRef(run)
  const inFlight = useRef<string | null>(null)
  const supported = run !== undefined
  useEffect(() => {
    latestRun.current = run
  }, [run])

  useEffect(() => {
    if (!enabled) return
    let live = true
    inFlight.current = requestKey
    const execute = async () => {
      if (!latestRun.current) throw new ApiError('UNSUPPORTED: repository capability is unavailable', 'UNSUPPORTED')
      return latestRun.current()
    }
    execute()
      .then((next) => {
        if (live) setSettled({ key, request: requestKey, snapshot: next, error: null })
      })
      .catch((e: unknown) => {
        if (!live) return
        setSettled((prev) => ({
          key,
          request: requestKey,
          snapshot: prev.key === key ? prev.snapshot : null,
          error: toError(e),
        }))
      })
      .finally(() => {
        if (inFlight.current === requestKey) inFlight.current = null
      })
    return () => {
      live = false
    }
  }, [key, requestKey, enabled])

  // A tick never supersedes a request that is still running. Restarting it
  // would discard every answer slower than the interval, forever.
  useEffect(() => {
    if (!enabled || !supported || pollMs <= 0) return
    const timer = window.setInterval(() => {
      if (inFlight.current === null) setAttempt((value) => value + 1)
    }, pollMs)
    return () => window.clearInterval(timer)
  }, [enabled, supported, pollMs])

  const current = settled.key === key ? settled : null
  const error = current?.error ?? null
  const needsRetry = enabled && supported && pollMs <= 0 && error !== null
  useEffect(() => {
    if (!needsRetry) return
    const timer = window.setTimeout(() => setAttempt((value) => value + 1), ERROR_RETRY_MS)
    return () => window.clearTimeout(timer)
  }, [needsRetry, requestKey])

  const reload = useCallback(() => setAttempt((value) => value + 1), [])
  const done = settled.request === requestKey

  return {
    snapshot: current?.snapshot ?? null,
    data: current?.snapshot?.data ?? null,
    loading: enabled && current === null,
    refreshing: enabled && !done && current !== null,
    error,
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
  return useAsync(run, key, { enabled, pollMs: intervalMs })
}

/* ── event scope ───────────────────────────────────────────────────── */

export interface EventScope {
  event: MarketEvent | null
  /** The URL pins an event other than the one currently active. */
  historical: boolean
  /** Moves whenever the backend publishes a new snapshot of this event. */
  revision: number | null
  loading: boolean
  notFound: boolean
  error: Error | null
  reload: () => void
}

async function fetchEvent(repo: TerminalRepository, id: string): Promise<Snapshot<MarketEvent>> {
  if (repo.getEvent) return repo.getEvent(id)
  const archive = await repo.listEvents(100)
  const event = archive.data.find((item) => item.id === id)
  if (!event) throw new ApiError(`NOT_FOUND: ${id}`, 'EVENT_NOT_FOUND', 404)
  return { ...archive, data: event }
}

/**
 * Resolves `?event=` once for every event-relative page. A pinned event that
 * is loading, missing or failed is reported as exactly that — it never falls
 * through to "no active event", which would be a statement about the market.
 */
export function useEventScope(requestedId: string | null): EventScope {
  const app = useAppData()
  const repo = useRepository()
  const historical = requestedId !== null && requestedId !== app.event?.id
  const pinned = useAsync(() => fetchEvent(repo, requestedId!), `event:${requestedId}`, { enabled: historical })
  if (!historical) {
    return {
      event: app.event,
      historical: false,
      revision: app.eventSnapshot?.computedAt ?? null,
      loading: app.state === 'INITIALIZING',
      notFound: false,
      error: app.error,
      reload: app.reload,
    }
  }
  return {
    event: pinned.data,
    historical: true,
    revision: pinned.snapshot?.computedAt ?? null,
    loading: pinned.loading,
    notFound: isNotFound(pinned.error),
    error: pinned.error,
    reload: pinned.reload,
  }
}

/**
 * An archived event's reads are old by definition, so the envelope's `stale`
 * flag says nothing about them. Failures still count.
 */
function asArchived<T>(result: AsyncResult<T>, archived: boolean): AsyncResult<T> {
  if (!archived || !result.snapshot?.stale) return result
  return { ...result, snapshot: { ...result.snapshot, stale: false } }
}

/* ── event-relative reads ──────────────────────────────────────────── */

export function useEventStructure(scope: EventScope) {
  const repo = useRepository()
  const id = scope.event?.id
  const result = useAsync(
    repo.getEventStructure ? () => repo.getEventStructure!(id!) : undefined,
    `event-structure:${id}`,
    { enabled: scope.historical && Boolean(id && repo.getEventStructure), revision: scope.revision },
  )
  return asArchived(result, true)
}

export function useOverview(eventId: string | undefined, revision: number | null): AsyncResult<OverviewSnapshot> {
  const repo = useRepository()
  return useAsync(() => repo.getOverview(eventId!), `overview:${eventId}`, { enabled: Boolean(eventId), revision })
}

export function useRotation(
  query: RotationQuery | null,
  revision: number | null,
  archived = false,
): AsyncResult<RotationPage> {
  const repo = useRepository()
  // The serialised query IS the identity.
  const key = query ? JSON.stringify(query) : ''
  const result = useAsync(() => repo.queryRotation(query!), `rotation:${key}`, { enabled: Boolean(query), revision })
  return asArchived(result, archived)
}

export type QuickFilterCounts = Partial<Record<QuickFilter, number>>

/**
 * Chip counts come from the repository's own predicates — one query per
 * filter rather than a second copy of the rules in the UI. If any query
 * fails the counts are unavailable; a failed count is not a zero.
 */
export function useQuickFilterCounts(
  query: RotationQuery | null,
  filters: readonly QuickFilter[],
  revision: number | null,
): AsyncResult<QuickFilterCounts> {
  const repo = useRepository()
  const run = async (): Promise<Snapshot<QuickFilterCounts>> => {
    const pages = await Promise.all(
      filters.map((quickFilter) => repo.queryRotation({ ...query!, quickFilter, limit: 0 })),
    )
    return {
      data: Object.fromEntries(filters.map((key, index) => [key, pages[index].data.matched])),
      computedAt: Math.min(...pages.map((page) => page.computedAt)),
      stale: pages.some((page) => page.stale),
    }
  }
  return useAsync(run, `counts:${query ? JSON.stringify(query) : ''}`, { enabled: Boolean(query), revision })
}

export function useMarketMap(
  eventId: string | undefined,
  sector: Sector | 'All',
  revision: number | null,
  archived = false,
  minLiquidityUsd = 0,
) {
  const repo = useRepository()
  const result = useAsync(() => repo.getMarketMap(eventId!, sector, minLiquidityUsd), `map:${eventId}:${sector}:${minLiquidityUsd}`, {
    enabled: Boolean(eventId),
    revision,
  })
  return asArchived(result, archived)
}

/**
 * Symbol detail, memoised per (event, symbol) at one event revision.
 *
 * The Rotation inspector calls this for the selected row, which doubles as a
 * prefetch: pressing Enter then opens the full detail page from cache with no
 * second wait. When the event publishes a new snapshot the cached entry is
 * shown only until its replacement arrives.
 */
interface CachedDetail {
  revision: number | null
  snapshot: Snapshot<SymbolDetail>
}
const DETAIL_CACHE_LIMIT = 60
const detailCaches = new WeakMap<TerminalRepository, Map<string, CachedDetail>>()

function detailCacheOf(repo: TerminalRepository): Map<string, CachedDetail> {
  const existing = detailCaches.get(repo)
  if (existing) return existing
  const created = new Map<string, CachedDetail>()
  detailCaches.set(repo, created)
  return created
}

async function fetchDetail(
  repo: TerminalRepository,
  eventId: string,
  symbol: string,
  key: string,
  revision: number | null,
): Promise<Snapshot<SymbolDetail>> {
  const snapshot = await repo.getSymbolDetail(eventId, symbol)
  const cache = detailCacheOf(repo)
  cache.delete(key)
  cache.set(key, { revision, snapshot })
  if (cache.size > DETAIL_CACHE_LIMIT) cache.delete(cache.keys().next().value!)
  return snapshot
}

export function useSymbolDetail(
  eventId: string | undefined,
  symbol: string | null,
  revision: number | null,
  archived = false,
): AsyncResult<SymbolDetail> {
  const repo = useRepository()
  const key = eventId && symbol ? `detail:${eventId}:${symbol}` : ''
  const cached = key ? detailCacheOf(repo).get(key) : undefined
  // A current cache hit needs no request at all; it is there on first render.
  const hit = cached !== undefined && cached.revision === revision
  const result = useAsync(() => fetchDetail(repo, eventId!, symbol!, key, revision), key, {
    enabled: Boolean(key) && !hit,
    revision,
  })
  const snapshot = hit ? cached.snapshot : result.snapshot ?? cached?.snapshot ?? null

  const { reload: restart } = result
  const reload = useCallback(() => {
    detailCacheOf(repo).delete(key)
    restart()
  }, [repo, key, restart])

  return asArchived({
    snapshot,
    data: snapshot?.data ?? null,
    loading: result.loading && snapshot === null,
    refreshing: result.refreshing || (result.loading && snapshot !== null),
    error: hit ? null : result.error,
    reload,
  }, archived)
}
