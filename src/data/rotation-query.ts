/**
 * The Rotation filter bar ↔ URL ↔ query contract. Every control on the bar is
 * here, so a control that does not reach the query cannot exist.
 */

import type {
  CrashSeverity,
  EmaState,
  QuickFilter,
  RecoveryState,
  RotationQuery,
  Sector,
  SortKey,
} from '@contracts/types'
import { SECTORS } from '../design/state'

export const CRASH_VALUES: readonly CrashSeverity[] = ['MILD', 'CRASH', 'SEVERE', 'EXTREME']
export const RECOVERY_VALUES: readonly RecoveryState[] = ['CAPITULATION', 'WEAK', 'RECOVERING', 'STRONG', 'NEW_HIGH']
export const EMA_VALUES: readonly EmaState[] = [
  'LEADER', 'TREND_RECOVERED', 'HOLDING_EMA200', 'RECLAIM', 'TESTING_EMA200', 'EMA200_REJECTED', 'BOUNCE', 'BROKEN',
]
export const QUICK_VALUES: readonly QuickFilter[] = [
  'LEADERS', 'STRONG_RECOVERY', 'EMA200_RECLAIM', 'EMA200_REJECTED', 'NEW_HIGH', 'EXTREME_CRASH', 'HIGH_ALPHA', 'LOSING_BID',
]
export const SORT_VALUES: readonly SortKey[] = [
  'rotationRank', 'symbol', 'lastPrice', 'change24hPct', 'drawdownPct', 'recoveryPct', 'recoveryPercentile', 't80Hours',
  'deleveragingAlphaPct', 'alphaZ', 'vsSectorPct', 'volumeZ', 'takerBuyRatio',
]
/** Minimum 24h notional in USD millions; 0 applies no floor. */
export const LIQUIDITY_VALUES = ['0', '10', '30', '60', '100', '250'] as const
export type LiquidityFloor = (typeof LIQUIDITY_VALUES)[number]
export const DEFAULT_LIQUIDITY: LiquidityFloor = '60'

export interface RotationFilters {
  sector: Sector | 'All'
  quick: QuickFilter | undefined
  search: string
  liquidity: LiquidityFloor
  crash: CrashSeverity[]
  recovery: RecoveryState[]
  ema: EmaState[]
  sortKey: SortKey
  sortDir: 'asc' | 'desc'
}

const oneOf = <T extends string>(value: string | null, allowed: readonly T[]): T | undefined =>
  allowed.find((item) => item === value)

const manyOf = <T extends string>(value: string | null, allowed: readonly T[]): T[] => {
  const requested = new Set(value?.split(',') ?? [])
  return allowed.filter((item) => requested.has(item))
}

export const parseSector = (params: URLSearchParams): Sector | 'All' => oneOf(params.get('sector'), SECTORS) ?? 'All'

/** Unknown values in a hand-edited or outdated link fall back to the default. */
export function parseRotationFilters(params: URLSearchParams): RotationFilters {
  return {
    sector: parseSector(params),
    quick: oneOf(params.get('quick'), QUICK_VALUES),
    search: params.get('q') ?? '',
    liquidity: oneOf(params.get('liq'), LIQUIDITY_VALUES) ?? DEFAULT_LIQUIDITY,
    crash: manyOf(params.get('crash'), CRASH_VALUES),
    recovery: manyOf(params.get('rec'), RECOVERY_VALUES),
    ema: manyOf(params.get('ema'), EMA_VALUES),
    sortKey: oneOf(params.get('sort'), SORT_VALUES) ?? 'rotationRank',
    sortDir: params.get('dir') === 'desc' ? 'desc' : 'asc',
  }
}

/** The filtered universe, before a quick filter or an ordering is applied. */
export function rotationBaseQuery(eventId: string, filters: RotationFilters): RotationQuery {
  return {
    eventId,
    sector: filters.sector,
    search: filters.search || undefined,
    minLiquidityUsd: filters.liquidity === '0' ? undefined : Number(filters.liquidity) * 1e6,
    crashSeverity: filters.crash.length ? filters.crash : undefined,
    recoveryState: filters.recovery.length ? filters.recovery : undefined,
    emaState: filters.ema.length ? filters.ema : undefined,
  }
}

export function rotationQuery(eventId: string, filters: RotationFilters): RotationQuery {
  return {
    ...rotationBaseQuery(eventId, filters),
    quickFilter: filters.quick,
    sortKey: filters.sortKey,
    sortDir: filters.sortDir,
  }
}

/** Adds or removes one value of a comma-separated URL parameter. */
export function toggleValue<T extends string>(selected: readonly T[], value: T): string | null {
  const next = selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]
  return next.length ? next.join(',') : null
}
