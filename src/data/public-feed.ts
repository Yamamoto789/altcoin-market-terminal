import type { BinanceExchangeInfo, BinanceTicker } from '../../server/binance/types.ts'
import { discoverUniverse } from '../../server/binance/universe.ts'

export interface Quote { symbol: string; price: number; change: number; volume: number; at: number }
export interface Tape {
  quotes: Map<string, Quote>
  streamAt: number
  restAt: number
  error: string | null
}
const base = 'https://fapi.binance.com/fapi/v1'
const stream = 'wss://fstream.binance.com/market/ws/!ticker@arr'
const number = (value: unknown) => typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN

function quote(symbol: string, price: unknown, change: unknown, volume: unknown, time: unknown): Quote | null {
  const row = { symbol, price: number(price), change: number(change), volume: number(volume), at: number(time) }
  if (![row.price, row.change, row.volume].every(Number.isFinite) || row.price <= 0 || row.volume < 0 ||
      !Number.isSafeInteger(row.at) || row.at > Date.now() + 5_000 || row.at < Date.now() - 60_000) return null
  return row
}

export class PublicFeed {
  private tape: Tape = { quotes: new Map(), streamAt: 0, restAt: 0, error: null }
  private listeners = new Set<() => void>()
  private blockedUntil = 0
  private socket?: WebSocket
  private retryAt = 0
  private attempts = 0
  private polling = false
  private allowed = new Set<string>()
  private nextPoll = 0
  requests = 0

  read = () => this.tape
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }
  private update(patch: Partial<Tape>) {
    this.tape = { ...this.tape, ...patch }
    this.listeners.forEach(listener => listener())
  }

  async request<T>(endpoint: string): Promise<T> {
    if (Date.now() < this.blockedUntil) throw new Error('Binance rate limit · retry pending')
    this.requests++
    const response = await fetch(base + endpoint, {
      credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) {
      if ([418, 429, 403, 451].includes(response.status)) {
        const pause = response.status === 429 ? 60 : 300
        this.blockedUntil = Date.now() + Math.max(pause, Number(response.headers.get('retry-after')) || 0) * 1000
      }
      throw new Error('Binance HTTP ' + response.status)
    }
    return response.json()
  }

  private merge(rows: (Quote | null)[], via: 'streamAt' | 'restAt') {
    const quotes = new Map(this.tape.quotes)
    let at = 0
    for (const row of rows) {
      if (!row || !this.allowed.has(row.symbol)) continue
      at = Math.max(row.at, at)
      if (row.at >= (quotes.get(row.symbol)?.at ?? 0)) quotes.set(row.symbol, row)
    }
    if (at) this.update({ quotes, [via]: at, error: null })
    return at
  }

  private async tickers() {
    const rows = await this.request<(BinanceTicker & { closeTime: number })[]>('/ticker/24hr')
    const fresh = rows.map(r => quote(r.symbol, r.lastPrice, r.priceChangePercent, r.quoteVolume, r.closeTime))
    if (!this.merge(fresh, 'restAt')) throw new Error('Binance · no fresh tickers')
    return fresh
  }

  async bootstrap() {
    const universe = discoverUniverse(await this.request<BinanceExchangeInfo>('/exchangeInfo'), [])
    this.allowed = new Set([...universe.ranking, ...universe.benchmarks].map(row => row.symbol))
    const rows = await this.tickers()
    const volume = new Map(rows.filter(r => r !== null).map(r => [r.symbol, r.volume]))
    const ranking = universe.ranking.filter(r => volume.has(r.symbol))
      .sort((a, b) => volume.get(b.symbol)! - volume.get(a.symbol)!).slice(0, 48)
    if (ranking.length < 10) throw new Error('Binance · insufficient symbol coverage')
    this.allowed = new Set([...ranking, ...universe.benchmarks].map(row => row.symbol))
    this.update({ quotes: new Map([...this.tape.quotes].filter(([s]) => this.allowed.has(s))) })
    this.nextPoll = Date.now() + 15_000
    this.connect()
    window.setInterval(() => this.check(), 2000)
    return { ranking, benchmarks: universe.benchmarks }
  }

  private connect() {
    let ws: WebSocket
    try { ws = new WebSocket(stream) }
    catch { this.retryAt = Date.now() + 60_000; return }
    this.socket = ws
    this.retryAt = Date.now() + 12_000
    ws.onmessage = event => {
      if (this.socket !== ws) return
      try {
        const rows = JSON.parse(event.data)
        if (!Array.isArray(rows)) return
        if (this.merge(rows.filter(r => r?.e === '24hrTicker').map(r => quote(r.s, r.c, r.P, r.q, r.C)), 'streamAt')) {
          this.attempts = 0
          this.retryAt = Date.now() + 12_000
        }
      } catch { /* Invalid frames never refresh the clock. */ }
    }
    ws.onclose = () => {
      if (this.socket !== ws) return
      this.socket = undefined
      this.retryAt = Date.now() + Math.min(60_000, 1500 * 2 ** this.attempts++)
      this.update({ streamAt: 0 })
    }
  }

  private check() {
    const now = Date.now()
    if (now >= this.retryAt) {
      if (this.socket) this.socket.close()
      else this.connect()
    }
    if (this.polling || now < this.nextPoll || now < this.blockedUntil) return
    if (now - this.tape.streamAt < 12_000 && now - this.tape.restAt < 120_000) return
    this.polling = true
    this.nextPoll = now + 15_000
    this.tickers().catch(error => this.update({ error: String(error) })).finally(() => { this.polling = false })
  }
}
