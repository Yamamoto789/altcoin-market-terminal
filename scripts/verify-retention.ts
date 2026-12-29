import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { sampleCapacity } from '../server/storage/capacity.ts'
import { StorageMaintenanceService } from '../server/services/storageMaintenanceService.ts'
import { StorageDatabase, createStorageRepositories } from '../server/storage/index.ts'

const directory = mkdtempSync(path.join(tmpdir(), 'deleveraging-retention-'))
const now = 1_700_000_000_000
try {
  const database = new StorageDatabase({ path: path.join(directory, 'retention.sqlite'), busyTimeoutMs: 1_000 })
  const repositories = createStorageRepositories(database)
  const instrument = repositories.instruments.upsert({
    canonicalId: 'BINANCE:BTC:USDT:PERPETUAL', venue: 'BINANCE', venueSymbol: 'BTCUSDT', base: 'BTC', quote: 'USDT', settleAsset: 'USDT',
    marketType: 'PERPETUAL', contractType: 'LINEAR', contractMultiplier: 1, priceTick: 0.1, quantityStep: 0.001,
    status: 'TRADING', metadata: null, lastSeenAt: now,
  })
  repositories.candles.upsertMany([now - 300, now - 200, now].map((openAt) => ({
    instrumentId: instrument.id, openAt, closeAt: openAt + 1, open: 1, high: 1, low: 1, close: 1,
    baseVolume: 0, quoteVolume: 0, takerBuyBase: 0, tradeCount: 0, knownAt: openAt + 1, ingestedAt: now,
  })))
  for (const type of ['OPEN_INTEREST', 'LIQUIDATION'] as const) for (const knownAt of [now - 300, now - 200, now]) {
    repositories.marketStructure.save({
      instrumentId: instrument.id, venue: 'BINANCE', observationType: type,
      exchangeTimestamp: knownAt, intervalStart: null, intervalEnd: null, knownAt, ingestedAt: now,
      value: { value: 0 }, quality: {},
    })
  }
  for (const observedAt of [now - 300, now - 200, now]) repositories.venueHealth.record({
    venue: 'BINANCE', observedAt, state: 'CONNECTED', lastSuccessfulAt: observedAt, failureCount: 0, details: {},
  })
  for (const knownAt of [now - 300, now - 200, now]) repositories.stressDiagnostics.save({
    barOpenAt: knownAt - 1, barCloseAt: knownAt, knownAt, coveragePct: 100, conditionsMet: 0,
    stressActive: false, payload: {}, createdAt: now,
  })
  for (const computedAt of [now - 300, now - 200, now]) repositories.marketSnapshots.save({
    id: String(computedAt), computedAt, stale: false, coverage: {}, payload: {}, createdAt: now,
  })
  const policy = {
    candleBefore: now - 100, marketStructureBefore: now - 100, liquidationBefore: now - 100,
    venueHealthBefore: now - 100, stressDiagnosticBefore: now - 100, batchSize: 1,
  }
  const first = repositories.maintenance.prune(policy)
  assert.deepEqual(first.deleted, { candles: 1, marketStructure: 1, liquidations: 1, venueHealth: 1, stressDiagnostics: 1, marketSnapshots: 1 })
  const connection = database.connection()
  const count = (table: string) => Number((connection.prepare(`SELECT COUNT(*) count FROM ${table}`).get() as { count: number }).count)
  assert.equal(count('candles_15m'), 2, 'one bounded batch must leave one old and one current candle')
  const second = repositories.maintenance.prune(policy)
  assert.deepEqual(second.deleted, { candles: 1, marketStructure: 1, liquidations: 1, venueHealth: 1, stressDiagnostics: 1, marketSnapshots: 1 })
  assert.equal(count('candles_15m'), 1)
  assert.equal(count('market_structure_observations'), 2)
  assert.equal(count('venue_health'), 1)
  assert.equal(count('stress_diagnostics'), 1)
  const third = repositories.maintenance.prune(policy)
  assert.deepEqual(third.deleted, { candles: 0, marketStructure: 0, liquidations: 0, venueHealth: 0, stressDiagnostics: 0, marketSnapshots: 0 })

  const service = new StorageMaintenanceService(repositories, {
    minFreeBytes: Number.MAX_SAFE_INTEGER, intervalMs: 60_000, candleRetentionMs: 1_000, marketStructureRetentionMs: 1_000,
    liquidationRetentionMs: 1_000, venueHealthRetentionMs: 1_000,
    stressDiagnosticRetentionMs: 1_000, batchSize: 10,
  }, () => now)
  assert.equal(service.run()?.deleted.candles, 0)
  assert.equal(service.status().enabled, true)
  assert.equal(service.status().lastError, null)
  const initial = service.status().capacity
  assert(initial?.lowSpace)
  assert.equal(initial.changeBytes, null)
  assert.equal(sampleCapacity(':memory:'), null)
  assert.equal(sampleCapacity(path.join(directory, 'missing')), null)
  connection.exec('CREATE TABLE growth (payload BLOB); INSERT INTO growth VALUES (zeroblob(1048576))')
  service.run()
  const next = service.status().capacity
  assert(next && next.changeBytes !== null && next.changeBytes > 0)
  assert.equal(next.changeBytes, next.databaseBytes + next.walBytes - initial.databaseBytes - initial.walBytes)
  database.close()
  console.log('Retention verification passed: bounded batches, per-family windows, current rows, optimize, and checkpoint.')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
