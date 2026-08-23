import { isDeepStrictEqual } from 'node:util'
import type { BinanceSymbol, MarketCandle } from '../server/binance/types.ts'
import { modelConfig } from '../server/config/model.ts'
import { detectEventEpisodes } from '../server/domain/eventDetector.ts'
import {
  buildHistoricalFeatureMatrix,
  buildHistoricalUniverse,
  historicalMarketStressDiagnosticsForUniverseSizes,
  historicalMarketStressDiagnosticsLegacy,
  type HistoricalUniverseConfig,
} from '../server/research/historicalUniverse.ts'
import { runMultiEventValidation, type MultiEventResearchConfig } from '../server/research/researchPipeline.ts'

const BAR = 15 * 60_000
const T0 = 1_730_000_000_000 - (1_730_000_000_000 % BAR)
const failures: string[] = []
const ok = (condition: boolean, message: string) => { if (!condition) failures.push(message) }
const same = (actual: unknown, expected: unknown, message: string) => ok(isDeepStrictEqual(actual, expected), message)

function instrument(symbol: string): BinanceSymbol {
  return { symbol, baseAsset: symbol.replace('USDT', ''), quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' }
}

function series(rank: number): MarketCandle[] {
  const base = 100 + rank * 2
  return Array.from({ length: 520 }, (_, index) => {
    let close = base * (1 + Math.sin(index / 31 + rank) * 0.002)
    if (index === 300) close = base * (0.82 - rank * 0.004)
    if (index === 301) close = base * (0.76 - rank * 0.003)
    if (index === 302) close = base * (0.74 - rank * 0.002)
    if (index === 303) close = base * (0.75 - rank * 0.001)
    if (index >= 304) close = base * Math.min(1.08, 0.76 + (index - 304) * (0.0022 + rank * 0.00016))
    const high = index === 299 ? base * 1.04 : close * 1.003
    const low = index === 302 ? close * 0.96 : close * 0.997
    return {
      t: T0 + index * BAR, closeTime: T0 + (index + 1) * BAR - 1,
      o: close, h: high, l: low, c: close, v: 100 + rank,
      quoteVolume: (20 - rank) * 10_000, takerBuyBase: 50 + rank,
    }
  })
}

const instruments = ['BTCUSDT', 'ETHUSDT', ...Array.from({ length: 10 }, (_, index) => `ALT${index}USDT`)].map(instrument)
const candles = new Map(instruments.map((item, index) => [item.symbol, series(index)]))
const universe: HistoricalUniverseConfig = {
  universeSize: 8, liquidityLookbackDays: 1, preCrashLookbackHours: 24, emaWarmupBars: 200, intervalMs: BAR,
}
const stress = {
  medianDrawdownPct: -8, breadthDown10Pct: 40, breadthDown15Pct: 20, breadthDown20Pct: 10,
  minimumConditions: 2, requireBroadCondition: true,
}
const from = T0 + 220 * BAR
const to = T0 + 430 * BAR
const windowBars = 24
const matrix = buildHistoricalFeatureMatrix({ instruments, candles, universe, windowBars })
const sets = historicalMarketStressDiagnosticsForUniverseSizes({
  matrix, from, to,
  universeSizes: [{ key: 'TOP_4', size: 4 }, { key: 'TOP_8', size: 8 }, { key: 'ALL', size: null }],
  stress, minCoveragePct: 80,
})

for (const [key, size] of [['TOP_4', 4], ['TOP_8', 8], ['ALL', null]] as const) {
  const legacy = historicalMarketStressDiagnosticsLegacy({
    instruments, candles, from, to, universe: { ...universe, universeSize: size }, windowBars, stress, minCoveragePct: 80,
  })
  same(sets.get(key)?.diagnostics, legacy, `${key}: optimized stress diagnostics must equal legacy diagnostics`)
  const legacyEpisodes = detectEventEpisodes(legacy, 4, modelConfig.eventOnset, 8)
  const optimizedEpisodes = detectEventEpisodes(sets.get(key)!.diagnostics, 4, modelConfig.eventOnset, 8)
  same(optimizedEpisodes, legacyEpisodes, `${key}: event timestamps and episodes must be identical`)
}

const membershipTimestamp = T0 + 299 * BAR
const directUniverse = buildHistoricalUniverse({
  eventId: 'MEMBERSHIP', knownAt: membershipTimestamp - 1, instruments, candles,
  config: { ...universe, universeSize: 8 },
})
same(
  sets.get('TOP_8')?.membershipByTimestamp.get(membershipTimestamp),
  directUniverse.selected.map((item) => item.symbol),
  'point-in-time Top-8 membership must equal the exact event-universe selector',
)

const research: MultiEventResearchConfig = {
  from, to, universeSize: 8, liquidityLookbackDays: 1, evaluationHours: [4], forwardHours: [12],
  stressProfile: 'HISTORICAL_BREADTH', eventStress: stress, cooldownBars: 8, universeTimingMode: 'PRE_ONSET',
}
const fixtureModel = {
  ...modelConfig, preCrashLookbackHours: 24, eventDrawdownWindowHours: 6, eventMinCoveragePct: 80,
  eventStressExitBars: 4, minSymbolDrawdownPct: 10, structuralLowConfirmBars: 2,
}
const legacyDiagnostics = historicalMarketStressDiagnosticsLegacy({
  instruments, candles, from, to, universe, windowBars, stress, minCoveragePct: fixtureModel.eventMinCoveragePct,
})
const legacyDetection = {
  diagnostics: legacyDiagnostics,
  episodes: detectEventEpisodes(legacyDiagnostics, fixtureModel.eventStressExitBars, fixtureModel.eventOnset, research.cooldownBars),
}
const optimizedDiagnostics = sets.get('TOP_8')!.diagnostics
const optimizedDetection = {
  diagnostics: optimizedDiagnostics,
  episodes: detectEventEpisodes(optimizedDiagnostics, fixtureModel.eventStressExitBars, fixtureModel.eventOnset, research.cooldownBars),
}
ok(legacyDetection.episodes.length > 0, 'fixture must produce at least one event')

const legacyResult = await runMultiEventValidation({
  instruments, candles, model: fixtureModel, research, detection: legacyDetection, writeOutputs: false,
})
const optimizedResult = await runMultiEventValidation({
  instruments, candles, model: fixtureModel, research, detection: optimizedDetection, writeOutputs: false,
})
ok(legacyResult.observations.length > 0, 'fixture must produce factor observations')
same(optimizedResult.events, legacyResult.events, 'event timestamps and event rows must be identical')
same(optimizedResult.universeRows, legacyResult.universeRows, 'event universe membership and liquidity ranks must be identical')
same(optimizedResult.diagnostics, legacyResult.diagnostics, 'stress diagnostics must be identical')
same(optimizedResult.observations, legacyResult.observations, 'all factor values must be identical')
const h1 = (result: typeof legacyResult) => ({
  eventRows: result.factorRows.filter((row) => row.factorKey === 'recoverySlope2h' && row.evaluationHours === 4
    && row.forwardHours === 12 && row.target === 'forwardVsBtcPct'),
  aggregate: result.factorAggregate.filter((row) => row.factorKey === 'recoverySlope2h' && row.evaluationHours === 4
    && row.forwardHours === 12 && row.target === 'forwardVsBtcPct'),
})
const legacyH1 = h1(legacyResult)
ok(legacyH1.eventRows.length > 0 && legacyH1.aggregate.length > 0, 'fixture must produce H1 IC and spread rows')
same(h1(optimizedResult), legacyH1, 'H1 IC and top-bottom spread must be identical')

console.log(failures.length
  ? `✗ ${failures.length} feature-matrix regression failure(s):\n  ${failures.join('\n  ')}`
  : '✓ research feature matrix exactly matches the legacy engine')
process.exit(failures.length ? 1 : 0)
