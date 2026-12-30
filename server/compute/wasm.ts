import type { MarketMath } from './marketMath.ts'

interface MarketExports extends WebAssembly.Exports {
  memory: WebAssembly.Memory
  abi_version(): number
  prepare(length: number): number
  rolling_drawdowns(window: number, intervalMs: number): number
  moving_average(period: number): number
  ema_suffix(period: number, seed: number): number
  summarize_stress(): number
  peer_medians(): number
}

export function wasmMath(module: WebAssembly.Module): MarketMath {
  const core = new WebAssembly.Instance(module).exports as MarketExports
  if (core.abi_version?.() !== 1 || !(core.memory instanceof WebAssembly.Memory)
    || [core.prepare, core.ema_suffix, core.rolling_drawdowns, core.moving_average, core.summarize_stress, core.peer_medians]
      .some(fn => typeof fn !== 'function')) throw new Error('Incompatible market-core Wasm ABI')

  return batchMath({
    prepare(size) {
      const ptr = core.prepare(size)
      if (!ptr) throw new RangeError('Market batch exceeds Wasm buffer limit')
      return new Float64Array(core.memory.buffer, ptr, size)
    },
    run(op, batch, start, period = 0, scalar = 0) {
      // Kernel allocations may detach the JS view. Capture its address first.
      const offset = batch.byteOffset + start * 8
      const count = batch.length - start
      if (!core[op](period, scalar)) throw new Error('Invalid market-core batch')
      return new Float64Array(core.memory.buffer, offset, count)
    },
  })
}

interface BatchBackend {
  prepare(size: number): Float64Array
  run(op: 'rolling_drawdowns' | 'moving_average' | 'ema_suffix' | 'summarize_stress' | 'peer_medians',
      batch: Float64Array, start: number, period?: number, scalar?: number): Float64Array
}

export function batchMath({ prepare, run }: BatchBackend): MarketMath {
  return {
    drawdowns(candles, window, intervalMs) {
      const n = candles.length
      if (n === 0 || window > n) return new Float64Array(n).fill(NaN)
      const batch = prepare(n * 4)
      for (let i = 0; i < n; i++) {
        const bar = candles[i]
        batch[3 * i] = bar.t
        batch[3 * i + 1] = bar.h
        batch[3 * i + 2] = bar.c
      }
      return run('rolling_drawdowns', batch, n * 3, Math.max(1, window), intervalMs).slice()
    },
    ema(values, period) {
      const n = values.length
      if (period <= 0 || n < period) return Array(n).fill(null)
      const batch = prepare(2 * n)
      batch.set(values)
      const output = run('moving_average', batch, n, period)
      const series = new Array<number | null>(n).fill(null)
      for (let i = period - 1; i < n; i++) series[i] = output[i]
      return series
    },
    emaSuffix(values, period, seed) {
      if (!values.length) return []
      const batch = prepare(2 * values.length)
      batch.set(values)
      return Array.from(run('ema_suffix', batch, values.length, period, seed))
    },
    stress(values) {
      const batch = prepare(values.length + 8)
      batch.set(values)
      const out = run('summarize_stress', batch, values.length)
      return {
        medianDrawdownPct: out[0], drawdownP25Pct: out[1], drawdownP10Pct: out[2],
        breadthDown10Pct: out[3], breadthDown15Pct: out[4], breadthDown20Pct: out[5],
        breadthDown30Pct: out[6], crossSectionDispersion: out[7],
      }
    },
    peerMedians(values) {
      if (!values.length) return new Float64Array()
      const batch = prepare(values.length * 2)
      batch.set(values)
      return run('peer_medians', batch, values.length).slice()
    },
  }
}
