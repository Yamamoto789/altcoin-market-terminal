import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { modelConfig } from '../server/config/model.ts'
import { analyzeRecoveryUniverse } from '../server/domain/analysis.ts'
import { MarketDataCache } from '../server/services/marketDataCache.ts'
import { SnapshotService } from '../server/services/snapshotService.ts'
import { StorageDatabase, createStorageRepositories } from '../server/storage/index.ts'

// No exchange network, project database, user config file or research results.
const directory = mkdtempSync(join(tmpdir(), 'recovery-profile-'))
const db = new StorageDatabase({ path: join(directory, 'test.sqlite'), busyTimeoutMs: 1000 })
const storage = createStorageRepositories(db)
const config = { ...modelConfig, historyBars: 500, eventStartAt: null, eventStressPeakAt: null, excludedSymbols: [] }
const step = config.intervalMs
const start = (Math.floor(Date.now() / step) - 500) * step
const symbols = Array.from({ length: 500 }, (_, i) => ({
  symbol: `ZZ${i}USDT`, baseAsset: `ZZ${i}`, quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING',
}))
const cache = new MarketDataCache({
  async exchangeInfo() { return { symbols } },
  async tickers24h() { return [] },
  async klines(symbol, _interval, range) {
    assert(typeof range === 'object')
    const k = Number(symbol.slice(2, -4))
    return Array.from({ length: range.limit! }, (_, offset) => {
      const t = range.startTime! + offset * step
      const i = (t - start) / step
      const c = i < 300 || k >= 315 ? 100 : i === 300 ? 70 : 85 + k / 50
      return { t, closeTime: t + step - 1, o: c, c, h: c, l: c, v: 1, takerBuyBase: 0.5, quoteVolume: c }
    })
  },
}, config, storage)
const snapshots = new SnapshotService(cache, config, storage)
try {
  const t0 = performance.now()
  const input = await cache.initialize()
  const t1 = performance.now()
  const direct = analyzeRecoveryUniverse(input, config)
  const t2 = performance.now()
  assert.equal(direct.assets.length, 315)
  assert.equal(direct.details.values().next().value?.recoveryPath.length, 200)
  let ticks = 0, maxGapMs = 0, previous = t2
  function tick() {
    const now = performance.now()
    maxGapMs = Math.max(maxGapMs, now - previous)
    previous = now
    ticks++
  }
  const timer = setInterval(tick, 10)
  try {
    const snapshot = await snapshots.rebuild()
    tick()
    assert.equal(snapshot?.assets.length, 315, 'rerun if the profile crossed a 15m bar boundary')
    assert.equal(storage.events.list(1)[0]?.id, snapshot.event.id)
    assert.equal(snapshots.operationalStatus().storage.writeFailures, 0)
    console.log({ symbols: input.ranking.length, bars: 500, assets: snapshot.assets.length,
      syntheticIngestMs: t1 - t0, directAnalysisMs: t2 - t1,
      workerAndPersistenceMs: previous - t2, ticks, maxGapMs })
  } finally { clearInterval(timer) }
} finally {
  db.close()
  rmSync(directory, { recursive: true, force: true })
}
