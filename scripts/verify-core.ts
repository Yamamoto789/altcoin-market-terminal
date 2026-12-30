// Parity uses synthetic inputs only. Never connect to a venue or open the user database.
import assert from 'node:assert/strict'
import { loadMarketModule } from '../server/compute/loadModule.ts'
import { typescriptMath as ts, type MarketMath } from '../server/compute/marketMath.ts'
import { wasmMath } from '../server/compute/wasm.ts'
import { nativeHistory, nativeMath, selectEngine } from '../server/compute/native.ts'
import type { MarketCandle } from '../server/binance/types.ts'
import { resolveModelConfig } from '../server/config/modelSettings.ts'
import { computeSnapshot } from '../server/domain/computeSnapshot.ts'
import { marketStressDiagnostics } from '../server/domain/eventDetector.ts'

const missing = new URL('./nonexistent.wasm', import.meta.url)
assert.equal(loadMarketModule('auto', missing), undefined)
assert.equal(loadMarketModule('ts'), undefined)
assert.throws(() => loadMarketModule('wasm', missing), /ENOENT/)
assert.throws(() => loadMarketModule('invalid'), /AMT_COMPUTE_ENGINE/)
assert.throws(() => loadMarketModule('auto', new URL(import.meta.url)), WebAssembly.CompileError)
const module = loadMarketModule('wasm')
assert(module)
assert.deepEqual(WebAssembly.Module.imports(module), [])
const rust = wasmMath(module)
const native = selectEngine('auto') === 'native' ? nativeMath() : undefined
if (native) {
  assert.throws(() => nativeHistory(new Float64Array(0)), TypeError)
  assert.throws(() => nativeHistory(new Float64Array([1, 2, 3])), /Invalid native history batch/)
}
const config = resolveModelConfig({})
const step = config.intervalMs
let seed = 751
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
function candle(i: number, c: number): MarketCandle {
  const t = Date.UTC(2026, 0, 1) + i * step
  return { t, o: c, h: c * 1.002, l: c * 0.998, c, closeTime: t + step - 1, v: 10, quoteVolume: c * 10, takerBuyBase: 6 }
}

for (const n of [0, 1, 2, 3, 4, 7, 19, 20, 21, 199, 200, 201, 499, 500, 2880]) {
  const values = Array.from({ length: n }, (_, i) => i % 3 ? -random() * 60 : [-10, -15, -20, -30][i % 4])
  const original = values.slice()
  const rows = values.map((v, i) => candle(i + Math.floor(i / 55), 100 + v))
  for (const math of native ? [rust, native] : [rust]) {
    assert.deepEqual(math.stress(values), ts.stress(values))
    assert.deepEqual(math.peerMedians(values), ts.peerMedians(values))
    for (const period of [0, 1, 2, 20, 24, 200, n + 1]) {
      const expected = ts.ema(values, period)
      assert.deepEqual(math.ema(values, period), expected)
      if (period > 0 && period <= n) {
        assert.deepEqual(math.emaSuffix!(values.slice(period), period, expected[period - 1]!), expected.slice(period))
      }
      assert.deepEqual(math.drawdowns(rows, period, step), ts.drawdowns(rows, period, step))
    }
  }
  assert.deepEqual(values, original)
}
// Force memory growth between small calls. Outputs must not alias scratch space.
const saved = rust.peerMedians([1, 2, 3])
const large = Array.from({ length: 100_000 }, () => random())
assert.deepEqual(rust.stress(large), ts.stress(large))
assert.deepEqual(saved, new Float64Array([2.5, 2, 1.5]))
assert.deepEqual(rust.stress([]), ts.stress([]))

function fixture(count: number, bars: number, crash: boolean) {
  const ranking = Array.from({ length: count }, (_, i) => ({
    symbol: 'ZZ' + i + 'USDT', baseAsset: 'ZZ' + i, quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING',
  }))
  const candles = new Map(ranking.map(({ symbol }, k) => [symbol, Array.from({ length: bars }, (_, i) => {
    const since = i - 300 - k % 3
    const price = crash && since >= 0 && k % 5 !== 0 ? (since ? 82 + random() * 10 : 67 + k % 4) : 100 + random()
    return candle(i, price)
  })]))
  return { ranking, candles, failures: new Map<string, string>(), tickers: new Map() }
}

const calls = { drawdowns: 0, ema: 0, stress: 0, peers: 0 }
const traced: MarketMath = {
  drawdowns(...args) { calls.drawdowns++; return rust.drawdowns(...args) },
  ema(...args) { calls.ema++; return rust.ema(...args) },
  stress(values) { calls.stress++; return rust.stress(values) },
  peerMedians(values) { calls.peers++; return rust.peerMedians(values) },
}
for (const [bars, crash, kind] of [[10, false, 'unavailable'], [500, false, 'none'],
  [301, true, 'pending'], [500, true, 'event']] as const) {
  const input = fixture(15, bars, crash)
  const reference = computeSnapshot(input, config)
  assert.equal(reference.kind, kind)
  assert.deepEqual(computeSnapshot(input, config, undefined, traced), reference)
  if (native) assert.deepEqual(computeSnapshot(input, config, undefined, native), reference)
}
for (const [name, count] of Object.entries(calls)) assert(count > 0, name + ' kernel was bypassed')

const { candles } = fixture(30, 500, true)
candles.get('ZZ0USDT')!.splice(290, 3)
candles.get('ZZ1USDT')!.splice(360)
const diagnostics = (math: MarketMath) => marketStressDiagnostics(candles, 24, config.eventStress, 95, candles.size, step, math)
assert.deepEqual(diagnostics(rust), diagnostics(ts))
if (native) assert.deepEqual(diagnostics(native), diagnostics(ts))
console.log('Rust parity passed for individual kernels, gapped diagnostics and all four snapshot outcomes.',
  native ? 'Wasm + native' : 'Wasm', calls)

if (process.argv.includes('--profile')) {
  // Include the bridge, validation, both detection passes and chart JSON.
  // Worker startup, SQLite and network time are outside this measurement.
  const input = fixture(500, 500, true)
  const run = (math: MarketMath) => computeSnapshot(input, config, undefined, math)
  assert.deepEqual(run(ts), run(rust))
  const samples = { ts: [] as number[], wasm: [] as number[] }
  const engines = { ts, wasm: rust }
  const order = ['ts', 'wasm'] as const
  for (let i = 0; i < 8; i++) {
    for (const key of i % 2 ? [...order].reverse() : order) {
      const start = performance.now()
      const snapshot = run(engines[key])
      samples[key].push(performance.now() - start)
      assert.equal(snapshot.kind, 'event')
    }
  }
  for (const key of order) {
    const sorted = samples[key].slice().sort((a, b) => a - b)
    console.log(JSON.stringify({ engine: key, symbols: 500, bars: 500,
      medianMs: (sorted[3] + sorted[4]) / 2, samplesMs: samples[key] }))
  }
}
