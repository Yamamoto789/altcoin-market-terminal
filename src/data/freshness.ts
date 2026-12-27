/**
 * Freshness, derived only from what the backend published. Nothing here
 * assumes health: with no evidence the answer is CONNECTING or UNKNOWN,
 * never LIVE.
 */

import type { AppDataState, FeedStatus, HealthStatus } from '@contracts/types'
import type { DataSource } from './source'

/** Same threshold as the API envelope's own `stale` flag. */
export const SNAPSHOT_STALE_MS = 20 * 60_000
export const DEFAULT_COVERAGE_FLOOR_PCT = 80
const BAR_MS = 15 * 60_000

export type FeedHealth = 'DEMO' | 'CONNECTING' | 'LIVE' | 'STALE' | 'DEGRADED' | 'DISCONNECTED'

export interface FeedHealthInput {
  source: DataSource
  /** null until the first health response settles. */
  feed: FeedStatus | null
  health: HealthStatus | null
  /** The active-event envelope's `stale` flag. */
  snapshotStale: boolean
  now: number
}

export type CoverageState = 'OK' | 'LOW' | 'UNKNOWN'

export function coverageState(
  loaded: number | null | undefined,
  discovered: number | null | undefined,
  floorPct = DEFAULT_COVERAGE_FLOOR_PCT,
): CoverageState {
  if (loaded == null || !discovered) return 'UNKNOWN'
  return (loaded / discovered) * 100 >= floorPct ? 'OK' : 'LOW'
}

/**
 * A reachable API is not a live market feed: the backend can answer in 5ms
 * while serving hour-old candles. LIVE therefore needs a reachable API, a
 * healthy model, recent data AND enough of the universe loaded.
 */
export function deriveFeedHealth({ source, feed, health, snapshotStale, now }: FeedHealthInput): FeedHealth {
  if (source === 'mock') return 'DEMO'
  if (!feed) return 'CONNECTING'
  if (feed.state === 'DISCONNECTED') return 'DISCONNECTED'
  if (feed.state === 'STALE') return 'STALE'
  if (!health) return 'CONNECTING'
  if (health.lastError) return 'DEGRADED'
  if (health.computedAt === null) return !health.ready || health.building ? 'CONNECTING' : 'DEGRADED'
  // The backend also reports not-ready once its data ages out, so age decides
  // between "still starting" and "stopped updating".
  if (snapshotStale || now - health.computedAt > SNAPSHOT_STALE_MS) return 'STALE'
  if (!health.ok || !health.ready || health.computedAt > now) return 'DEGRADED'
  return coverageState(health.universe.loaded, health.universe.discovered) === 'OK' ? 'LIVE' : 'DEGRADED'
}

export type EventVerdict = 'ACTIVE' | 'PENDING' | 'NONE' | 'UNKNOWN'

/**
 * "No event" is a finding, and it needs the same evidence an event would:
 * current data and enough of the universe. PENDING is a detected event whose
 * recovery baseline is not confirmed yet — emphatically not "no event".
 */
export function deriveEventVerdict(state: AppDataState, health: HealthStatus | null, feed: FeedHealth): EventVerdict {
  if (state === 'ACTIVE_EVENT') return 'ACTIVE'
  if (state !== 'NO_ACTIVE_EVENT') return 'UNKNOWN'
  if (health?.pendingEventId) return 'PENDING'
  return feed === 'LIVE' || feed === 'DEMO' ? 'NONE' : 'UNKNOWN'
}

/** The next 15m close after `now` — from the clock, not from the last snapshot. */
export function nextBarClose(now: number): number {
  return (Math.floor(now / BAR_MS) + 1) * BAR_MS
}

/**
 * The session clock. Live data is read against real time, so the header is
 * the actual UTC time and data age is stated separately. The mock is pinned
 * to a fixed instant, so its clock advances from that instant instead.
 * `anchoredAt` is the wall time at which `anchor` was first seen: re-anchoring
 * restarts the elapsed part rather than adding to it.
 */
export function sessionTime(
  source: DataSource,
  anchor: number | null,
  anchoredAt: number,
  now: number,
): number | null {
  if (anchor === null) return null
  return source === 'mock' ? anchor + Math.max(0, now - anchoredAt) : now
}
