export interface RecoveryModelConfig {
  interval: '15m'
  intervalMs: number
  historyBars: number
  maxEventHistoryBars: number
  incrementalBars: number
  eventDrawdownWindowHours: number
  eventStress: EventStressConfig
  eventMinCoveragePct: number
  eventStressExitBars: number
  eventOnset: EventOnsetConfig
  eventCooldownBars: number
  preCrashLookbackHours: number
  minSymbolDrawdownPct: number
  structuralLowConfirmBars: number
  eventCloseRecoveryPct: number
  eventCloseHoldBars: number
  volumeBaselineBars: number
  ema200RejectionBars: number
  ema200TestTolerancePct: number
  requestConcurrency: number
  requestTimeoutMs: number
  retryLimit: number
  refreshDelayMs: number
  tickerRefreshMs: number
  exchangeInfoRefreshMs: number
  excludedSymbols: string[]
  eventStartAt: number | null
  eventStressPeakAt: number | null
}

export interface EventStressConfig {
  medianDrawdownPct?: number
  breadthDown10Pct?: number
  breadthDown15Pct?: number
  breadthDown20Pct?: number
  minimumConditions: number
  requireBroadCondition?: boolean
}

export interface EventOnsetConfig {
  maxLookbackBars: number
  minBreadth10Pct: number
  minBreadthAccelerationPct: number
  maxInactiveGapBars: number
}

const parseList = (value: string | undefined) =>
  value?.split(',').map((item) => item.trim().toUpperCase()).filter(Boolean) ?? []

const parseTimestamp = (value: string | undefined, name: string): number | null => {
  if (!value) return null
  const numeric = Number(value)
  const parsed = Number.isFinite(numeric) ? numeric : Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error(`Invalid ${name}: ${value}`)
  return parsed
}

export const modelConfig: RecoveryModelConfig = {
  interval: '15m',
  intervalMs: 15 * 60_000,
  historyBars: Number(process.env.HISTORY_BARS ?? 500),
  maxEventHistoryBars: Number(process.env.MAX_EVENT_HISTORY_BARS ?? 30 * 96),
  incrementalBars: Number(process.env.INCREMENTAL_BARS ?? 5),
  eventDrawdownWindowHours: Number(process.env.EVENT_DRAWDOWN_WINDOW_HOURS ?? 6),
  eventStress: {
    medianDrawdownPct: Number(process.env.EVENT_STRESS_MEDIAN_DRAWDOWN_PCT ?? process.env.EVENT_OPEN_MEDIAN_DRAWDOWN_PCT ?? -15),
    breadthDown10Pct: Number(process.env.EVENT_STRESS_BREADTH_DOWN_10_PCT ?? 35),
    breadthDown15Pct: Number(process.env.EVENT_STRESS_BREADTH_DOWN_15_PCT ?? 15),
    breadthDown20Pct: Number(process.env.EVENT_STRESS_BREADTH_DOWN_20_PCT ?? 8),
    minimumConditions: Number(process.env.EVENT_STRESS_MINIMUM_CONDITIONS ?? 2),
  },
  eventMinCoveragePct: Number(process.env.EVENT_MIN_COVERAGE_PCT ?? 80),
  eventStressExitBars: Number(process.env.EVENT_STRESS_EXIT_BARS ?? 4),
  eventOnset: {
    maxLookbackBars: Number(process.env.EVENT_ONSET_MAX_LOOKBACK_BARS ?? 16),
    minBreadth10Pct: Number(process.env.EVENT_ONSET_MIN_BREADTH_10_PCT ?? 10),
    minBreadthAccelerationPct: Number(process.env.EVENT_ONSET_MIN_BREADTH_ACCELERATION_PCT ?? 2),
    maxInactiveGapBars: Number(process.env.EVENT_ONSET_MAX_INACTIVE_GAP_BARS ?? 1),
  },
  eventCooldownBars: Number(process.env.EVENT_COOLDOWN_BARS ?? 4),
  preCrashLookbackHours: Number(process.env.PRE_CRASH_LOOKBACK_HOURS ?? 72),
  minSymbolDrawdownPct: Number(process.env.MIN_SYMBOL_DRAWDOWN_PCT ?? 15),
  structuralLowConfirmBars: Number(process.env.STRUCTURAL_LOW_CONFIRM_BARS ?? 2),
  eventCloseRecoveryPct: Number(process.env.EVENT_CLOSE_RECOVERY_PCT ?? 95),
  eventCloseHoldBars: Number(process.env.EVENT_CLOSE_HOLD_BARS ?? 24),
  volumeBaselineBars: Number(process.env.VOLUME_BASELINE_BARS ?? 96),
  ema200RejectionBars: Number(process.env.EMA200_REJECTION_BARS ?? 3),
  ema200TestTolerancePct: Number(process.env.EMA200_TEST_TOLERANCE_PCT ?? 1),
  requestConcurrency: Number(process.env.BINANCE_CONCURRENCY ?? 8),
  requestTimeoutMs: Number(process.env.BINANCE_TIMEOUT_MS ?? 10_000),
  retryLimit: Number(process.env.BINANCE_RETRY_LIMIT ?? 4),
  refreshDelayMs: Number(process.env.MODEL_REFRESH_DELAY_MS ?? 5_000),
  tickerRefreshMs: Number(process.env.TICKER_REFRESH_MS ?? 60_000),
  exchangeInfoRefreshMs: Number(process.env.EXCHANGE_INFO_REFRESH_MS ?? 6 * 60 * 60_000),
  excludedSymbols: parseList(process.env.EXCLUDED_SYMBOLS),
  eventStartAt: parseTimestamp(process.env.EVENT_START_AT, 'EVENT_START_AT'),
  eventStressPeakAt: parseTimestamp(process.env.EVENT_STRESS_PEAK_AT, 'EVENT_STRESS_PEAK_AT'),
}

for (const key of ['historyBars', 'maxEventHistoryBars', 'incrementalBars', 'requestConcurrency',
  'structuralLowConfirmBars', 'eventCloseHoldBars', 'eventStressExitBars', 'tickerRefreshMs', 'exchangeInfoRefreshMs'] as const) {
  if (!Number.isSafeInteger(modelConfig[key]) || modelConfig[key] < 1) throw new Error(`Invalid model setting: ${key}`)
}
if (!(modelConfig.eventMinCoveragePct > 0 && modelConfig.eventMinCoveragePct <= 100) ||
    !(modelConfig.preCrashLookbackHours > 0 && Number.isSafeInteger(modelConfig.preCrashLookbackHours * 4))) {
  throw new Error('Invalid coverage or pre-crash lookback. Use a percentage in (0, 100] and whole 15m bars.')
}
