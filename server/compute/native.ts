import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { batchMath, wasmMath } from './wasm.ts'
import { typescriptMath, type MarketMath } from './marketMath.ts'
import { loadMarketModule } from './loadModule.ts'

const binary = fileURLToPath(new URL('./market_core.node', import.meta.url))
const opcodes = { rolling_drawdowns: 1, moving_average: 2, summarize_stress: 3, peer_medians: 4, ema_suffix: 5, history: 6 }
interface NativeBinding {
  run(op: number, buf: Float64Array, period: number, scalar: number): boolean
}

function binding(): NativeBinding {
  return createRequire(import.meta.url)(binary)
}

export function nativeHistory(batch: Float64Array) {
  if (!binding().run(opcodes.history, batch, 0, 0)) throw new Error('Invalid native history batch')
}

export function nativeMath(): MarketMath {
  const core = binding()
  let scratch = new Float64Array()
  return batchMath({
    prepare(size) {
      if (size > 4 * 1024 * 1024) throw new RangeError('Market batch exceeds native buffer limit')
      if (scratch.length < size) scratch = new Float64Array(size)
      return scratch.subarray(0, size)
    },
    run(op, batch, start, period = 0, scalar = 0) {
      if (!core.run(opcodes[op], batch, period, scalar)) throw new Error('Invalid native market batch')
      return batch.subarray(start)
    },
  })
}

export type Engine = 'native' | 'wasm' | 'ts'
export function selectEngine(mode = process.env.AMT_COMPUTE_ENGINE ?? 'auto'): Engine {
  if (mode === 'native' || (mode === 'auto' && existsSync(binary))) {
    if (typeof binding().run !== 'function') throw new Error('Invalid native market-core binding')
    return 'native'
  }
  return loadMarketModule(mode) ? 'wasm' : 'ts'
}

export function createMath(engine: Engine) {
  if (engine === 'native') return nativeMath()
  if (engine === 'wasm') return wasmMath(loadMarketModule('wasm')!)
  return typescriptMath
}
