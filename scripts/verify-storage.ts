import { profileArchive } from '../server/storage/capacity.ts'
import { packCandles, unpackCandles } from '../server/services/candleTransfer.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { StorageDatabase, StorageInitializationError, createStorageRepositories, migrations } from '../server/storage/index.ts'

const directory = mkdtempSync(path.join(tmpdir(), 'deleveraging-storage-'))
const databasePath = path.join(directory, 'backend.sqlite')
const config = { path: databasePath, busyTimeoutMs: 1_000 }
const now = 1_787_500_000_000

try {
  const bar = { t: 1, closeTime: 2, o: 3, h: 4, l: 2, c: 3, v: 6, takerBuyBase: 7, quoteVolume: 8 }
  const bars = [bar, { ...bar, tradeCount: 0, takerBuyQuote: 0 }, { ...bar, tradeCount: 9, takerBuyQuote: 10 }]
  assert.deepEqual(unpackCandles(packCandles(bars)), bars)
  const storage = new StorageDatabase(config)
  assert.equal(storage.schemaVersion, migrations.at(-1)?.version)
  assert.equal(storage.connection().prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal')
  assert.equal(storage.connection().prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)

  const repositories = createStorageRepositories(storage)
  const instrument = repositories.instruments.upsert({
    canonicalId: 'BINANCE:PERP:BTC:USDT:USDT', venue: 'BINANCE', venueSymbol: 'BTCUSDT',
    base: 'BTC', quote: 'USDT', settleAsset: 'USDT', marketType: 'PERPETUAL', contractType: 'LINEAR',
    contractMultiplier: 1, priceTick: 0.1, quantityStep: 0.001, status: 'TRADING',
    metadata: { source: 'fixture' }, lastSeenAt: now,
  })
  assert.equal(instrument.firstSeenAt, now)

  repositories.exchangeMetadata.put('BINANCE', 'exchangeInfo', { timezone: 'UTC' }, now)
  repositories.candles.upsertMany([{
    instrumentId: instrument.id, openAt: now - 900_000, closeAt: now - 1,
    open: 100, high: 110, low: 90, close: 105, baseVolume: 12, quoteVolume: 1_250,
    takerBuyBase: 7, tradeCount: 42, knownAt: now - 1, ingestedAt: now,
  }])
  repositories.marketSnapshots.save({ id: 'market-1', computedAt: now, stale: false, coverage: { computed: 1 }, payload: { status: 'OK' }, createdAt: now })
  repositories.stressDiagnostics.save({
    barOpenAt: now - 900_000, barCloseAt: now - 1, knownAt: now - 1,
    coveragePct: 100, conditionsMet: 0, stressActive: false, payload: { medianDrawdownPct: -2 }, createdAt: now,
  })
  repositories.events.upsert({
    id: 'EVT-TEST', eventOnsetAt: now - 3_600_000, eventDetectedAt: now - 1_800_000,
    stressPeakAt: now - 900_000, status: 'ACTIVE', coverage: { computed: 1 },
    stressDiagnostics: { median: -20 }, anchors: {}, payload: { regime: 'DELEVERAGING' },
    createdAt: now, updatedAt: now, closedAt: null,
  })
  repositories.eventSnapshots.save('EVT-TEST', 'OVERVIEW', now, { event: 'EVT-TEST' }, { computed: 1 })
  repositories.eventSymbols.saveMany('EVT-TEST', now, [{ symbol: 'BTCUSDT', payload: { asset: { symbol: 'BTCUSDT' } } }], { computed: 1 })
  const chart = { points: Array.from({ length: 2880 }, (_, t) => ({ t, close: t % 7 })) }
  repositories.eventSnapshots.save('EVT-TEST', 'OVERVIEW', now - 1, chart, {})
  repositories.eventSnapshots.save('EVT-TEST', 'STRUCTURE', now, chart, {})
  repositories.eventSymbols.saveMany('EVT-TEST', now, [{ symbol: 'ETHUSDT', payload: chart }], {})
  const changes = () => Number(storage.connection().prepare('SELECT total_changes() AS n').get()!.n)
  const baseline = changes()
  const [prior] = repositories.candles.listRange(instrument.id, 0, now)
  repositories.candles.upsertMany([{ ...prior, ingestedAt: now + 1 }])
  repositories.eventSnapshots.save('EVT-TEST', 'STRUCTURE', now, chart, {})
  repositories.eventSymbols.saveMany('EVT-TEST', now, [{ symbol: 'ETHUSDT', payload: chart }], {})
  repositories.marketSnapshots.save({ id: 'market-1', computedAt: now, stale: false, coverage: { computed: 1 }, payload: { status: 'OK' } })
  assert.equal(changes(), baseline, 'identical overlap rows must not rewrite SQLite pages')
  repositories.candles.upsertMany([{ ...prior, takerBuyQuote: 0, ingestedAt: now + 2 }])
  assert.equal(changes(), baseline + 1)
  assert.deepEqual(repositories.candles.listRange(instrument.id, 0, now)[0], { ...prior, takerBuyQuote: 0, ingestedAt: now + 2 })
  const archive = profileArchive(storage.connection())
  assert(archive.objects.some(row => row.type === 'index' && Number(row.bytes) > 0))
  const structure = archive.snapshots.find(row => row.kind === 'STRUCTURE')
  assert(structure && Number(structure.payloadBytes) < JSON.stringify(chart).length)
  assert.deepEqual(repositories.eventSnapshots.overviewAt('EVT-TEST', now - 1), chart)
  const backup = path.join(directory, 'backup.sqlite')
  storage.connection().prepare('VACUUM INTO ?').run(backup)
  const restored = new StorageDatabase({ ...config, path: backup })
  try {
    const copy = createStorageRepositories(restored)
    assert.deepEqual(copy.eventSymbols.get('EVT-TEST', 'ETHUSDT')?.payload, chart)
    assert.deepEqual(copy.eventSnapshots.latest('EVT-TEST', 'STRUCTURE')?.payload, chart)
    assert.deepEqual(copy.eventSnapshots.latest('EVT-TEST', 'OVERVIEW')?.payload, { event: 'EVT-TEST' })
  } finally { restored.close() }
  assert.deepEqual(repositories.watchlists.set(['btcusdt', 'ETHUSDT', 'BTCUSDT'], 'default', now), ['BTCUSDT', 'ETHUSDT'])
  repositories.marketStructure.save({
    instrumentId: instrument.id, venue: 'BINANCE', observationType: 'OPEN_INTEREST',
    exchangeTimestamp: now - 1, intervalStart: now - 900_000, intervalEnd: now - 1,
    knownAt: now, ingestedAt: now, value: { openInterest: 10 }, quality: { complete: true },
  })
  repositories.venueHealth.record({ venue: 'BINANCE', observedAt: now, state: 'CONNECTED', lastSuccessfulAt: now, failureCount: 0, details: {} })
  repositories.coverageIntervals.start({
    id: 'COVERAGE-1', venue: 'BINANCE', feed: 'LIQUIDATION', startedAt: now - 10,
    endedAt: null, details: { source: 'fixture' },
  })
  assert.equal(repositories.coverageIntervals.finish('COVERAGE-1', now), true)
  repositories.opportunities.save({
    id: 'OPP-1', kind: 'CROSS_EXCHANGE', canonicalAsset: 'BTC', computedAt: now,
    classification: 'THEORETICAL', grossEdgePct: 0.2, netEdgePct: null, stale: false,
    payload: { fees: null }, quality: { executableDepth: false },
  })
  repositories.alerts.createRule({
    id: 'RULE-1', type: 'MARKET_STRESS_EVENT_DETECTED', enabled: true,
    symbol: null, venue: null, parameters: {}, createdAt: now, updatedAt: now,
  })
  assert.equal(repositories.alerts.recordEvent({
    id: 'ALERT-1', ruleId: 'RULE-1', type: 'MARKET_STRESS_EVENT_DETECTED',
    symbol: null, venue: null, status: 'TRIGGERED', payload: { eventId: 'EVT-TEST' },
    createdAt: now, triggeredAt: now, acknowledgedAt: null,
  }), true)

  assert.throws(() => storage.transaction(() => {
    storage.connection().prepare("INSERT INTO watchlists (id, created_at, updated_at) VALUES ('rollback', ?, ?)").run(now, now)
    throw new Error('force rollback')
  }), /force rollback/)
  assert.equal(storage.connection().prepare("SELECT COUNT(*) count FROM watchlists WHERE id = 'rollback'").get()?.count, 0)
  // Recreate the previous schema only in this temporary fixture. Reopening
  // must migrate an existing row without inventing quote-side flow.
  storage.connection().exec('ALTER TABLE candles_15m DROP COLUMN taker_buy_quote')
  storage.connection().exec('DELETE FROM schema_migrations WHERE version = 5')
  storage.close()

  const reopened = new StorageDatabase(config)
  const persisted = createStorageRepositories(reopened)
  assert.deepEqual(persisted.watchlists.get(), ['BTCUSDT', 'ETHUSDT'])
  assert.equal(persisted.events.get('EVT-TEST')?.eventDetectedAt, now - 1_800_000)
  const saved = persisted.candles.listRange(instrument.id, 0, now)
  assert.equal(saved.length, 1)
  assert.equal(saved[0].takerBuyQuote, undefined)
  persisted.candles.upsertMany([{ ...saved[0], takerBuyQuote: 730 }])
  assert.equal(persisted.candles.listRange(instrument.id, 0, now)[0].takerBuyQuote, 730)
  assert.throws(() => persisted.transaction(() => {
    persisted.watchlists.set(['TESTUSDT'])
    throw new Error('nested rollback')
  }), /nested rollback/)
  assert.deepEqual(persisted.watchlists.get(), ['BTCUSDT', 'ETHUSDT'])
  assert.equal(persisted.marketSnapshots.latest()?.payload && (persisted.marketSnapshots.latest()!.payload as { status: string }).status, 'OK')
  assert.equal(persisted.stressDiagnostics.latest(1).length, 1)
  assert.equal(persisted.eventSnapshots.latest('EVT-TEST', 'OVERVIEW')?.computedAt, now)
  assert.equal((persisted.eventSymbols.get('EVT-TEST', 'btcusdt')?.payload as { asset: { symbol: string } }).asset.symbol, 'BTCUSDT')
  assert.equal(persisted.marketStructure.list(instrument.id, 'OPEN_INTEREST', 0, now).length, 1)
  assert.equal(persisted.venueHealth.latest()[0]?.state, 'CONNECTED')
  assert.deepEqual(persisted.coverageIntervals.list('BINANCE', 'LIQUIDATION', 0, now)
    .map((row) => [row.startedAt, row.endedAt]), [[now - 10, now]])
  assert.equal(persisted.opportunities.latest('CROSS_EXCHANGE')[0]?.netEdgePct, null)
  assert.equal(persisted.alerts.listRules(true)[0]?.id, 'RULE-1')
  assert.equal(persisted.alerts.acknowledge('ALERT-1', now + 1)?.status, 'ACKNOWLEDGED')
  assert.deepEqual(persisted.exchangeMetadata.list('BINANCE')[0]?.value, { timezone: 'UTC' })

  const indexes = reopened.connection().prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all() as { name: string }[]
  assert(indexes.some((row) => row.name === 'candles_15m_known_at_idx'))
  assert(indexes.some((row) => row.name === 'market_structure_instrument_known_idx'))
  // Simulate a database already upgraded by a future release.
  reopened.connection().prepare('INSERT INTO schema_migrations VALUES (?, ?, ?, ?)').run(999, 'future', 'unknown', now)
  reopened.close()
  assert.throws(() => new StorageDatabase(config), /Unsupported storage migration sequence at version 999/)

  const corruptPath = path.join(directory, 'corrupt.sqlite')
  writeFileSync(corruptPath, 'not a sqlite database')
  assert.throws(() => new StorageDatabase({ path: corruptPath, busyTimeoutMs: 100 }), StorageInitializationError)

  console.log('✓ durable storage migrations and restart persistence verified')
} finally {
  rmSync(directory, { recursive: true, force: true })
}
