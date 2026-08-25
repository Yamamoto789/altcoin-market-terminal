import assert from 'node:assert/strict'
import type { VenueId } from '../server/storage/types.ts'
import { MultiVenueFeedManager } from '../server/venues/feedManager.ts'
import { ResilientVenueStream } from '../server/venues/resilientStream.ts'
import {
  BinanceStreamProtocol, BybitStreamProtocol, HyperliquidStreamProtocol, OkxStreamProtocol,
} from '../server/venues/streamProtocols.ts'
import type { VenueStreamProtocol, WebSocketEventLike, WebSocketLike } from '../server/venues/streamTypes.ts'
import {
  supported, unsupported, type CapabilitySupport, type NormalizedInstrument, type VenueAdapter, type VenueCapability,
} from '../server/venues/types.ts'

const pause = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds))

class FakeSocket implements WebSocketLike {
  readyState = 0
  readonly sent: string[] = []
  readonly listeners = new Map<string, ((event: WebSocketEventLike) => void)[]>()

  addEventListener(type: 'open' | 'message' | 'error' | 'close', listener: (event: WebSocketEventLike) => void): void {
    this.listeners.set(type, [...this.listeners.get(type) ?? [], listener])
  }

  send(data: string): void { this.sent.push(data) }
  close(): void { this.readyState = 3; this.emit('close') }
  open(): void { this.readyState = 1; this.emit('open') }
  message(data: unknown): void { this.emit('message', { data }) }
  fail(): void { this.emit('error') }
  disconnect(): void { this.readyState = 3; this.emit('close') }
  private emit(type: string, event: WebSocketEventLike = {}): void {
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

const instrument = (venue: VenueId, venueSymbol: string): NormalizedInstrument => ({
  id: `${venue}:PERPETUAL:${venueSymbol}`, canonicalId: `BTC:USDT:USDT:PERPETUAL:NONE`, venue, venueSymbol,
  base: 'BTC', quote: 'USDT', settle: 'USDT', marketType: 'PERPETUAL', contractType: 'LINEAR',
  contractMultiplier: 1, contractMultiplierUnit: 'BASE', tickSize: 0.1, quantityStep: 0.001,
  quantityUnit: 'BASE', fundingIntervalHours: 8, expiryAt: null, status: 'TRADING', indexSymbol: 'BTCUSDT',
  observedAt: 1_700_000_000_000, metadata: {},
})

function verifyProtocols(): void {
  const fixtures: { protocol: VenueStreamProtocol; instrument: NormalizedInstrument; message: unknown }[] = [
    { protocol: new BinanceStreamProtocol(), instrument: instrument('BINANCE', 'BTCUSDT'), message: JSON.stringify({ s: 'BTCUSDT', b: '100', B: '2', a: '101', A: '3' }) },
    { protocol: new OkxStreamProtocol(), instrument: instrument('OKX', 'BTC-USDT-SWAP'), message: JSON.stringify({ arg: { channel: 'tickers', instId: 'BTC-USDT-SWAP' }, data: [{ bidPx: '100', bidSz: '2', askPx: '101', askSz: '3', ts: '1700000000000' }] }) },
    { protocol: new BybitStreamProtocol(), instrument: instrument('BYBIT', 'BTCUSDT'), message: JSON.stringify({ topic: 'tickers.BTCUSDT', ts: 1_700_000_000_000, data: { bid1Price: '100', bid1Size: '2', ask1Price: '101', ask1Size: '3' } }) },
    { protocol: new HyperliquidStreamProtocol(), instrument: instrument('HYPERLIQUID', 'BTC'), message: JSON.stringify({ channel: 'bbo', data: { coin: 'BTC', time: 1_700_000_000_000, bbo: [{ px: '100', sz: '2', n: 1 }, { px: '101', sz: '3', n: 1 }] } }) },
  ]
  for (const fixture of fixtures) {
    const parsed = fixture.protocol.parse(fixture.message, new Map([[fixture.instrument.venueSymbol, fixture.instrument]]), 1_700_000_000_001)
    assert.equal(parsed.length, 1, `${fixture.protocol.venue} fixture should yield one quote`)
    assert.deepEqual({ bid: parsed[0].bid, ask: parsed[0].ask, bidSize: parsed[0].bidSize, askSize: parsed[0].askSize }, { bid: 100, ask: 101, bidSize: 2, askSize: 3 })
    assert.ok(fixture.protocol.subscribe([fixture.instrument]).every((message) => message.includes(fixture.instrument.venueSymbol.toLowerCase()) || message.includes(fixture.instrument.venueSymbol)))
  }
}

async function verifyReconnectStaleAndShutdown(): Promise<void> {
  const sockets: FakeSocket[] = []
  const snapshots: ReturnType<ResilientVenueStream['snapshot']>[] = []
  const stream = new ResilientVenueStream(
    new OkxStreamProtocol(), [instrument('OKX', 'BTC-USDT-SWAP')],
    () => { const socket = new FakeSocket(); sockets.push(socket); return socket },
    { staleAfterMs: 20, heartbeatMs: 10, reconnectBaseMs: 5, reconnectMaxMs: 10 }, Date.now,
    (snapshot) => snapshots.push(snapshot),
  )
  stream.start()
  assert.equal(sockets.length, 1)
  sockets[0].open()
  assert.ok(sockets[0].sent[0].includes('subscribe'))
  sockets[0].message(JSON.stringify({ arg: { channel: 'tickers', instId: 'BTC-USDT-SWAP' }, data: [{ bidPx: '100', askPx: '101', bidSz: '2', askSz: '3' }] }))
  assert.equal(stream.snapshot().health.state, 'CONNECTED')
  sockets[0].message(JSON.stringify({ arg: { channel: 'tickers', instId: 'BTC-USDT-SWAP' }, data: [{ bidPx: '100.5', bidSz: '4' }] }))
  assert.deepEqual(
    { bid: stream.snapshot().quotes[0].bid, ask: stream.snapshot().quotes[0].ask, askSize: stream.snapshot().quotes[0].askSize },
    { bid: 100.5, ask: 101, askSize: 3 },
    'partial deltas must preserve the unchanged side',
  )
  await pause(25)
  assert.equal(stream.snapshot().health.state, 'STALE')
  sockets[0].disconnect()
  await pause(8)
  assert.equal(sockets.length, 2, 'closed socket should reconnect')
  sockets[1].open()
  assert.ok(sockets[1].sent[0].includes('subscribe'), 'subscriptions must be restored after reconnect')
  const beforeStop = sockets.length
  stream.stop()
  await pause(15)
  assert.equal(sockets.length, beforeStop, 'graceful stop must cancel reconnects')
  assert.equal(stream.snapshot().health.state, 'DISCONNECTED')
  assert.ok(snapshots.some((snapshot) => snapshot.health.state === 'STALE'))
}

const capabilities = Object.fromEntries([
  'INSTRUMENTS', 'TICKER', 'TOP_OF_BOOK', 'FUNDING', 'OPEN_INTEREST', 'MARK_PRICE', 'INDEX_PRICE', 'DEPTH', 'HEALTH',
].map((key) => [key, 'SUPPORTED'])) as Record<VenueCapability, CapabilitySupport>

class FixtureAdapter implements VenueAdapter {
  readonly capabilities = capabilities
  constructor(readonly venue: VenueId, private readonly broken: boolean) {}
  async getInstruments() {
    if (this.broken) throw new Error('fixture venue unavailable')
    return supported('INSTRUMENTS', [instrument(this.venue, this.venue === 'OKX' ? 'BTC-USDT-SWAP' : 'BTCUSDT')], 'fixture', Date.now())
  }
  async getTicker(value: NormalizedInstrument) { return supported('TICKER', { instrumentId: value.id, venue: value.venue, venueSymbol: value.venueSymbol, last: 100, bid: 99, ask: 101, bidSize: 1, askSize: 1, volume24h: 10, volumeUnit: 'BASE' as const, quoteVolume24h: 1_000, observedAt: Date.now() }, 'fixture', Date.now()) }
  async getTopOfBook() { return unsupported<never>('TOP_OF_BOOK', 'fixture') }
  async getFunding(value: NormalizedInstrument) { return supported('FUNDING', { instrumentId: value.id, venue: value.venue, venueSymbol: value.venueSymbol, rate: 0.0001, fundingAt: null, nextFundingAt: null, intervalHours: 8, knownAt: Date.now() }, 'fixture', Date.now()) }
  async getOpenInterest(value: NormalizedInstrument) { return supported('OPEN_INTEREST', { instrumentId: value.id, venue: value.venue, venueSymbol: value.venueSymbol, contracts: 10, base: 10, quote: 1_000, raw: 10, rawUnit: 'BASE' as const, knownAt: Date.now() }, 'fixture', Date.now()) }
  async getMarkPrice(value: NormalizedInstrument) { return supported('MARK_PRICE', { instrumentId: value.id, venue: value.venue, venueSymbol: value.venueSymbol, kind: 'MARK' as const, price: 100, knownAt: Date.now() }, 'fixture', Date.now()) }
  async getIndexPrice(value: NormalizedInstrument) { return supported('INDEX_PRICE', { instrumentId: value.id, venue: value.venue, venueSymbol: value.venueSymbol, kind: 'INDEX' as const, price: 100, knownAt: Date.now() }, 'fixture', Date.now()) }
  async getDepth(value: NormalizedInstrument) { return supported('DEPTH', { instrumentId: value.id, venue: value.venue, venueSymbol: value.venueSymbol, bids: [{ price: 99, quantity: 1, quantityUnit: 'BASE' as const }], asks: [{ price: 101, quantity: 1, quantityUnit: 'BASE' as const }], sequence: null, knownAt: Date.now() }, 'fixture', Date.now()) }
  async health() { return supported('HEALTH', { venue: this.venue, state: 'CONNECTED' as const, observedAt: Date.now(), lastSuccessfulAt: Date.now(), latencyMs: 1, error: null }, 'fixture', Date.now()) }
}

async function verifyVenueIsolation(): Promise<void> {
  const sockets: FakeSocket[] = []
  const manager = new MultiVenueFeedManager(
    [new FixtureAdapter('BINANCE', false), new FixtureAdapter('OKX', true)], null,
    { restPollMs: 10_000, stream: { reconnectBaseMs: 5, reconnectMaxMs: 10 } },
    () => { const socket = new FakeSocket(); sockets.push(socket); return socket },
    [new BinanceStreamProtocol(), new OkxStreamProtocol()],
  )
  await manager.start()
  assert.equal(manager.snapshot().feeds.length, 1, 'healthy venue must publish despite peer failure')
  const statuses = new Map(manager.snapshot().venues.map((status) => [status.venue, status]))
  assert.equal(statuses.get('OKX')?.health.state, 'DEGRADED')
  assert.equal(statuses.get('BINANCE')?.instrumentsTracked, 1)
  assert.equal(sockets.length, 1, 'only healthy venue should start a stream')
  manager.stop()
}

verifyProtocols()
await verifyReconnectStaleAndShutdown()
await verifyVenueIsolation()
console.log('Venue feed verification passed: protocols, reconnect, resubscribe, stale state, shutdown, and venue isolation.')
