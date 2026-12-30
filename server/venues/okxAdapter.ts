import { bookDecoder, DecodedLevels } from '../compute/venueBook.ts'
import type { HttpRequest, JsonHttpTransport } from './http.ts'
import {
  canonicalId, instrumentId, supported, unsupported,
  type CapabilityResult, type NormalizedDepth, type NormalizedFunding, type NormalizedInstrument,
  type NormalizedOpenInterest, type NormalizedReferencePrice, type NormalizedTicker,
  type NormalizedTopOfBook, type VenueAdapter, type VenueHealth,
} from './types.ts'

type Row = Record<string, unknown>
type OkxResponse = { code?: string; msg?: string; data?: Row[] }
const capabilities: VenueAdapter['capabilities'] = {
  INSTRUMENTS: 'SUPPORTED', TICKER: 'SUPPORTED', TOP_OF_BOOK: 'SUPPORTED', FUNDING: 'SUPPORTED',
  OPEN_INTEREST: 'SUPPORTED', MARK_PRICE: 'SUPPORTED', INDEX_PRICE: 'SUPPORTED', DEPTH: 'SUPPORTED', HEALTH: 'SUPPORTED',
}
const number = (value: unknown): number | null => {
  const parsed = Number(value)
  return value !== '' && value !== null && value !== undefined && Number.isFinite(parsed) ? parsed : null
}
const text = (value: unknown) => typeof value === 'string' ? value.toUpperCase() : ''

export class OkxVenueAdapter implements VenueAdapter {
  readonly venue = 'OKX' as const
  readonly capabilities = capabilities
  constructor(private readonly http: JsonHttpTransport, private readonly baseUrl = 'https://www.okx.com') {}

  private async get(path: string, query?: Record<string, string | number>, decode?: HttpRequest['decode']) {
    const response = await this.http.request<OkxResponse>({ url: `${this.baseUrl}${path}`, query, decode })
    if (response.data.code !== undefined && response.data.code !== '0') throw new Error(`OKX ${path}: ${response.data.code} ${response.data.msg ?? ''}`)
    return { rows: response.data.data ?? [], receivedAt: response.receivedAt }
  }

  async getInstruments(): Promise<CapabilityResult<NormalizedInstrument[]>> {
    const responses = await Promise.all(['SPOT', 'SWAP', 'FUTURES'].map((instType) => this.get('/api/v5/public/instruments', { instType })))
    const instruments = responses.flatMap((response) => response.rows.flatMap((row) => {
      const venueSymbol = text(row.instId), sourceType = text(row.instType)
      const marketType = sourceType === 'SPOT' ? 'SPOT' as const : sourceType === 'SWAP' ? 'PERPETUAL' as const : 'FUTURE' as const
      const [underlyingBase, underlyingQuote] = (text(row.uly) || venueSymbol).split('-')
      const base = text(row.baseCcy) || underlyingBase
      const quote = text(row.quoteCcy) || underlyingQuote
      const settle = text(row.settleCcy) || quote
      if (!venueSymbol || !base || !quote) return []
      const contractType = marketType === 'SPOT' ? 'SPOT' as const : text(row.ctType) === 'INVERSE' ? 'INVERSE' as const : 'LINEAR' as const
      const multiplier = marketType === 'SPOT' ? null : number(row.ctVal)
      const multiplierCurrency = text(row.ctValCcy)
      const expiryAt = marketType === 'FUTURE' ? number(row.expTime) : null
      return [{
        id: instrumentId('OKX', venueSymbol, marketType), canonicalId: canonicalId(base, quote, settle, marketType, expiryAt),
        venue: 'OKX' as const, venueSymbol, base, quote, settle, marketType, contractType,
        contractMultiplier: multiplier,
        contractMultiplierUnit: multiplier === null ? null : multiplierCurrency === base ? 'BASE' as const : multiplierCurrency === quote ? 'QUOTE' as const : null,
        tickSize: number(row.tickSz), quantityStep: number(row.lotSz),
        quantityUnit: marketType === 'SPOT' ? 'BASE' as const : 'CONTRACTS' as const,
        fundingIntervalHours: null, expiryAt,
        status: text(row.state) === 'LIVE' ? 'TRADING' as const : text(row.state) === 'EXPIRED' ? 'EXPIRED' as const : 'SUSPENDED' as const,
        indexSymbol: text(row.uly) || null, observedAt: response.receivedAt,
        metadata: { instType: sourceType, ctValCcy: multiplierCurrency || null, alias: row.alias ?? null },
      }]
    }))
    return supported('INSTRUMENTS', instruments, '/api/v5/public/instruments', Math.max(...responses.map((row) => row.receivedAt)))
  }

  private instType(instrument: NormalizedInstrument) {
    return instrument.marketType === 'SPOT' ? 'SPOT' : instrument.marketType === 'PERPETUAL' ? 'SWAP' : 'FUTURES'
  }

  async getTicker(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTicker>> {
    const response = await this.get('/api/v5/market/ticker', { instId: instrument.venueSymbol })
    const row = response.rows[0]
    if (!row) throw new Error(`OKX ticker missing for ${instrument.venueSymbol}`)
    const spot = instrument.marketType === 'SPOT'
    return supported('TICKER', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      last: number(row.last), bid: number(row.bidPx), ask: number(row.askPx),
      bidSize: number(row.bidSz), askSize: number(row.askSz), volume24h: number(row.vol24h),
      volumeUnit: spot ? 'BASE' : 'CONTRACTS', quoteVolume24h: spot ? number(row.volCcy24h) : null,
      observedAt: number(row.ts) ?? response.receivedAt,
    }, '/api/v5/market/ticker', response.receivedAt)
  }

  async getTopOfBook(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTopOfBook>> {
    const ticker = await this.getTicker(instrument)
    if (ticker.status === 'UNSUPPORTED') return ticker
    return supported('TOP_OF_BOOK', {
      instrumentId: ticker.data.instrumentId, venue: ticker.data.venue, venueSymbol: ticker.data.venueSymbol,
      bid: ticker.data.bid, ask: ticker.data.ask, bidSize: ticker.data.bidSize, askSize: ticker.data.askSize,
      observedAt: ticker.data.observedAt,
    }, '/api/v5/market/ticker', ticker.observedAt)
  }

  async getFunding(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedFunding>> {
    if (instrument.marketType !== 'PERPETUAL') return unsupported('FUNDING', `${instrument.marketType} instruments do not fund periodically`)
    const response = await this.get('/api/v5/public/funding-rate', { instId: instrument.venueSymbol })
    const row = response.rows[0], rate = number(row?.fundingRate)
    if (!row || rate === null) throw new Error(`OKX funding missing for ${instrument.venueSymbol}`)
    // fundingRate applies at fundingTime. nextFundingTime is the subsequent settlement.
    const nextFundingAt = number(row.fundingTime), following = number(row.nextFundingTime)
    return supported('FUNDING', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      rate, fundingAt: null, nextFundingAt,
      intervalHours: following !== null && nextFundingAt !== null && following > nextFundingAt ? (following - nextFundingAt) / 3_600_000 : null,
      knownAt: response.receivedAt,
    }, '/api/v5/public/funding-rate', response.receivedAt)
  }

  async getOpenInterest(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedOpenInterest>> {
    if (instrument.marketType === 'SPOT') return unsupported('OPEN_INTEREST', 'Spot instruments have no open interest')
    const response = await this.get('/api/v5/public/open-interest', { instType: this.instType(instrument), instId: instrument.venueSymbol })
    const row = response.rows[0], raw = number(row?.oi)
    if (!row || raw === null) throw new Error(`OKX OI missing for ${instrument.venueSymbol}`)
    return supported('OPEN_INTEREST', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      contracts: raw, base: number(row.oiCcy), quote: number(row.oiUsd), raw, rawUnit: 'CONTRACTS',
      knownAt: number(row.ts) ?? response.receivedAt,
    }, '/api/v5/public/open-interest', response.receivedAt)
  }

  async getMarkPrice(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedReferencePrice>> {
    if (instrument.marketType === 'SPOT') return unsupported('MARK_PRICE', 'Spot instruments use executable market prices')
    const response = await this.get('/api/v5/public/mark-price', { instType: this.instType(instrument), instId: instrument.venueSymbol })
    const row = response.rows[0], price = number(row?.markPx)
    if (!row || price === null) throw new Error(`OKX mark missing for ${instrument.venueSymbol}`)
    return supported('MARK_PRICE', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      kind: 'MARK', price, knownAt: number(row.ts) ?? response.receivedAt,
    }, '/api/v5/public/mark-price', response.receivedAt)
  }

  async getIndexPrice(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedReferencePrice>> {
    if (instrument.marketType === 'SPOT' || !instrument.indexSymbol) return unsupported('INDEX_PRICE', 'No derivative index symbol is available')
    const response = await this.get('/api/v5/market/index-tickers', { instId: instrument.indexSymbol })
    const row = response.rows[0], price = number(row?.idxPx)
    if (!row || price === null) throw new Error(`OKX index missing for ${instrument.venueSymbol}`)
    return supported('INDEX_PRICE', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      kind: 'INDEX', price, knownAt: number(row.ts) ?? response.receivedAt,
    }, '/api/v5/market/index-tickers', response.receivedAt)
  }

  async getDepth(instrument: NormalizedInstrument, limit = 100): Promise<CapabilityResult<NormalizedDepth>> {
    const response = await this.get('/api/v5/market/books', { instId: instrument.venueSymbol, sz: Math.min(400, limit) }, bookDecoder('OKX'))
    const row = response.rows[0]
    if (!row) throw new Error(`OKX depth missing for ${instrument.venueSymbol}`)
    // This parser is the reference for rust/market-core/src/venues/book.rs.
    const levels = (value: unknown) => value instanceof DecodedLevels ? value.toLevels(instrument.quantityUnit)
      : Array.isArray(value) ? value.flatMap((level) => {
        if (!Array.isArray(level)) return []
        const price = number(level[0]), quantity = number(level[1])
        return price === null || quantity === null ? [] : [{ price, quantity, quantityUnit: instrument.quantityUnit }]
      }) : []
    return supported('DEPTH', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      bids: levels(row.bids), asks: levels(row.asks), sequence: row.seqId === undefined ? null : String(row.seqId),
      knownAt: number(row.ts) ?? response.receivedAt,
    }, '/api/v5/market/books', response.receivedAt)
  }

  async health(): Promise<CapabilityResult<VenueHealth>> {
    const startedAt = Date.now()
    try {
      const response = await this.get('/api/v5/public/time')
      return supported('HEALTH', { venue: this.venue, state: 'CONNECTED', observedAt: response.receivedAt,
        lastSuccessfulAt: response.receivedAt, latencyMs: response.receivedAt - startedAt, error: null },
      '/api/v5/public/time', response.receivedAt)
    } catch (error) {
      const observedAt = Date.now()
      return supported('HEALTH', { venue: this.venue, state: 'DISCONNECTED', observedAt, lastSuccessfulAt: null,
        latencyMs: observedAt - startedAt, error: error instanceof Error ? error.message : String(error) },
      '/api/v5/public/time', observedAt)
    }
  }
}
