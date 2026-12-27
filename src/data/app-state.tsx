import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type {
  AppDataState,
  HealthStatus,
  MarketEvent,
  Snapshot,
} from '@contracts/types'
import { useDataSource, useFeedStatus, useNow, useRepository } from './repository'
import { deriveEventVerdict, deriveFeedHealth, type EventVerdict, type FeedHealth } from './freshness'
import { toError } from './errors'

export const APP_POLL_INTERVAL_MS = 30_000

export interface AppStateInput {
  health: HealthStatus | null
  event: MarketEvent | null
  healthPending: boolean
  eventPending: boolean
  healthError: Error | null
  eventError: Error | null
}

/** Pure, first-match state contract from the approved v0.1.1 design. */
export function deriveAppDataState(input: AppStateInput): AppDataState {
  if (input.healthError || input.health?.lastError) return 'ERROR'
  if (input.healthPending || !input.health) return 'INITIALIZING'
  // INITIALIZING means nothing has been computed yet. Later rebuilds, and data
  // that has aged out (also reported as not ready), are freshness problems:
  // they must not blank a screen that has a snapshot to show.
  if (input.health.computedAt === null && (!input.health.ready || input.health.building)) return 'INITIALIZING'
  if (input.eventPending) return 'INITIALIZING'
  if (input.eventError) return 'ERROR'
  if (input.event !== null) return 'ACTIVE_EVENT'
  return 'NO_ACTIVE_EVENT'
}

interface AppDataContextValue {
  state: AppDataState
  health: HealthStatus | null
  eventSnapshot: Snapshot<MarketEvent | null> | null
  event: MarketEvent | null
  error: Error | null
  refreshing: boolean
  lastPolledAt: number | null
  reload: () => void
}

const AppDataContext = createContext<AppDataContextValue | null>(null)

export function AppDataProvider({ children }: { children: ReactNode }) {
  const repository = useRepository()
  const [health, setHealth] = useState<HealthStatus | null>(null)
  const [eventSnapshot, setEventSnapshot] = useState<Snapshot<MarketEvent | null> | null>(null)
  const [healthError, setHealthError] = useState<Error | null>(null)
  const [eventError, setEventError] = useState<Error | null>(null)
  const [initialPending, setInitialPending] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [lastPolledAt, setLastPolledAt] = useState<number | null>(null)
  const [nonce, setNonce] = useState(0)

  const reload = useCallback(() => setNonce((value) => value + 1), [])

  useEffect(() => {
    let live = true
    let running = false

    const poll = async (initial = false) => {
      if (running) return
      running = true
      if (!initial && live) setRefreshing(true)
      const [healthResult, eventResult] = await Promise.allSettled([
        repository.getHealth(),
        repository.getActiveEvent(),
      ])
      if (!live) return

      if (healthResult.status === 'fulfilled') {
        setHealth(healthResult.value)
        setHealthError(null)
      } else {
        setHealthError(toError(healthResult.reason))
      }
      if (eventResult.status === 'fulfilled') {
        setEventSnapshot(eventResult.value)
        setEventError(null)
      } else {
        setEventError(toError(eventResult.reason))
      }
      setLastPolledAt(Date.now())
      setInitialPending(false)
      setRefreshing(false)
      running = false
    }

    void poll(true)
    const timer = window.setInterval(() => void poll(), APP_POLL_INTERVAL_MS)
    return () => {
      live = false
      window.clearInterval(timer)
    }
  }, [repository, nonce])

  const event = eventSnapshot?.data ?? null
  const state = deriveAppDataState({
    health,
    event,
    healthPending: initialPending,
    eventPending: initialPending,
    healthError,
    eventError,
  })
  const error = useMemo(
    () => healthError ?? eventError ?? (health?.lastError ? new Error(health.lastError) : null),
    [healthError, eventError, health],
  )

  const value = useMemo<AppDataContextValue>(() => ({
    state,
    health,
    eventSnapshot,
    event,
    error,
    refreshing,
    lastPolledAt,
    reload,
  }), [state, health, eventSnapshot, event, error, refreshing, lastPolledAt, reload])

  return <AppDataContext value={value}>{children}</AppDataContext>
}

export function useAppData(): AppDataContextValue {
  const value = use(AppDataContext)
  if (!value) throw new Error('useAppData must be used inside <AppDataProvider>')
  return value
}

/** One verdict on data freshness, shared by the header and the Overview monitor. */
export function useFeedHealth(): FeedHealth {
  const { health, eventSnapshot } = useAppData()
  const source = useDataSource()
  const feed = useFeedStatus()
  const now = useNow(5_000)
  return deriveFeedHealth({ source, feed, health, snapshotStale: eventSnapshot?.stale ?? false, now })
}

export function useEventVerdict(): EventVerdict {
  const { state, health } = useAppData()
  return deriveEventVerdict(state, health, useFeedHealth())
}
