import { loadMarketModule } from './loadModule.ts'

type Call = (...args: number[]) => number
interface VenueExports {
  memory: WebAssembly.Memory
  abi_version: Call
  prepare: Call
  venue_output: Call
  venue_l2_open: Call
  venue_l2_apply: Call
  venue_l2_read: Call
  venue_l2_edge: Call
  venue_l2_reset: Call
  venue_feed_open: Call
  venue_feed_add: Call
  venue_feed_push: Call
  venue_feed_drain: Call
  venue_feed_apply: Call
  venue_feed_take: Call
  venue_feed_reset: Call
  venue_book_decode: Call
  venue_relative_value: Call
  venue_scan: Call
}
type VenueCall = Exclude<keyof VenueExports, 'memory' | 'abi_version' | 'prepare' | 'venue_output'>

const functions = ['abi_version', 'prepare', 'venue_output', 'venue_feed_open', 'venue_feed_add', 'venue_feed_push',
  'venue_l2_open', 'venue_l2_apply', 'venue_l2_read', 'venue_l2_edge', 'venue_l2_reset',
  'venue_feed_drain', 'venue_feed_apply', 'venue_feed_take', 'venue_feed_reset', 'venue_book_decode',
  'venue_relative_value', 'venue_scan'] as const
const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Venue codes shared with `Venue::from_code` in feed.rs. */
export const venueCodes = { BINANCE: 0, OKX: 1, BYBIT: 2, HYPERLIQUID: 3 } as const

/**
 * One Wasm instance and its shared buffer. Every write or call invalidates
 * earlier views, so results have to be consumed before the next call.
 */
export class VenueCore {
  private readonly module: WebAssembly.Module
  private core: VenueExports

  constructor(module: WebAssembly.Module) {
    this.module = module
    this.core = this.instantiate()
  }

  private instantiate(): VenueExports {
    const core = new WebAssembly.Instance(this.module).exports as unknown as VenueExports
    if (!(core.memory instanceof WebAssembly.Memory) || functions.some(name => typeof core[name] !== 'function')
      || core.abi_version() !== 1) throw new Error('Incompatible market-core venue ABI. Run npm run build:core')
    return core
  }

  private prepare(length: number): number {
    const pointer = this.core.prepare(length)
    if (!pointer) throw new RangeError('Venue batch exceeds Wasm buffer limit')
    return pointer
  }

  /** Returns the number of UTF-8 bytes written. */
  writeText(text: string): number {
    // UTF-8 needs at most three bytes per UTF-16 unit.
    const words = Math.max(1, Math.ceil(text.length * 3 / 8))
    const pointer = this.prepare(words)
    return encoder.encodeInto(text, new Uint8Array(this.core.memory.buffer, pointer, words * 8)).written
  }

  writeNumbers(values: ArrayLike<number>): void {
    const pointer = this.prepare(values.length)
    new Float64Array(this.core.memory.buffer, pointer, values.length).set(values)
  }

  call(name: VenueCall, ...args: number[]): number {
    try {
      return this.core[name](...args)
    } catch (error) {
      // A trap leaves borrowed state behind. Never reuse that instance.
      this.core = this.instantiate()
      throw error
    }
  }

  /** A view of the latest result. */
  numbers(length: number): Float64Array {
    return new Float64Array(this.core.memory.buffer, this.core.venue_output(), length)
  }

  text(byteOffset: number, length: number): string {
    return decoder.decode(new Uint8Array(this.core.memory.buffer, this.core.venue_output() + byteOffset, length))
  }
}

let loaded: { mode: string | undefined; module: WebAssembly.Module | undefined; core?: VenueCore } | null = null

function current() {
  const mode = process.env.AMT_COMPUTE_ENGINE
  if (!loaded || loaded.mode !== mode) loaded = { mode, module: loadMarketModule(mode) }
  return loaded
}

/** The module selected by AMT_COMPUTE_ENGINE. Undefined selects TypeScript. */
export const venueModule = (): WebAssembly.Module | undefined => current().module

/** Shared by scans and depth decoding. Feeds own separate instances. */
export function venueCore(): VenueCore | undefined {
  const engine = current()
  return engine.core ??= engine.module && new VenueCore(engine.module)
}
