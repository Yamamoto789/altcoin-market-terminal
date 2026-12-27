import assert from 'node:assert/strict'
import { backendEnv, budgetExceeded, extractMetrics, settings, summarize } from './soak-monitor.ts'

const config = settings([])
assert.deepEqual(config, { durationMs: 86_400_000, intervalMs: 60_000 })
assert.deepEqual(settings(['--duration-seconds', '180', '--interval-seconds', '15']), { durationMs: 180_000, intervalMs: 15_000 })
for (const args of [['--duration-seconds', '1'], ['--duration-seconds', '259201'], ['--interval-seconds', '0'],
  ['--interval-seconds', 'NaN'], ['--interval-seconds', '2.5'], ['--unknown']]) {
  assert.throws(() => settings(args))
}
const env = backendEnv('/isolated', 12345)
assert.equal(env.API_HOST, '127.0.0.1')
assert.equal(env.DATABASE_PATH, '/isolated/soak.sqlite')
assert(!('NODE_OPTIONS' in env || 'BINANCE_BASE_URL' in env || 'HOME' in env))
assert.equal(budgetExceeded({ bytes: 0, free: 1 }), true)
assert.equal(budgetExceeded({ bytes: 1024 ** 3, free: 4 * 1024 ** 3 }), true)
assert.equal(budgetExceeded({ bytes: 4096, free: 4 * 1024 ** 3 }), false)

const fixture = {
  process: { pid: 11, memoryBytes: { rss: 100, heapUsed: 50 } },
  snapshot: {
    health: {
      ready: true, ok: true, computedAt: 0,
      universe: { loaded: 90, discovered: 100 },
      storage: { enabled: true }, marketStructure: { liquidationStream: 'CONNECTED' },
    },
    operations: { event: { activeId: null }, rebuilds: {}, storage: { writeFailures: 0 } },
  },
  venues: ['BINANCE', 'BYBIT', 'OKX', 'HYPERLIQUID'].map(venue => ({ venue, health: { state: 'CONNECTED' } })),
  collection: { storage: { writeFailures: 0 } },
  opportunities: { operations: { storage: { writeFailures: 0 }, calculations: { failures: 0 } } },
  storageMaintenance: { failures: 0 },
} as unknown as Parameters<typeof extractMetrics>[0]
assert.throws(() => extractMetrics(fixture, 10, 0), /PID/)
assert.equal(extractMetrics(fixture, 11, 1_201_000).ready, false)
assert.equal(extractMetrics(fixture, 11, -1).ready, false)
const metrics = extractMetrics(fixture, 11, 0)
assert.equal(metrics.storageErrors, 0)
fixture.opportunities.operations.storage.writeFailures = 2
assert.equal(extractMetrics(fixture, 11, 0).storageErrors, 2)
assert.equal(metrics.coveragePct, 90)
assert.equal(metrics.ready, true)
const samples = Array.from({ length: 1441 }, (_, i) => {
  const at = i * config.intervalMs
  return { at, metrics: i === 0 ? null : { ...metrics, computedAt: at - at % 900_000 } }
})
const end = config.durationMs
assert.equal(summarize(samples, 0, end, config, 'RUNNING').status, 'RUNNING')
assert.equal(summarize(samples, 0, end, config, 'STOPPED').status, 'STOPPED')
assert.equal(summarize(samples, 0, end, config, 'FAILED').status, 'FAILED')
assert.equal(summarize(samples, 0, end, config, 'FINISHED').status, 'PASSED')
assert.equal(summarize(samples, 0, end - 1, config, 'FINISHED').status, 'FAILED')
assert.equal(summarize([], 0, end, config, 'FINISHED').status, 'FAILED')
assert.equal(summarize(samples.map(s => ({ ...s, metrics })), 0, end, config, 'FINISHED').status, 'FAILED')
assert.equal(summarize(samples.slice(10), 0, end, config, 'FINISHED').status, 'FAILED')
for (const bad of [null, { ...metrics, ready: false }, { ...metrics, storageErrors: NaN }, { ...metrics, storageErrors: 1 },
  { ...metrics, disconnected: ['OKX'] }, { ...metrics, liquidationStream: 'DEGRADED' }]) {
  const summary = summarize([...samples.slice(0, -1), { at: end, metrics: bad }], 0, end, config, 'FINISHED')
  assert.equal(summary.status, 'FAILED')
}
console.log('✓ isolated soak configuration, coverage, stream failure, stale data, budget, shutdown and duration checks')
