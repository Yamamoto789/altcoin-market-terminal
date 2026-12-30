import type { SymbolDetail } from '../handoff/types.ts'
import { profileArchive, sampleCapacity } from '../server/storage/capacity.ts'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { resolveModelConfig } from '../server/config/modelSettings.ts'
import { createHash } from 'node:crypto'
import Fastify from 'fastify'
import { registerRoutes } from '../server/api/routes.ts'
import { MarketDataCache } from '../server/services/marketDataCache.ts'
import { SnapshotService } from '../server/services/snapshotService.ts'
import { StorageDatabase, createStorageRepositories } from '../server/storage/index.ts'

// No exchange network, project database, user config file or research results.
const bars = Number(process.argv.find(arg => arg.startsWith('--bars='))?.slice(7) ?? 500)
assert(bars === 500 || bars === 2880, 'Use --bars=500 or --bars=2880')
const checkBaseline = process.argv.includes('--check-baseline')
const modelConfig = resolveModelConfig(checkBaseline ? {} : process.env)
// Recovery-2 fixture, checked with both TS and native. Covers the event, ranking,
// overview, market map and every decoded chart, independent of SQLite layout.
const baseline = {
  500: '1bca514e5e9d9fd3c2a14cf314dcc8ae87e96c463b317a75c0e6b134fc3c56d5',
  2880: 'a716fc5a525e15dfd06fbb244362a31c55916028f13cc50c4b655363ee3aee75',
}
const directory = mkdtempSync(join(tmpdir(), 'recovery-profile-'))
const db = new StorageDatabase({ path: join(directory, 'test.sqlite'), busyTimeoutMs: 1000 })
const storage = createStorageRepositories(db)
const config = { ...modelConfig, historyBars: bars, eventStartAt: null, eventStressPeakAt: null, excludedSymbols: [] }
const step = config.intervalMs
const realNow = Date.now
const end = Date.UTC(2026, 0, 1)
Date.now = () => end + 5_000
const start = end - bars * step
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
}, config)
const snapshots = new SnapshotService(cache, config, storage)
const app = Fastify()
const summary = (sample: number[]) => {
  const sorted = [...sample].sort((a, b) => a - b)
  const quantile = (p: number) => +sorted[Math.ceil(p * sorted.length) - 1].toFixed(2)
  return { count: sorted.length, p50: quantile(0.5), p95: quantile(0.95), p99: quantile(0.99), max: quantile(1) }
}
try {
  await registerRoutes(app, snapshots, storage)
  await app.ready()
  const input = await cache.initialize()
  assert.equal(input.candles.size, 500)
  await app.inject('/api/health')
  const gaps: number[] = [], latency: number[] = []
  let pending: Promise<void> | undefined
  const startMs = performance.now()
  let previous = startMs
  function probe() {
    const at = performance.now()
    gaps.push(at - previous)
    previous = at
    if (!pending) {
      // Include waiting for the main thread: an in-process request alone
      // cannot observe the time it spent waiting for its timer to fire.
      const due = at - Math.max(0, gaps.at(-1)! - 10)
      pending = app.inject('/api/health').then(response => {
        assert.equal(response.statusCode, 200)
        latency.push(performance.now() - due)
      }).finally(() => { pending = undefined })
    }
  }
  const timer = setInterval(probe, 10)
  try {
    const snapshot = await snapshots.rebuild()
    const elapsed = performance.now() - startMs
    probe()
    clearInterval(timer)
    await pending
    assert(snapshot && snapshot.assets.length === 315)
    assert.equal(storage.events.list(1)[0]?.id, snapshot.event.id)
    assert.equal(snapshots.operationalStatus().storage.writeFailures, 0)
    const digest = createHash('sha256').update(JSON.stringify([snapshot.event, snapshot.assets, snapshot.overview, snapshot.marketMap]))
    for (const { symbol } of snapshot.assets) {
      const detail: SymbolDetail = snapshot.details.get(symbol)!
      assert.equal(detail.recoveryPath.length, bars - 300)
      digest.update(JSON.stringify(detail))
      if (symbol === 'ZZ0USDT') assert.deepEqual(detail, storage.eventSymbols.get(snapshot.event.id, symbol)?.payload)
    }
    const peakRssMiB = Math.round(process.resourceUsage().maxRSS / 1024)
    const archive = profileArchive(db.connection())
    const capacity = sampleCapacity(db.path)
    const backup = join(directory, 'backup.sqlite')
    db.connection().prepare('VACUUM INTO ?').run(backup)
    const restored = new StorageDatabase({ path: backup, busyTimeoutMs: 1000 })
    try {
      const copy = createStorageRepositories(restored)
      for (const { symbol } of snapshot.assets) {
        assert.deepEqual(copy.eventSymbols.get(snapshot.event.id, symbol)?.payload, snapshot.details.get(symbol))
      }
      for (const kind of ['OVERVIEW', 'ROTATION', 'MARKET_MAP', 'STRUCTURE']) {
        const saved = storage.eventSnapshots.latest(snapshot.event.id, kind)
        assert(saved)
        assert.deepEqual(copy.eventSnapshots.latest(snapshot.event.id, kind), saved)
      }
    } finally { restored.close() }
    const checksum = digest.digest('hex')
    if (checkBaseline) assert.equal(checksum, baseline[bars], 'Recovery output differs from the recovery-2 fixture')
    console.log(JSON.stringify({ engine: snapshots.computeEngine, bars, symbols: input.ranking.length, qualified: snapshot.assets.length, event: snapshot.event.id,
      checksum, updateMs: +elapsed.toFixed(2), peakRssMiB, archive, capacity,
      timerGapMs: summary(gaps), healthWithQueueMs: summary(latency) }))
  } finally { clearInterval(timer) }
} finally {
  snapshots.stop()
  await snapshots.settle()
  Date.now = realNow
  await app.close()
  db.close()
  rmSync(directory, { recursive: true, force: true })
}
