import assert from 'node:assert/strict'
import { modelConfig } from '../server/config/model.ts'
import { MarketDataCache } from '../server/services/marketDataCache.ts'
import type { BinanceMarketStructureService } from '../server/services/marketStructureService.ts'
import { SnapshotService } from '../server/services/snapshotService.ts'
import { StorageDatabase, createStorageRepositories, type StoredEvent } from '../server/storage/index.ts'

const originalNow = Date.now
const base = Date.UTC(2025, 0, 1)
const step = modelConfig.intervalMs
const config = { ...modelConfig, eventStartAt: null, eventStressPeakAt: null, excludedSymbols: [] }
const db = new StorageDatabase({ path: ':memory:', busyTimeoutMs: 1000 })
const storage = createStorageRepositories(db)
let bars = 301
let offline = false
let discoveryFails = true
let missingOnce = 270
let repaired = false
let recoveredAt = Infinity
const client: ConstructorParameters<typeof MarketDataCache>[0] = {
  async exchangeInfo() {
    if (discoveryFails) throw new Error('synthetic offline startup')
    return { symbols: [{ symbol: 'ZZUSDT', baseAsset: 'ZZ', quoteAsset: 'USDT', status: 'TRADING', contractType: 'PERPETUAL' }] }
  },
  async tickers24h() { return [] },
  async klines(_symbol, _interval, request) {
    if (offline) throw new Error('synthetic timeout')
    assert(typeof request === 'object' && request.limit && request.limit <= 1000)
    assert(request.startTime !== undefined && request.endTime !== undefined)
    const result = []
    for (let i = Math.max(0, (request.startTime - base) / step); i < bars && base + i * step <= request.endTime; i++) {
      if (i === missingOnce) { missingOnce = -1; continue }
      if (i === 270) repaired = true
      const c = i < 300 || i >= recoveredAt ? 100 : i === 300 ? 70 : i === 301 ? 80 : 84
      const t = base + i * step
      result.push({ t, closeTime: t + step - 1, o: c, h: c, l: c, c, v: 1, quoteVolume: c, takerBuyBase: 0.5, takerBuyQuote: c / 2 })
    }
    return result
  },
}
let cache = new MarketDataCache(client, config, storage)
let service = new SnapshotService(cache, config, storage)
async function advance(count: number) {
  bars = count
  await cache.refreshIncremental()
  return service.rebuild()
}
try {
  Date.now = () => base + bars * step + 5000
  storage.alerts.createRule({
    id: 'stress', type: 'MARKET_STRESS_EVENT_DETECTED', symbol: null, venue: null,
    parameters: {}, enabled: true, createdAt: base, updatedAt: base,
  })
  await service.start()
  service.stop()
  assert.equal(service.status().ok, false)
  discoveryFails = false
  assert.equal(await advance(301), null)
  assert(repaired)
  assert(service.status().ready, service.status().lastError ?? 'market not ready')
  const id = service.status().pendingEventId
  assert(id)
  assert.equal(storage.events.list().length, 0)
  assert.equal((storage.marketSnapshots.latest()?.payload as { pending: { id: string } }).pending.id, id)
  cache = new MarketDataCache(client, config, storage)
  const structure = {
    start() {}, stop() {}, ingestTakerFromCache() {}, status() { return null },
    state(symbol: string) {
      const endAt = base + Math.min(bars, 303) * step - 1
      return { symbol, evaluatedAt: Date.now(), window: { endAt }, price: { endKnownAt: endAt },
        funding: { stale: true }, openInterest: { stale: true } }
    },
  }
  service = new SnapshotService(cache, config, storage, structure as unknown as BinanceMarketStructureService)
  await service.start()
  service.stop()
  assert.equal(service.status().pendingEventId, id)
  assert.equal(await advance(302), null)
  const active = await advance(303)
  assert.equal(active?.event.id, id)
  const clock = Date.now
  Date.now = () => active!.computedAt - 1
  assert.equal(service.status().ready, false, 'clock rollback must not make a future close look fresh')
  Date.now = clock
  assert.equal(service.status().ready, true)
  assert.equal(active?.details.get('ZZUSDT')?.asset.symbol, 'ZZUSDT')
  assert.deepEqual(active?.details.get('ZZUSDT'), storage.eventSymbols.get(id, 'ZZUSDT')?.payload)
  assert.equal(active?.assets[0].relative.vsBtcPct, null)
  assert.equal(active?.assets[0].change24hPct, null)
  assert.equal(active?.assets[0].relative.vsSectorPct, null)
  assert.equal(active?.overview.breadth.metrics[0].delta1hPp, null)
  const archived = () => storage.eventSnapshots.latest(id, 'STRUCTURE')?.payload
  assert.deepEqual(archived(), { capturedAt: Date.now(), barCloseAt: base + 303 * step - 1, rows: [structure.state('ZZUSDT')] })
  assert.equal((await advance(307))?.overview.breadth.metrics[0].delta1hPp, 0)
  assert.deepEqual(archived(), { capturedAt: Date.now(), barCloseAt: base + 307 * step - 1, rows: [] })
  offline = true
  await advance(311)
  assert.equal(service.status().ready, false)
  assert.equal(service.status().computedAt, base + 307 * step - 1)
  offline = false
  for (const count of [512, 513, 300 + 7 * 96]) {
    const model = await advance(count)
    assert.equal(model?.event.id, id)
    assert.equal(model?.event.status, 'ACTIVE')
    assert.equal(model?.assets[0].crash.fomoHigh, 100)
    assert.equal(model?.assets[0].crash.structuralLow, 70)
  }
  cache = new MarketDataCache(client, config, storage)
  service = new SnapshotService(cache, config, storage)
  await service.start()
  service.stop()
  assert.equal(service.getActiveEvent()?.id, id)
  assert.equal(service.getMarketSnapshot().status.takerFlow.aggregateTakerBuyRatio24h, 0.5)
  assert.equal(storage.events.list().length, 1)
  assert.equal(storage.alerts.listEvents().length, 1)
  const previous = storage.events.get(id)!
  const originalBars = bars
  const boundary = previous.eventOnsetAt - config.preCrashLookbackHours * 3_600_000 + config.maxEventHistoryBars * step
  assert.equal(cache.canRetainEvent(previous.eventOnsetAt, boundary), true)
  assert.equal(cache.canRetainEvent(previous.eventOnsetAt, boundary + step), false)
  for (const days of [28, 120]) {
    const oldDb = new StorageDatabase({ path: ':memory:', busyTimeoutMs: 1000 })
    const archive = createStorageRepositories(oldDb)
    archive.events.upsert(previous)
    bars = 300 + days * 96
    const restored = new MarketDataCache(client, config, archive)
    const resumed = new SnapshotService(restored, config, archive)
    try {
      await resumed.start()
      assert.equal(resumed.status().ready, true)
      assert.equal(resumed.status().pendingEventId, null)
      assert.equal(resumed.getActiveEvent(), null)
      assert.equal(restored.snapshot().candles.get('ZZUSDT')?.length, config.historyBars)
      const expired: StoredEvent = archive.events.get(id)!
      assert.equal(expired.status, 'CLOSED')
      assert.equal(expired.closedAt, previous.updatedAt)
      assert.equal((expired.payload as { phases: {endedAt: number | null}[] }).phases.at(-1)?.endedAt, expired.closedAt)
      assert.equal((expired.payload as { closeReason: string }).closeReason, 'HISTORY_LIMIT')
    } finally {
      resumed.stop()
      await resumed.settle()
      oldDb.close()
    }
  }
  bars = originalBars
  recoveredAt = bars
  assert.equal((await advance(recoveredAt + 23))?.event.status, 'ACTIVE')
  assert.equal((await advance(recoveredAt + 24))?.event.status, 'CLOSED')
  assert.equal(await advance(recoveredAt + 25), null)
  assert.equal(storage.events.list()[0].status, 'CLOSED')
  assert.equal(service.getActiveEvent(), null)
  assert.equal(service.operationalStatus().storage.writeFailures, 0)
  bars = 650
  cache = new MarketDataCache(client, config)
  service = new SnapshotService(cache, config)
  await advance(bars)
  assert.equal(service.status().pendingEventId, id)
  assert.equal((await advance(bars))?.event.id, id, 'cold start must extend history before the crash')
  cache = new MarketDataCache(client, { ...config, maxEventHistoryBars: 550 })
  cache.retainEvent(base + 299 * step)
  const limited = await cache.initialize()
  assert.equal(limited.historyLimited, true)
  assert.equal(limited.candles.get('ZZUSDT')?.length, 550)
  let requestsAfterStop = 0
  const cancelled = new MarketDataCache({
    ...client,
    async klines() { requestsAfterStop++; return [] },
  }, config)
  service = new SnapshotService(cancelled, config)
  const startup = service.start()
  service.stop()
  await Promise.all([startup, service.settle()])
  assert.equal(requestsAfterStop, 0, 'shutdown during discovery must not start a market sweep')
  console.log('✓ worker lifecycle, gap repair, pending, stale data, 7-day recovery, restart, closure and cold backfill')
} finally {
  service.stop()
  Date.now = originalNow
  db.close()
}
