import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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
import { cooldownStressRows, historicalCooldownStress, runMultiEventValidation, type MultiEventResearchConfig } from '../server/research/researchPipeline.ts'
import { forwardOutcome, summarizeEma, summarizeFactors } from '../server/research/factorValidation.ts'
import { aggregateEmaEvents, interactionTests } from '../server/research/multiEventValidation.ts'
import { reserveReplayOutput, writeResearchOutput } from '../server/research/cli.ts'
import { lastClosedOpen } from '../server/research/historyLoader.ts'
import { readDevelopmentReports, replayCacheInventory } from '../server/research/replayInputs.ts'
import { sourceTreeHash } from '../server/research/oosValidation.ts'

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

assert.deepEqual(directUniverse.selected.map((item) => item.symbol),
  Array.from({ length: 8 }, (_, index) => `ALT${index}USDT`))
const sparse = new Map(candles)
sparse.set('ALT0USDT', candles.get('ALT0USDT')!.filter((bar) => bar.t !== membershipTimestamp))
const sparseSet = historicalMarketStressDiagnosticsForUniverseSizes({
  matrix: buildHistoricalFeatureMatrix({ instruments, candles: sparse, universe, windowBars }),
  from: membershipTimestamp, to: membershipTimestamp + BAR,
  universeSizes: [{ key: 'TOP_2', size: 2 }], stress, minCoveragePct: 80,
}).get('TOP_2')!
assert.deepEqual(sparseSet.membershipByTimestamp.get(membershipTimestamp), ['ALT0USDT', 'ALT1USDT'])
assert.equal(sparseSet.diagnostics[0].coveragePct, 50)
assert.equal(sparseSet.diagnostics[0].sufficientCoverage, false)
assert.deepEqual(sparseSet.membershipByTimestamp.get(membershipTimestamp + BAR), ['ALT1USDT', 'ALT2USDT'])
assert.deepEqual(sparseSet.diagnostics, historicalMarketStressDiagnosticsLegacy({
  instruments, candles: sparse, from: membershipTimestamp, to: membershipTimestamp + BAR,
  universe: { ...universe, universeSize: 2 }, windowBars, stress, minCoveragePct: 80,
}))

const damaged = series(2)
damaged[5].quoteVolume = NaN
const recovered = buildHistoricalFeatureMatrix({
  instruments: [instrument('ALT0USDT')], candles: new Map([['ALT0USDT', damaged]]), universe, windowBars,
}).series[0].liquidity
assert.equal(recovered.has(T0 + 205 * BAR), false)
assert.equal(recovered.has(T0 + 206 * BAR), true)

const pathBars = series(3).slice(0, 6)
const asOf = pathBars[1].closeTime
assert.equal(lastClosedOpen(asOf), pathBars[1].t)
assert.equal(lastClosedOpen(asOf - 1), pathBars[0].t)
assert.equal(forwardOutcome(pathBars, asOf, 1, BAR)?.window.length, 4)
for (const missing of [1, 3, 5]) {
  assert.equal(forwardOutcome(pathBars.filter((_, index) => index !== missing), asOf, 1, BAR), null)
}
assert.equal(forwardOutcome([...pathBars.slice(0, 3), pathBars[2], ...pathBars.slice(4)], asOf, 1, BAR), null)
assert.equal(forwardOutcome(pathBars.map((bar, index) => index === 3 ? { ...bar, h: NaN } : bar), asOf, 1, BAR), null)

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
assert.equal(optimizedResult.summary.modelVersion, 'recovery-1')
assert.match(optimizedResult.summary.softwareVersion, /^\d+\.\d+\.\d+$/)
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

const sample = optimizedResult.observations.find((row) => row.forwardReturnPct !== null)!
const isoId = new Date(sample.eventDetectedAt).toISOString()
const nullableRows = Array.from({ length: 10 }, (_, index) => ({
  ...sample, eventId: isoId, forwardVsBtcPct: index === 0 ? 1 : null, forwardVsEthPct: null,
  forwardVsSectorPct: null, pointInTimeUniverseMedianForwardReturn: null, volumeZ: null,
}))
const [ema] = summarizeEma(nullableRows)
assert.equal(ema.hitRateVsBtcPct, 100)
assert.equal(ema.hitRateVsEthPct, null)
assert.equal(ema.hitRateVsPointInTimeUniversePct, null)
assert.equal(aggregateEmaEvents([ema])[0].medianEventForwardVsBtcPct, 1)
assert.equal(aggregateEmaEvents([ema])[0].medianHitRateVsSectorPct, null)
const factors = summarizeFactors(nullableRows, optimizedResult.coverageRows.map((row) => ({ ...row, eventId: isoId })))
assert.equal(factors.find((row) => row.factorKey === 'volumeZ')?.factorAvailable, 0)
assert.equal(factors.find((row) => row.target === 'forwardReturnPct')?.topHitRateVsEthPct, null)
const h2 = interactionTests(nullableRows).find((row) => row.scope === 'EVENT_EQUAL' && row.hypothesis === 'B_RETENTION_AND_EMA_HOLD')
assert.equal(h2?.eventCount, 0)
assert.equal(h2?.medianEventSpread, null)

// Exercise the writer and digest only against a disposable synthetic tree.
const previous = process.cwd()
const scratch = await mkdtemp(path.join(os.tmpdir(), 'research-integrity-'))
try {
  process.chdir(scratch)
  await assert.rejects(readDevelopmentReports({ from, to }), (error: Error) =>
    ['research-summary.json', 'events.csv', 'event-stress-diagnostics.csv', 'interaction-tests.csv']
      .every(file => error.message.includes(`research/output/multi-event/${file}`)))
  assert.deepEqual((await replayCacheInventory()).map(cache => cache.files), [0, 0])
  assert.deepEqual(await readdir(scratch), [], 'checking missing reports must not create cache or output directories')

  // Detect two distinct crashes and load the actual reports from the disposable run.
  const second = 520 * BAR
  const paired = new Map([...candles].map(([symbol, rows]) => [symbol, [
    ...rows, ...rows.map(bar => ({ ...bar, t: bar.t + second, closeTime: bar.closeTime + second })),
  ]]))
  const pairedRun = await runMultiEventValidation({
    instruments, candles: paired, model: fixtureModel, research: { ...research, to: to + second },
  })
  const reports = await readDevelopmentReports({ from, to: to + second })
  assert.equal(reports.developmentSummary.eventsUsable, 2)
  assert.equal(reports.developmentEvents.length, 2)
  assert.equal(reports.developmentEvents[1].eventId, pairedRun.events[1].eventId)
  assert.notEqual(reports.developmentEvents[0].eventId, reports.developmentEvents[1].eventId)
  assert.equal(reports.developmentDiagnostics.length, pairedRun.diagnostics.length)
  assert.equal(reports.developmentInteractions.length, pairedRun.interactions.length)
  assert.equal(reports.developmentEvents[0].cooldownStatus, 'COMPLETE')
  assert.equal(reports.developmentEvents[0].cooldownStressWaves, '0')
  await assert.rejects(readDevelopmentReports({ from, to }), /date range/)
  await writeFile('research/output/multi-event/events.csv', '')
  await assert.rejects(readDevelopmentReports({ from, to: to + second }), /inconsistent events.csv count/)
  assert.deepEqual(await readdir('research/output'), ['multi-event'])

  // A deeper second crash inside a one-day cooldown stays outside the event and
  // its factors, but the event summary, wave table and JSON all disclose it.
  const secondCrash = new Map(instruments.map((item, rank) => [item.symbol, series(rank).map((bar, index) => {
    const scale = index < 370 ? 1 : 0.62 + Math.min(1, (index - 370) / 40) * 0.38
    return { ...bar, o: bar.o * scale, h: bar.h * scale, l: bar.l * scale, c: bar.c * scale }
  })]))
  const crashAt = T0 + 371 * BAR - 1
  const day = { ...research, to: T0 + 500 * BAR, cooldownBars: 96 }
  const disclosed = await runMultiEventValidation({ instruments, candles: secondCrash, model: fixtureModel, research: day })
  assert.equal(disclosed.summary.eventsDetected, 1)
  const [row] = disclosed.events
  assert.ok(row.recoveredAt !== null && row.recoveredAt < crashAt && row.stressPeakAt < crashAt)
  assert.equal(row.cooldownStressWaves, 1)
  assert.ok(row.cooldownMedianStressPeakAt! >= crashAt && row.cooldownMedianStressPeakValue! < row.medianStressPeakValue)
  assert.deepEqual(Object.keys(row).slice(0, 18), ['eventId', 'onsetAt', 'detectedAt', 'stressPeakAt', 'medianStressPeakAt',
    'medianStressPeakValue', 'tailStressPeakAt', 'tailStressPeakValue', 'breadthStressPeakAt', 'breadthStressPeakValue', 'recoveredAt',
    'durationHours', 'detectedMedianDrawdownPct', 'detectedP10DrawdownPct', 'detectedBreadthDown10Pct', 'detectedBreadthDown20Pct',
    'universeSize', 'usable'], 'existing event columns keep their names and order')
  assert.ok(disclosed.observations.every((item) => item.eventDetectedAt === row.detectedAt), 'factors are still evaluated from the original detection')

  const reportDirectory = 'research/output/multi-event'
  const [header, wave, ...others] = (await readFile(`${reportDirectory}/cooldown-stress.csv`, 'utf8')).trim().split('\n')
  assert.equal(others.length, 0)
  const waveRow = Object.fromEntries(header.split(',').map((key, index) => [key, wave.split(',')[index]]))
  assert.equal(waveRow.eventId, row.eventId)
  assert.equal(waveRow.wave, '1')
  assert.equal(Number(waveRow.waveStartedAt), crashAt)
  assert.equal(waveRow.waveEndedBy, 'CLEARED')
  assert.equal(waveRow.deeperThanEvent, 'true')
  assert.equal(Number(waveRow.waveStressBars), row.cooldownStressBars)
  assert.ok(Number(waveRow.waveDurationHours) > 0)
  const written = JSON.parse(await readFile(`${reportDirectory}/research-summary.json`, 'utf8')) as typeof disclosed.summary
  assert.equal(written.eventsDetected, 1)
  assert.deepEqual([written.cooldownStress.waves, written.cooldownStress.eventsWithStress, written.cooldownStress.eventsWithDeeperStress], [1, 1, 1])
  assert.equal(written.cooldownStress.events[0].waves[0].startedAt, crashAt)

  // Missing bars after the exit are reported as unknown rather than as calm.
  const [open] = cooldownStressRows(historicalCooldownStress({
    diagnostics: disclosed.diagnostics.map((item) => item.knownAt >= crashAt ? { ...item, sufficientCoverage: false, stressActive: false } : item),
    episodes: detectEventEpisodes(disclosed.diagnostics, fixtureModel.eventStressExitBars, fixtureModel.eventOnset, day.cooldownBars),
  }, fixtureModel, day.cooldownBars))
  assert.equal(open.cooldownStatus, 'INCOMPLETE')
  assert.equal(open.wave, null)
  assert.ok(open.cooldownUnobservedBars > 0 && open.cooldownEndedAt === null)

  await assert.rejects(reserveReplayOutput(undefined), /run-id/)
  await assert.rejects(reserveReplayOutput('../escape'), /run-id/)
  await assert.rejects(writeResearchOutput('x/../oos/sample.csv', 'unsafe'), /immutable/)
  await assert.rejects(writeResearchOutput('../../escape.csv', 'unsafe'), /outside/)
  const prefix = await reserveReplayOutput('fixture')
  await assert.rejects(reserveReplayOutput('fixture'), { code: 'EEXIST' })
  const output = await writeResearchOutput(`${prefix}summary.csv`, 'original')
  await assert.rejects(writeResearchOutput(`${prefix}summary.csv`, 'changed'), { code: 'EEXIST' })
  await symlink(path.dirname(output), 'research/output/alias', 'dir')
  await assert.rejects(writeResearchOutput('alias/summary.csv', 'changed'), /symlinks/)
  assert.equal(await readFile(output, 'utf8'), 'original')
  await mkdir('server')
  await writeFile('server/calc.ts', '1')
  const initialHash = await sourceTreeHash(scratch)
  await writeFile('local-only.command', 'ignored')
  await writeResearchOutput('report.csv', 'ignored')
  await writeFile('server/cache.json', 'ignored')
  assert.equal(await sourceTreeHash(scratch), initialHash)
  await writeFile('server/calc.ts', '2')
  assert.notEqual(await sourceTreeHash(scratch), initialHash)
} finally {
  process.chdir(previous)
  await rm(scratch, { recursive: true, force: true })
}

console.log(failures.length
  ? `✗ ${failures.length} feature-matrix regression failure(s):\n  ${failures.join('\n  ')}`
  : '✓ research point-in-time matrix, outcome paths, missing values and replay safeguards verified')
process.exit(failures.length ? 1 : 0)
