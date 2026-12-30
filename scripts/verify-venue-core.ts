// Rust and TypeScript must agree on every venue path. Synthetic data only: this
// script never connects to a venue or opens the user database.
import assert from 'node:assert/strict'
import { VenueCore, venueModule } from '../server/compute/venueCore.ts'
import {
  createFeedProcessor, MAX_FRAME_LENGTH, MAX_QUEUED_FRAMES, ReferenceProcessor, WasmProcessor, type FeedProcessor,
} from '../server/compute/venueFeed.ts'
import { typescriptVenueMath, venueMath, wasmVenueMath } from '../server/compute/venueMath.ts'
import { opportunityScannerConfigFromEnv, scanOpportunities, type OpportunityScanSnapshot } from '../server/domain/opportunityScanner.ts'
import { buildRelativeValueSnapshot } from '../server/domain/relativeValue.ts'
import { OpportunityService } from '../server/services/opportunityService.ts'
import type { VenueHealthState, VenueId } from '../server/storage/types.ts'
import { MultiVenueFeedManager, type MultiVenueFeedSnapshot, type VenueInstrumentFeed } from '../server/venues/feedManager.ts'
import { FetchJsonTransport } from '../server/venues/http.ts'
import { createVenueAdapters } from '../server/venues/registry.ts'
import { ResilientVenueStream } from '../server/venues/resilientStream.ts'
import { venueStreamProtocols } from '../server/venues/streamProtocols.ts'
import type { VenueStreamProtocol, WebSocketEventLike, WebSocketLike } from '../server/venues/streamTypes.ts'
import type { NormalizedDepthLevel, NormalizedInstrument } from '../server/venues/types.ts'

const now = 1_700_000_000_000
const venues: VenueId[] = ['BINANCE', 'OKX', 'BYBIT', 'HYPERLIQUID']
const turn = () => new Promise(resolve => setImmediate(resolve))
const withEngine = <T>(mode: string, run: () => T): T => {
  const previous = process.env.AMT_COMPUTE_ENGINE
  process.env.AMT_COMPUTE_ENGINE = mode
  const restore = () => {
    if (previous === undefined) delete process.env.AMT_COMPUTE_ENGINE
    else process.env.AMT_COMPUTE_ENGINE = previous
  }
  try {
    const result = run()
    if (result instanceof Promise) return result.finally(restore) as T
    restore()
    return result
  } catch (error) { restore(); throw error }
}

let seed = 90210
const random = () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 2 ** 32
}
const chance = (probability: number) => random() < probability
const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]

const module = withEngine('wasm', venueModule)
assert(module)
assert.deepEqual(WebAssembly.Module.imports(module), [])
assert.equal(withEngine('ts', venueModule), undefined)
assert.throws(() => new VenueCore(new WebAssembly.Module(Uint8Array.of(0, 97, 115, 109, 1, 0, 0, 0))), /build:core/)

const instrument = (venue: VenueId, venueSymbol: string, overrides: Partial<NormalizedInstrument> = {}): NormalizedInstrument => ({
  id: `${venue}:PERPETUAL:${venueSymbol}`, canonicalId: 'BTC:USDT:USDT:PERPETUAL:NONE', venue, venueSymbol,
  base: 'BTC', quote: 'USDT', settle: 'USDT', marketType: 'PERPETUAL', contractType: 'LINEAR',
  contractMultiplier: 1, contractMultiplierUnit: 'BASE', tickSize: 0.1, quantityStep: 0.001, quantityUnit: 'BASE',
  fundingIntervalHours: 8, expiryAt: null, status: 'TRADING', indexSymbol: null, observedAt: now, metadata: {}, ...overrides,
})
const protocols = new Map(venueStreamProtocols().map(protocol => [protocol.venue, protocol]))
const symbols: Record<VenueId, string> = { BINANCE: 'BTCUSDT', OKX: 'BTC-USDT-SWAP', BYBIT: 'BTCUSDT', HYPERLIQUID: 'kPEPE' }

type Sides = { bid?: unknown; ask?: unknown; bidSize?: unknown; askSize?: unknown }
function frame(venue: VenueId, symbol: string, { bid, ask, bidSize, askSize }: Sides, time: unknown): unknown {
  switch (venue) {
    case 'BINANCE': return { s: symbol, b: bid, a: ask, B: bidSize, A: askSize, E: time }
    case 'OKX': return { arg: { channel: 'tickers', instId: symbol }, data: [{ bidPx: bid, askPx: ask, bidSz: bidSize, askSz: askSize, ts: time }] }
    case 'BYBIT': return { topic: `tickers.${symbol}`, ts: time, data: { bid1Price: bid, ask1Price: ask, bid1Size: bidSize, ask1Size: askSize } }
    case 'HYPERLIQUID': return { channel: 'bbo', data: { coin: symbol, time, bbo: [{ px: bid, sz: bidSize, n: 1 }, { px: ask, sz: askSize, n: 2 }] } }
  }
}

function comparableDrain(processor: FeedProcessor) {
  const { quotes, lastSuccessfulAt, recovered, failure } = processor.drain()
  return {
    quotes: quotes.sort((a, b) => a.instrumentId.localeCompare(b.instrumentId)), lastSuccessfulAt, recovered,
    failure: failure && String(failure.error),
  }
}

// 1. Frames: every coercion JavaScript applies, damaged JSON, and random deltas.
const oddValues: unknown[] = [undefined, null, '', ' ', '0', 0, -1, '-1', '1e400', 1e308, '1e-320', 'NaN', 'Infinity', '-Infinity', '0x65', '0b1',
  '1_0', '1.', '.5', '+7', '1e2', ' 12.5\n', '\u00a08\ufeff', '\u00859', true, false, [], [5], {}, '9007199254740993', 0.1 + 0.2,
  '123456789.12345678901234567890']
const rawFrames: Record<VenueId, string[]> = {
  BINANCE: ['{"data":{"s":"BTCUSDT","b":"1","a":"2"},"s":"nope"}', '{"data":[],"s":"BTCUSDT","b":"1","a":"2"}',
    '{"data":null,"s":"BTCUSDT","b":"1","a":"2"}', '{"s":"BTC\\u0055SDT","b":"1","b":"3","a":"4"}', '{"result":null,"id":1}'],
  OKX: ['pong', '"pong"', '{"event":"subscribe","arg":{"channel":"tickers","instId":"BTC-USDT-SWAP"}}',
    '{"arg":{"channel":"tickers","instId":"BTC-USDT-SWAP"},"data":[{"bidPx":"5","askPx":"6"},{"bidPx":"7"},4,"x",[]]}',
    '{"arg":{"channel":"tickers","instId":"BTC-USDT-SWAP"},"data":[{"bidPx":"5","askPx":"6"},null]}',
    '{"arg":{"channel":"tickers","instId":"other"},"data":[null]}', '{"arg":{"channel":"books","instId":"other"},"data":[null]}'],
  BYBIT: ['{"op":"pong","topic":"tickers.BTCUSDT","data":{"bid1Price":"1"}}', '{"ret_msg":"pong","success":true}',
    '{"topic":"tickers.BTCUSDT","data":[1]}', '{"topic":"tickers.BTCUSDT","data":"x"}', '{"topic":"kline.BTCUSDT","data":{"bid1Price":"1"}}'],
  HYPERLIQUID: ['{"channel":"pong"}', '{"channel":"subscriptionResponse","data":{"method":"subscribe"}}',
    '{"channel":"bbo","data":{"coin":"kPEPE","time":1700000000000,"bbo":[null,{"px":"3","sz":"1"}]}}',
    '{"channel":"bbo","data":{"coin":"kPEPE","bbo":[]}}', '{"channel":"bbo","data":{"coin":"kPEPE","bbo":{"0":{"px":"3"}}}}', '{"channel":"bbo","data":null}'],
}
const damagedFrames = ['', ' ', '{', 'null', '[]', '[null]', '1', '"text"', '{"a":1,}', '\ufeff{}', '{"a":"\t"}', '{"a":"\\x"}', '{} {}',
  '['.repeat(80) + ']'.repeat(80), '{"\ud83d\ude00":"\\ud83d\\ude00\\ud83d"}']
let compared = 0, deferred = 0, failures = 0
for (const venue of venues) {
  const protocol = protocols.get(venue)!
  const rows = [symbols[venue], 'SECOND'].map(symbol => instrument(venue, symbol))
  const table = new Map(rows.map(row => [row.venueSymbol, row]))
  const reference = new ReferenceProcessor(protocol, table, 30_000)
  const rust = new WasmProcessor(module, protocol, table, 30_000)
  const compare = (data: unknown, receivedAt: number) => {
    assert.equal(rust.push(data, receivedAt), true)
    assert.equal(reference.push(data, receivedAt), true)
    compared++
  }
  const drain = (label: string) => {
    const drained = rust.drain.bind(rust)
    let count = 0
    const actual = comparableDrain({ engine: rust.engine, push: rust.push, reset: rust.reset, drain: () => {
      const update = drained()
      count = update.deferred
      return update
    } })
    const expected = comparableDrain(reference)
    assert.deepEqual(actual, expected, label)
    deferred += count
    if (expected.failure) {
      failures++
      rust.reset()
      reference.reset()
    }
  }
  for (const text of [...rawFrames[venue], ...damagedFrames]) {
    compare(text, now)
    drain(`${venue} ${text}`)
  }
  for (const value of oddValues) for (const field of ['bid', 'ask', 'bidSize', 'askSize', 'time']) {
    const { time = now, ...sides } = { bid: '100', ask: '101', bidSize: '2', askSize: '3', [field]: value } as Record<string, unknown>
    compare(JSON.stringify(frame(venue, symbols[venue], sides, time)), now + 1)
    drain(`${venue} ${field}=${JSON.stringify(value)}`)
  }
  // A quote exactly at the staleness limit still counts as fresh, one later does not.
  for (const age of [30_000, 30_001]) {
    rust.reset()
    reference.reset()
    compare(JSON.stringify(frame(venue, symbols[venue], { bid: '100', ask: '101' }, now)), now + age)
    drain(`${venue} age ${age}`)
  }
  for (let round = 0; round < 3_000; round++) {
    for (let burst = Math.ceil(random() * 6); burst > 0; burst--) {
      const at = now + round * 10
      const price = () => chance(0.15) ? undefined : chance(0.03) ? pick(oddValues) : (100 + random()).toFixed(3)
      const time = chance(0.05) ? pick([undefined, 0, -5, at + 4_999, at + 5_001, at - 40_000, 'x']) : pick([at, String(at - 5), at - 20])
      let text = JSON.stringify(frame(venue, pick([symbols[venue], symbols[venue], 'SECOND', 'UNKNOWN']),
        { bid: price(), ask: price(), bidSize: price(), askSize: price() }, time))
      if (chance(0.05)) {
        const cut = Math.floor(random() * text.length)
        text = text.slice(0, cut) + (chance(0.5) ? '' : pick(['"', '}', ',', '0', '\\', ' ']) + text.slice(cut + 1))
      }
      if (chance(0.1)) text = JSON.stringify(JSON.parse(isJson(text) ? text : '{}'), null, 2)
      compare(text, at)
    }
    drain(`${venue} round ${round}`)
    if (chance(0.01)) { rust.reset(); reference.reset() }
  }
}
function isJson(text: string): boolean {
  try { JSON.parse(text); return true } catch { return false }
}
assert(deferred > 0 && deferred < compared / 20 && failures > 0)

// 2. The stream keeps its queue bounded, loses nothing and ends in the same state with both engines.
class FakeSocket implements WebSocketLike {
  readyState = 0
  readonly sent: string[] = []
  private readonly listeners = new Map<string, ((event: WebSocketEventLike) => void)[]>()
  addEventListener(type: string, listener: (event: WebSocketEventLike) => void): void {
    this.listeners.set(type, [...this.listeners.get(type) ?? [], listener])
  }
  send(data: string): void { this.sent.push(data) }
  close(): void { this.readyState = 3 }
  open(): void { this.readyState = 1; this.emit('open') }
  message(data: unknown): void { this.emit('message', { data }) }
  emit(type: string, event: WebSocketEventLike = {}): void { for (const listener of this.listeners.get(type) ?? []) listener(event) }
}
async function streamStates(mode: 'ts' | 'wasm') {
  const states: unknown[] = [], sockets: FakeSocket[] = []
  let clock = now, stream!: ResilientVenueStream, emitted = 0
  withEngine(mode, () => {
    stream = new ResilientVenueStream(protocols.get('BYBIT')!, [instrument('BYBIT', 'BTCUSDT')],
      () => { const socket = new FakeSocket(); sockets.push(socket); return socket },
      { staleAfterMs: 1_000, heartbeatMs: 0, reconnectBaseMs: 2, reconnectMaxMs: 8 }, () => clock, () => { emitted++ })
  })
  assert.equal(stream.ingestion().engine, mode === 'ts' ? 'ts' : 'rust-wasm')
  const send = (sides: Sides, at = clock) => sockets.at(-1)!.message(JSON.stringify(frame('BYBIT', 'BTCUSDT', sides, at)))
  const record = () => states.push(stream.snapshot())
  stream.start()
  try {
    sockets[0].open()
    record()
    // The ask is sent once. Dropping queued frames would lose it.
    send({ bid: '100', bidSize: '1', ask: '200', askSize: '7' })
    const before = emitted
    for (let i = 1; i < 2_000; i++) send({ bid: String(100 + i / 100), bidSize: '1' })
    assert.equal(emitted, before, 'a burst is reported once')
    const pending = stream.ingestion()
    assert.equal(pending.maxQueuedFrames, MAX_QUEUED_FRAMES)
    assert.equal(pending.backpressureDrains, 3)
    assert.equal(pending.queuedFrames, 2_000 - 3 * MAX_QUEUED_FRAMES)
    await turn()
    assert.equal(emitted, before + 1)
    assert.equal(stream.ingestion().queuedFrames, 0)
    assert.equal(stream.ingestion().receivedFrames, 2_000)
    record()
    const { quotes: [quote] } = stream.snapshot()
    assert.deepEqual([quote.bid, quote.ask, quote.askSize], [119.99, 200, 7])
    clock += 50
    send({ bid: '101', ask: '102' })
    sockets[0].emit('close')
    record()
    await new Promise(resolve => setTimeout(resolve, 12))
    assert.equal(sockets.length, 2)
    sockets[1].open()
    send({ bid: '103', ask: '104' })
    // Text that no venue sends must not grow the queue. It fails the connection.
    sockets[1].message(' '.repeat(MAX_FRAME_LENGTH + 1))
    record()
    assert.match(stream.snapshot().health.error!, /frame exceeds/)
    assert.equal(stream.snapshot().reconnectAttempt, 1)
    await new Promise(resolve => setTimeout(resolve, 12))
    sockets[2].open()
    // Large frames reach the byte limit long before the frame limit.
    for (let i = 0; i < 9; i++) sockets[2].message('"' + 'é'.repeat(MAX_FRAME_LENGTH / 2) + '"')
    send({ bid: '105', ask: '106' })
    assert(stream.ingestion().backpressureDrains > 3)
    // The queued quote proves that this connection worked, so the backoff restarts.
    sockets[2].emit('close')
    record()
    assert.equal(stream.snapshot().reconnectAttempt, 1)
  } finally { stream.stop() }
  record()
  return states
}
assert.deepEqual(await streamStates('wasm'), await streamStates('ts'))

// A frame that breaks the protocol fails the connection, but only after the frames before it.
for (const mode of ['ts', 'wasm']) {
  const sockets: FakeSocket[] = []
  const stream = withEngine(mode, () => new ResilientVenueStream(protocols.get('OKX')!, [instrument('OKX', symbols.OKX)],
    () => { const socket = new FakeSocket(); sockets.push(socket); return socket }, { heartbeatMs: 0, reconnectBaseMs: 1 }, () => now))
  stream.start()
  sockets[0].open()
  sockets[0].message(JSON.stringify(frame('OKX', symbols.OKX, { bid: 1, ask: 2 }, now)))
  sockets[0].message(rawFrames.OKX[4])
  sockets[0].message(JSON.stringify(frame('OKX', symbols.OKX, { bid: 3, ask: 4 }, now)))
  const { health, failureCount, quotes } = stream.snapshot()
  assert.deepEqual([health.state, failureCount, quotes.length], ['DISCONNECTED', 1, 0])
  assert.match(health.error!, /null/)
  await new Promise(resolve => setTimeout(resolve, 8))
  if (mode === 'wasm') {
    // Simulate a trap. The poisoned instance is replaced and the venue reconnects.
    const core = (stream as unknown as { processor: { core: { core: object } } }).processor.core
    core.core = { ...core.core, venue_feed_drain() { throw new WebAssembly.RuntimeError('unreachable') } }
    sockets[1].open()
    sockets[1].message(JSON.stringify(frame('OKX', symbols.OKX, { bid: 5, ask: 6 }, now)))
    assert.match(stream.snapshot().health.error!, /unreachable/)
    await new Promise(resolve => setTimeout(resolve, 8))
  }
  sockets.at(-1)!.open()
  sockets.at(-1)!.message(JSON.stringify(frame('OKX', symbols.OKX, { bid: 7, ask: 8 }, now)))
  assert.equal(stream.snapshot().quotes[0].bid, 7)
  assert.equal(stream.snapshot().health.state, 'CONNECTED')
  stream.stop()
}
// Protocols without a Rust decoder keep their own parser.
const custom = { ...protocols.get('OKX')!, nativeDecoder: undefined } as VenueStreamProtocol
assert.equal(withEngine('wasm', () => createFeedProcessor(custom, new Map(), 1)).engine, 'ts')

// 3. Depth bodies: the adapters return the same book or raise the same error.
const books: Record<VenueId, (bids: unknown, asks: unknown, sequence?: unknown, time?: unknown) => unknown> = {
  BINANCE: (bids, asks, lastUpdateId, E) => ({ lastUpdateId, E, bids, asks }),
  OKX: (bids, asks, seqId, ts) => ({ code: '0', msg: '', data: [{ bids, asks, seqId, ts }] }),
  BYBIT: (b, a, u, ts) => ({ retCode: 0, retMsg: 'OK', result: { s: 'BTCUSDT', b, a, u, ts } }),
  HYPERLIQUID: (bids, asks, _sequence, time) => ({ coin: 'BTC', time, levels: [bids, asks] }),
}
const errorBodies = ['', '<html>', 'null', '[]', '{}', '{"code":"50011","msg":"limit","data":[]}', '{"code":"0","data":[]}', '{"code":"0","data":[null]}',
  '{"retCode":10001,"retMsg":"bad"}', '{"retCode":0}', '{"retCode":"0","result":{}}', '{"levels":null}', '{"levels":[[null,1,"x",[]]]}']
let bookCount = 0
for (const [index, venue] of venues.entries()) {
  const row = instrument(venue, symbols[venue], { quantityUnit: venue === 'OKX' ? 'CONTRACTS' : 'BASE' })
  const read = async (mode: string, body: string, limit?: number) => {
    const http = new FetchJsonTransport({ timeoutMs: 1_000, retryLimit: 0 },
      { fetch: async () => new Response(body), now: () => now + 9, sleep: async () => undefined })
    return withEngine(mode, () => createVenueAdapters(http)[index].getDepth(row, limit).catch(error => String(error)))
  }
  const check = async (body: string, limit?: number) => {
    const expected = await read('ts', body, limit)
    assert.deepEqual(await read('wasm', body, limit), expected, `${venue} ${body.slice(0, 200)}`)
    bookCount++
    return expected
  }
  const level = (price: unknown, quantity: unknown) => venue === 'HYPERLIQUID' ? { px: price, sz: quantity, n: 1 } : [price, quantity, '0', '1']
  const levels = (count: number) => Array.from({ length: count }, (_, i) => level((100 + i / 7).toFixed(4), (random() * 9).toFixed(3)))
  const normal = await check(JSON.stringify(books[venue](levels(30), levels(30), 9007199254740, String(now))), 20)
  assert(typeof normal === 'object' && normal.status === 'SUPPORTED' && normal.data.bids.length === (venue === 'HYPERLIQUID' ? 20 : 30))
  assert.deepEqual([normal.data.knownAt, normal.data.sequence], [now, venue === 'HYPERLIQUID' ? null : '9007199254740'])
  for (const body of errorBodies) await check(body)
  for (const value of oddValues) {
    await check(JSON.stringify(books[venue]([level(value, '1'), level('1', value), value], value, 1, now)))
    await check(JSON.stringify(books[venue](levels(1), levels(2), value, value)))
  }
}

// 4. Pricing: random markets, including unusable books, clocks, contracts and funding schedules.
const maybe = <T>(probability: number, odd: () => T, usual: () => T): T => chance(probability) ? odd() : usual()
function randomFeed(venue: VenueId, base: string, mid: number): VenueInstrumentFeed {
  const quote = maybe(0.1, () => 'USDC', () => 'USDT')
  const [quantityUnit, contractMultiplier, contractMultiplierUnit] = maybe<[NormalizedInstrument['quantityUnit'], number | null, NormalizedInstrument['contractMultiplierUnit']]>(0.3,
    () => pick([['CONTRACTS', 0.01, 'BASE'], ['CONTRACTS', 100, 'QUOTE'], ['CONTRACTS', null, null], ['CONTRACTS', 5, null], ['CONTRACTS', 0, 'BASE'], ['QUOTE', 1, 'BASE']]),
    () => ['BASE', 1, 'BASE'])
  const value = instrument(venue, `${base}-${venue}`, {
    base, quote, settle: maybe(0.05, () => 'USDC', () => quote), quantityUnit, contractMultiplier, contractMultiplierUnit,
    marketType: maybe(0.03, () => 'SPOT', () => 'PERPETUAL'), status: maybe(0.03, () => 'SUSPENDED', () => 'TRADING'),
  })
  const identity = { instrumentId: maybe(0.02, () => 'other', () => value.id), venue, venueSymbol: value.venueSymbol }
  const half = mid * random() * 0.0005
  const time = () => maybe(0.06, () => pick([now + 1, now + 6_000, now - 11_000, now - 95_000, 0, NaN]), () => now - Math.floor(random() * 3_000))
  const scale = quantityUnit === 'CONTRACTS' ? 100 : quantityUnit === 'QUOTE' ? mid : 1
  const levels = (direction: number): NormalizedDepthLevel[] => {
    const count = maybe(0.03, () => 0, () => 1 + Math.floor(random() * 12))
    const rows = Array.from({ length: count }, (_, i) => ({
      price: maybe(0.01, () => pick([0, -1, NaN, Infinity]), () => mid + direction * (half + mid * i * random() * 0.0004)),
      quantity: maybe(0.03, () => pick([0, -1, NaN, 1e-9]), () => scale * 20_000 / mid * random()),
      quantityUnit: maybe(0.01, () => 'other' as never, () => quantityUnit),
    }))
    return chance(0.1) ? rows.reverse() : rows
  }
  const side = (price: number) => maybe<number | null>(0.02, () => pick([null, 0]), () => price)
  const nextFundingAt = maybe<number | null>(0.15, () => pick([null, now, now - 1, now + 10 * 60_000, now + 60 * 60_000, now + 4 * 3_600_000]), () => now + 30 * 60_000)
  return {
    instrument: value, ticker: null, openInterest: null, markPrice: null, indexPrice: null,
    funding: maybe(0.05, () => null, () => ({
      ...identity, rate: maybe(0.05, () => 0, () => (random() - 0.5) / 1_000), fundingAt: null, nextFundingAt,
      intervalHours: maybe<number | null>(0.12, () => pick([null, 1, 4, 7, 0]), () => 8), knownAt: maybe(0.02, () => now - 130_000, () => now - 10),
    })),
    depth: maybe(0.03, () => null, () => ({ ...identity, bids: levels(-1), asks: levels(1), sequence: null, knownAt: time() })),
    topOfBook: maybe(0.02, () => null, () => ({ ...identity, bid: side(mid - half), ask: side(mid + half), bidSize: 1, askSize: 1, observedAt: time() })),
    observedAt: now, errors: [],
  }
}
function randomMarket(bases: number): MultiVenueFeedSnapshot {
  const feeds = Array.from({ length: bases }, (_, i) => {
    const mid = 10 ** (random() * 8 - 3)
    return venues.filter(() => chance(0.9)).map(venue => randomFeed(venue, `B${i}`, mid * (1 + (random() - 0.5) * 0.02)))
  }).flat()
  return {
    computedAt: now, feeds,
    venues: venues.map(venue => {
      const state: VenueHealthState = maybe(0.03, () => 'STALE', () => 'CONNECTED')
      return {
        venue, health: { venue, state, observedAt: now, lastSuccessfulAt: now, latencyMs: 1, error: null }, failureCount: 0,
        instrumentsDiscovered: 1, instrumentsTracked: 1, restLastSuccessfulAt: now, streamLastMessageAt: now, reconnectAttempt: 0,
      }
    }),
  }
}
const rust = wasmVenueMath(new VenueCore(module))
const configure = () => {
  const fee = (venue: VenueId) => [`VENUE_TAKER_FEE_BPS_${venue}`, maybe(0.1, () => '', () => (random() * 6).toFixed(2))]
  return {
    ...opportunityScannerConfigFromEnv({
      ...Object.fromEntries(venues.map(fee)), OPPORTUNITY_NOTIONALS_USD: pick(['1000,5000,10000', '250', '1000,1000000']),
      OPPORTUNITY_TARGET_NOTIONAL_USD: pick(['1000', '5000', '20000']), OPPORTUNITY_HOLDING_MINUTES: pick(['0', '20', '60', '600']),
    }),
    // A target outside the tiers is possible for callers that build their own config.
    ...(chance(0.03) ? { targetNotional: 777 } : {}),
  }
}
// Boundaries that random markets, or the scanner's own guards, rarely let through.
{
  const row = (venue: VenueId, bid: number, ask: number, size: number, levels: number): VenueInstrumentFeed => {
    const value = instrument(venue, venue), identity = { instrumentId: value.id, venue, venueSymbol: venue }
    const side = (price: number) => Array.from({ length: levels }, () => ({ price, quantity: size, quantityUnit: 'BASE' as const }))
    return { instrument: value, ticker: null, funding: null, openInterest: null, markPrice: null, indexPrice: null, topOfBook: null,
      depth: { ...identity, bids: side(bid), asks: side(ask), sequence: null, knownAt: now }, observedAt: now, errors: [] }
  }
  const end = now + 60 * 60_000
  for (const [size, levels] of [[0.1, 11], [500, 3]]) for (const nextFundingAt of [now - 1, now, now + 1, end - 1, end, end + 1, null]) {
    for (const intervalHours of [8, 7, 1, 0.5, 0, null]) {
      const leg = { rate: 0.0003, intervalHours, nextFundingAt }
      const batch = {
        computedAt: now, holdingMinutes: 60, notionals: [1, 1.1, 1.2], targetNotional: 1,
        cross: [{ buy: row('OKX', 0.9, 1, size, levels), sell: row('BYBIT', 1, 1.1, size, levels), dataFresh: true, grossEdgePct: 0,
          fees: { buy: 0.02, sell: 0.05 }, funding: { buy: leg, sell: { ...leg, rate: -0.0001 } } }],
        funding: [], basis: [],
      }
      const expected = typescriptVenueMath.scan(batch)
      assert.deepEqual(rust.scan(batch), expected)
      // Ten fills of 0.1 leave a rounding residue that must not touch an eleventh level.
      if (levels === 11) assert.equal(expected.cross[0].tiers[0].buy.levelsConsumed, 10)
      const cost = expected.cross[0].roundTrip!.fundingCostPct
      const announced = nextFundingAt !== null && nextFundingAt > now
      if (!announced) assert.equal(cost, null)
      else if (nextFundingAt > end) assert.equal(cost, 0)
      else if (intervalHours && nextFundingAt + intervalHours * 3_600_000 > end) assert(cost! > 0)
      else assert.equal(cost, null)
    }
  }
}
const seen = new Map<string, number>()
const count = (key: string) => seen.set(key, (seen.get(key) ?? 0) + 1)
for (let round = 0; round < 3_000; round++) {
  const market = randomMarket(1 + round % 3), config = configure()
  const relative = buildRelativeValueSnapshot(market, {}, typescriptVenueMath)
  assert.deepEqual(buildRelativeValueSnapshot(market, {}, rust), relative)
  const scan = scanOpportunities(relative, market, config, typescriptVenueMath)
  assert.deepEqual(scanOpportunities(relative, market, config, rust), scan)
  for (const row of [...scan.crossExchange, ...scan.funding, ...scan.basis]) {
    count(`${row.kind}:${row.classification}`)
    row.riskFlags.forEach(count)
  }
  for (const row of scan.crossExchange) {
    row.quality.issues.forEach(count)
    if (row.roundTrip) count(row.roundTrip.fundingCostPct ? 'paid funding' : 'round trip')
    if (row.depth.some(tier => tier.buy.levelsConsumed > 3)) count('deep walk')
  }
  if (scan.basis.some(row => row.basisPct)) count('basis')
}
for (const key of ['CROSS_EXCHANGE:ACTIONABLE', 'CROSS_EXCHANGE:THEORETICAL', 'FEE_UNKNOWN', 'TOP_OF_BOOK_UNUSABLE', 'DEPTH_UNAVAILABLE',
  'DEPTH_STALE', 'DEPTH_TIME_SKEW', 'CROSSED_DEPTH', 'INSUFFICIENT_LIQUIDITY', 'NON_POSITIVE_NET_EDGE', 'QUOTE_ASSET_MISMATCH', 'SETTLE_ASSET_MISMATCH',
  'FUNDING_WINDOW_MISMATCH', 'FUNDING_UNAVAILABLE', 'EXIT_COST_NOT_MODELED', 'EXIT_DEPTH_INSUFFICIENT', 'HOLDING_COST_UNKNOWN', 'REFERENCE_NOT_EXECUTABLE',
  'FUTURE_TIMESTAMP', 'MISSING_TOP_OF_BOOK', 'INVALID_TOP_OF_BOOK', 'STALE_QUOTE', 'QUOTE_TIME_SKEW', 'VENUE_NOT_CONNECTED', 'FUNDING_INTERVAL_UNAVAILABLE',
  'round trip', 'paid funding', 'deep walk', 'basis']) assert((seen.get(key) ?? 0) >= 10, `random markets rarely reach ${key}: ${seen.get(key)}`)

const market = randomMarket(1)
market.feeds = venues.slice(0, 2).map(venue => {
  const row = randomFeed(venue, 'BIG', 1e-300)
  row.instrument = instrument(venue, row.instrument.venueSymbol, { base: 'BIG' })
  row.depth = { instrumentId: row.instrument.id, venue, venueSymbol: row.instrument.venueSymbol, sequence: null, knownAt: now,
    bids: [{ price: 1e-300, quantity: 1e307, quantityUnit: 'BASE' }], asks: [1, 2, 3].map(i => ({ price: i * 1e-310, quantity: 1.7e308, quantityUnit: 'BASE' as const })) }
  row.topOfBook = { ...row.depth, bid: 1e-300, ask: 1.1e-300, bidSize: 1, askSize: 1, observedAt: now }
  return row
})
const config = opportunityScannerConfigFromEnv({})
for (const math of [typescriptVenueMath, rust]) {
  const relative = buildRelativeValueSnapshot(market, {}, math)
  assert.throws(() => scanOpportunities(relative, market, config, math), /Invalid base quantity/)
  assert.throws(() => scanOpportunities(relative, market, { ...config, notionals: [0] }, math), /requestedNotional must be positive/)
  const empty = buildRelativeValueSnapshot({ ...market, feeds: [] }, {}, math)
  assert.deepEqual(scanOpportunities(empty, { ...market, feeds: [] }, config, math).crossExchange, [])
}

// 5. The production defaults use Rust from socket and HTTP body to the published scan.
const calls = new Map<string, number>()
const call = VenueCore.prototype.call
async function production(mode: string): Promise<{ scan: OpportunityScanSnapshot; feeds: MultiVenueFeedSnapshot }> {
  const sockets = new Map<string, FakeSocket>()
  const respond = (input: string | URL | Request, init?: RequestInit): unknown => {
    const url = new URL(String(input)), path = url.pathname
    const type = init?.body ? (JSON.parse(String(init.body)) as { type: string }).type : ''
    const levels = (price: number, step: number) => [0, 1, 2].map(i => [String(price + step * i), '500'])
    if (url.hostname.includes('binance')) {
      if (path.endsWith('exchangeInfo')) return { symbols: path.startsWith('/fapi') ? [{ symbol: 'BTCUSDT', baseAsset: 'BTC', quoteAsset: 'USDT', marginAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' }] : [] }
      if (path.endsWith('premiumIndex')) return { markPrice: '100', indexPrice: '100', lastFundingRate: '0.0001', nextFundingTime: now + 7_200_000, time: now }
      if (path.endsWith('openInterest')) return { openInterest: '5', time: now }
      if (path.endsWith('depth')) return { lastUpdateId: 5, E: now, bids: levels(100, -0.1), asks: levels(100.1, 0.1) }
      return { lastPrice: '100' }
    }
    if (url.hostname.includes('okx')) {
      const data = path.endsWith('instruments') ? url.searchParams.get('instType') === 'SWAP'
        ? [{ instId: 'BTC-USDT-SWAP', instType: 'SWAP', uly: 'BTC-USDT', settleCcy: 'USDT', ctType: 'linear', ctVal: '0.01', ctValCcy: 'BTC', state: 'live' }] : []
        : path.endsWith('books') ? [{ bids: levels(103, -0.1).map(([p, q]) => [p, String(Number(q) * 100)]), asks: levels(103.1, 0.1).map(([p, q]) => [p, String(Number(q) * 100)]), seqId: 9, ts: String(now) }]
          : [{ last: '103', ts: String(now), oi: '1', markPx: '103', idxPx: '103', fundingRate: '0.0002', fundingTime: String(now + 7_200_000), nextFundingTime: String(now + 36_000_000) }]
      return { code: '0', data }
    }
    if (url.hostname.includes('bybit')) {
      if (path.endsWith('orderbook')) return { retCode: 0, result: { b: levels(101, -0.1), a: levels(101.1, 0.1), u: 3, ts: now } }
      if (path.endsWith('instruments-info')) return { retCode: 0, result: { list: url.searchParams.get('category') === 'linear'
        ? [{ symbol: 'BTCUSDT', baseCoin: 'BTC', quoteCoin: 'USDT', settleCoin: 'USDT', contractType: 'LinearPerpetual', fundingInterval: 480, status: 'Trading' }] : [] } }
      return { retCode: 0, result: { list: [{ lastPrice: '101', fundingRate: '0.0001', nextFundingTime: String(now + 7_200_000), openInterest: '4', markPrice: '101', indexPrice: '101' }] } }
    }
    if (type === 'l2Book') return { time: now, levels: [levels(102, -0.1), levels(102.1, 0.1)].map(side => side.map(([px, sz]) => ({ px, sz, n: 1 }))) }
    return type === 'metaAndAssetCtxs' ? [{ universe: [{ name: 'BTC', szDecimals: 5 }] }, [{ funding: '0.0001', openInterest: '1', markPx: '102', oraclePx: '102' }]]
      : [{ tokens: [], universe: [] }, []]
  }
  const http = new FetchJsonTransport({ timeoutMs: 1_000, retryLimit: 0, defaultOriginPolicy: { minIntervalMs: 0 } },
    { now: () => now, fetch: async (input, init) => new Response(JSON.stringify(respond(input, init))) })
  const { manager, service } = withEngine(mode, () => {
    const manager = new MultiVenueFeedManager(createVenueAdapters(http), null, { l2: false, stream: { heartbeatMs: 0 } },
      url => { const socket = new FakeSocket(); sockets.set(url, socket); return socket }, venueStreamProtocols(), () => now)
    return { manager, service: new OpportunityService(manager, null, opportunityScannerConfigFromEnv(
      Object.fromEntries(venues.map(venue => [`VENUE_TAKER_FEE_BPS_${venue}`, '2'])))) }
  })
  try {
    await withEngine(mode, () => manager.start())
    for (const protocol of venueStreamProtocols()) {
      const { venue } = protocol, bid = { BINANCE: 100, OKX: 103, BYBIT: 101, HYPERLIQUID: 102 }[venue]
      const socket = sockets.get(protocol.url)!
      socket.open()
      const symbol = manager.instruments(venue).find(row => row.marketType === 'PERPETUAL')!.venueSymbol
      socket.message(JSON.stringify(frame(venue, symbol, { bid: String(bid), ask: String(bid + 0.1), bidSize: '1', askSize: '1' }, now)))
    }
    const scan = withEngine(mode, () => service.rebuild())
    assert.equal(service.status().lastError, null)
    const engine = mode === 'ts' ? 'ts' : 'rust-wasm'
    assert.equal(service.status().operations.computeEngine, engine)
    assert.equal(manager.operationalStatus().computeEngine, engine)
    assert.deepEqual(manager.operationalStatus().ingestion.map(row => [row.venue, row.engine, row.receivedFrames, row.deferredFrames]),
      venues.map(venue => [venue, engine, 1, 0]))
    return { scan, feeds: manager.snapshot() }
  } finally { manager.stop() }
}
const log = console.log
console.log = () => undefined
try {
  const reference = await production('ts')
  VenueCore.prototype.call = function (name, ...args) {
    const result = call.call(this, name, ...args)
    calls.set(name, (calls.get(name) ?? 0) + (name === 'venue_feed_push' ? Number(result === 1) : 1))
    return result
  }
  assert.deepEqual(await production('wasm'), reference)
  assert.equal(reference.scan.coverage.crossExchange, 6)
  assert(reference.scan.coverage.actionable > 0)
  assert.equal(reference.scan.crossExchange[0].id, 'CROSS:BTC:BINANCE:OKX')
} finally {
  console.log = log
  VenueCore.prototype.call = call
}
assert.deepEqual(['venue_feed_push', 'venue_book_decode', 'venue_relative_value', 'venue_scan'].map(name => calls.get(name)), [4, 5, 1, 1])
assert.equal(withEngine('ts', venueMath), typescriptVenueMath)
log(`Venue core parity passed: ${compared} frames (${deferred} deferred to TypeScript), ${bookCount} depth bodies, 3000 random markets, `
  + 'bounded queues, reconnects, trap recovery and the production path.')

if (process.argv.includes('--profile')) {
  const median = (samples: number[]) => samples.sort((a, b) => a - b)[samples.length >> 1]
  const measure = (run: () => void, repeats = 15) => median(Array.from({ length: repeats }, () => {
    const start = performance.now()
    run()
    return performance.now() - start
  }))
  for (const venue of venues) {
    const protocol = protocols.get(venue)!, table = new Map([[symbols[venue], instrument(venue, symbols[venue])]])
    const frames = Array.from({ length: 50_000 }, (_, i) => JSON.stringify(frame(venue, symbols[venue],
      { bid: (60_000 + i % 90 / 10).toFixed(1), ask: (60_010 + i % 90 / 10).toFixed(1), bidSize: '1.234', askSize: '5.678' }, now + i)))
    const row: Record<string, unknown> = { profile: 'frames', venue, frames: frames.length }
    for (const processor of [new ReferenceProcessor(protocol, table, 30_000), new WasmProcessor(module, protocol, table, 30_000)]) {
      const ms = measure(() => {
        for (const [i, text] of frames.entries()) {
          while (!processor.push(text, now + i)) processor.drain()
          if (i % 16 === 15) processor.drain()
        }
        processor.drain()
      })
      row[`${processor.engine} µs/frame`] = Number((ms * 1_000 / frames.length).toFixed(3))
    }
    log(JSON.stringify(row))
  }
  for (const bases of [1, 25]) {
    const market = randomMarket(bases), config = opportunityScannerConfigFromEnv({})
    for (const feed of market.feeds) if (feed.depth) for (const side of ['bids', 'asks'] as const) {
      const [first] = feed.depth[side]
      if (first) feed.depth[side] = Array.from({ length: 20 }, (_, i) => ({ ...first, price: first.price * (1 + (side === 'asks' ? i : -i) / 1e4) }))
    }
    const row: Record<string, unknown> = { profile: 'scan', bases, feeds: market.feeds.length }
    for (const math of [typescriptVenueMath, rust]) {
      const run = () => scanOpportunities(buildRelativeValueSnapshot(market, {}, math), market, config, math)
      measure(run, 200)
      row[`${math.engine} ms`] = Number(measure(run, 101).toFixed(3))
    }
    log(JSON.stringify(row))
  }
}
