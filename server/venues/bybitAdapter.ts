import { bookDecoder, DecodedLevels } from '../compute/venueBook.ts'
import type { JsonHttpTransport } from './http.ts'
import {
  canonicalId, instrumentId, supported, unsupported,
  type CapabilityResult, type NormalizedDepth, type NormalizedFunding, type NormalizedInstrument,
  type NormalizedOpenInterest, type NormalizedReferencePrice, type NormalizedTicker,
  type NormalizedTopOfBook, type VenueAdapter, type VenueHealth,
} from './types.ts'

type Row = Record<string, unknown>
type BybitResponse = { retCode?: number; retMsg?: string; time?: number; result?: Row & { list?: Row[]; nextPageCursor?: string } }
const capabilities: VenueAdapter['capabilities'] = {
  INSTRUMENTS: 'SUPPORTED', TICKER: 'SUPPORTED', TOP_OF_BOOK: 'SUPPORTED', FUNDING: 'SUPPORTED',
  OPEN_INTEREST: 'SUPPORTED', MARK_PRICE: 'SUPPORTED', INDEX_PRICE: 'SUPPORTED', DEPTH: 'SUPPORTED', HEALTH: 'SUPPORTED',
}
const number = (value: unknown): number | null => {
  const parsed = Number(value)
  return value !== '' && value !== null && value !== undefined && Number.isFinite(parsed) ? parsed : null
}
const text = (value: unknown) => typeof value === 'string' ? value.toUpperCase() : ''

export class BybitVenueAdapter implements VenueAdapter {
  readonly venue = 'BYBIT' as const
  readonly capabilities = capabilities
  constructor(private readonly http: JsonHttpTransport, private readonly baseUrl = 'https://api.bybit.com') {}

  private async get(path: string, query?: Record<string, string | number | undefined>) {
    const response = await this.http.request<BybitResponse>({ url: `${this.baseUrl}${path}`, query })
    if (response.data.retCode !== undefined && response.data.retCode !== 0) throw new Error(`Bybit ${path}: ${response.data.retCode} ${response.data.retMsg ?? ''}`)
    return { rows: response.data.result?.list ?? [], cursor: response.data.result?.nextPageCursor ?? '', receivedAt: response.receivedAt }
  }

  private async instrumentRows(category: 'spot' | 'linear' | 'inverse') {
    const rows: Row[] = []
    let cursor = ''
    do {
      const response = await this.get('/v5/market/instruments-info', { category, limit: category === 'spot' ? undefined : 1000, cursor: cursor || undefined })
      rows.push(...response.rows)
      cursor = category === 'spot' ? '' : response.cursor
      if (!cursor) return { rows, receivedAt: response.receivedAt }
    } while (cursor)
    return { rows, receivedAt: Date.now() }
  }

  async getInstruments(): Promise<CapabilityResult<NormalizedInstrument[]>> {
    const responses = await Promise.all([this.instrumentRows('spot'), this.instrumentRows('linear'), this.instrumentRows('inverse')])
    const categories = ['spot', 'linear', 'inverse'] as const
    const instruments = responses.flatMap((response, index) => response.rows.flatMap((row) => {
      const category = categories[index], venueSymbol = text(row.symbol), base = text(row.baseCoin), quote = text(row.quoteCoin)
      const settle = text(row.settleCoin) || quote
      if (!venueSymbol || !base || !quote) return []
      const sourceContract = text(row.contractType)
      const marketType = category === 'spot' ? 'SPOT' as const : sourceContract.includes('PERPETUAL') ? 'PERPETUAL' as const : 'FUTURE' as const
      const expiryAt = marketType === 'FUTURE' ? number(row.deliveryTime) : null
      const priceFilter = row.priceFilter && typeof row.priceFilter === 'object' ? row.priceFilter as Row : {}
      const lotFilter = row.lotSizeFilter && typeof row.lotSizeFilter === 'object' ? row.lotSizeFilter as Row : {}
      return [{
        id: instrumentId('BYBIT', venueSymbol, marketType), canonicalId: canonicalId(base, quote, settle, marketType, expiryAt),
        venue: 'BYBIT' as const, venueSymbol, base, quote, settle, marketType,
        contractType: category === 'spot' ? 'SPOT' as const : category === 'linear' ? 'LINEAR' as const : 'INVERSE' as const,
        contractMultiplier: category === 'linear' ? 1 : null,
        contractMultiplierUnit: category === 'linear' ? 'BASE' as const : null,
        tickSize: number(priceFilter.tickSize), quantityStep: number(lotFilter.qtyStep),
        quantityUnit: category === 'spot' || category === 'linear' ? 'BASE' as const : 'CONTRACTS' as const,
        fundingIntervalHours: marketType === 'PERPETUAL' && number(row.fundingInterval) !== null ? number(row.fundingInterval)! / 60 : null,
        expiryAt, status: text(row.status) === 'TRADING' ? 'TRADING' as const : text(row.status) === 'DELIVERING' ? 'EXPIRED' as const : 'SUSPENDED' as const,
        indexSymbol: marketType === 'SPOT' ? null : `${base}${quote}`, observedAt: response.receivedAt,
        metadata: { category, sourceContractType: sourceContract },
      }]
    }))
    return supported('INSTRUMENTS', instruments, '/v5/market/instruments-info', Math.max(...responses.map((row) => row.receivedAt)))
  }

  private category(instrument: NormalizedInstrument) {
    return instrument.marketType === 'SPOT' ? 'spot' : instrument.contractType === 'INVERSE' ? 'inverse' : 'linear'
  }

  private async tickerRow(instrument: NormalizedInstrument) {
    const response = await this.get('/v5/market/tickers', { category: this.category(instrument), symbol: instrument.venueSymbol })
    const row = response.rows[0]
    if (!row) throw new Error(`Bybit ticker missing for ${instrument.venueSymbol}`)
    return { row, receivedAt: response.receivedAt }
  }

  async getTicker(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTicker>> {
    const { row, receivedAt } = await this.tickerRow(instrument)
    return supported('TICKER', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      last: number(row.lastPrice), bid: number(row.bid1Price), ask: number(row.ask1Price),
      bidSize: number(row.bid1Size), askSize: number(row.ask1Size), volume24h: number(row.volume24h),
      volumeUnit: instrument.quantityUnit, quoteVolume24h: number(row.turnover24h), observedAt: receivedAt,
    }, '/v5/market/tickers', receivedAt)
  }

  async getTopOfBook(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTopOfBook>> {
    const ticker = await this.getTicker(instrument)
    if (ticker.status === 'UNSUPPORTED') return ticker
    return supported('TOP_OF_BOOK', {
      instrumentId: ticker.data.instrumentId, venue: ticker.data.venue, venueSymbol: ticker.data.venueSymbol,
      bid: ticker.data.bid, ask: ticker.data.ask, bidSize: ticker.data.bidSize, askSize: ticker.data.askSize,
      observedAt: ticker.data.observedAt,
    }, '/v5/market/tickers', ticker.observedAt)
  }

  async getFunding(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedFunding>> {
    if (instrument.marketType !== 'PERPETUAL') return unsupported('FUNDING', `${instrument.marketType} instruments do not fund periodically`)
    const { row, receivedAt } = await this.tickerRow(instrument)
    const rate = number(row.fundingRate)
    if (rate === null) throw new Error(`Bybit funding missing for ${instrument.venueSymbol}`)
    return supported('FUNDING', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      rate, fundingAt: null, nextFundingAt: number(row.nextFundingTime),
      intervalHours: instrument.fundingIntervalHours, knownAt: receivedAt,
    }, '/v5/market/tickers', receivedAt)
  }

  async getOpenInterest(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedOpenInterest>> {
    if (instrument.marketType === 'SPOT') return unsupported('OPEN_INTEREST', 'Spot instruments have no open interest')
    const { row, receivedAt } = await this.tickerRow(instrument)
    const raw = number(row.openInterest)
    if (raw === null) throw new Error(`Bybit OI missing for ${instrument.venueSymbol}`)
    const linear = instrument.contractType === 'LINEAR'
    return supported('OPEN_INTEREST', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      contracts: linear ? null : raw, base: linear ? raw : null,
      quote: linear ? number(row.openInterestValue) : null,
      raw, rawUnit: linear ? 'BASE' : 'CONTRACTS', knownAt: receivedAt,
    }, '/v5/market/tickers', receivedAt)
  }

  private async reference(instrument: NormalizedInstrument, kind: 'MARK' | 'INDEX'): Promise<CapabilityResult<NormalizedReferencePrice>> {
    if (instrument.marketType === 'SPOT') return unsupported(kind === 'MARK' ? 'MARK_PRICE' : 'INDEX_PRICE', 'Spot instruments use executable market prices')
    const { row, receivedAt } = await this.tickerRow(instrument)
    const price = number(row[kind === 'MARK' ? 'markPrice' : 'indexPrice'])
    if (price === null) throw new Error(`Bybit ${kind.toLowerCase()} missing for ${instrument.venueSymbol}`)
    return supported(kind === 'MARK' ? 'MARK_PRICE' : 'INDEX_PRICE', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      kind, price, knownAt: receivedAt,
    }, '/v5/market/tickers', receivedAt)
  }

  getMarkPrice(instrument: NormalizedInstrument) { return this.reference(instrument, 'MARK') }
  getIndexPrice(instrument: NormalizedInstrument) { return this.reference(instrument, 'INDEX') }

  async getDepth(instrument: NormalizedInstrument, limit = 100): Promise<CapabilityResult<NormalizedDepth>> {
    const response = await this.http.request<BybitResponse>({ url: `${this.baseUrl}/v5/market/orderbook`, query: {
      category: this.category(instrument), symbol: instrument.venueSymbol, limit: Math.min(500, limit),
    }, decode: bookDecoder('BYBIT') })
    if (response.data.retCode !== undefined && response.data.retCode !== 0) throw new Error(`Bybit orderbook: ${response.data.retCode} ${response.data.retMsg ?? ''}`)
    const row = response.data.result
    if (!row) throw new Error(`Bybit depth missing for ${instrument.venueSymbol}`)
    // This parser is the reference for rust/market-core/src/venues/book.rs.
    const levels = (value: unknown) => value instanceof DecodedLevels ? value.toLevels(instrument.quantityUnit)
      : Array.isArray(value) ? value.flatMap((level) => {
        if (!Array.isArray(level)) return []
        const price = number(level[0]), quantity = number(level[1])
        return price === null || quantity === null ? [] : [{ price, quantity, quantityUnit: instrument.quantityUnit }]
      }) : []
    return supported('DEPTH', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      bids: levels(row.b), asks: levels(row.a), sequence: row.u === undefined ? null : String(row.u),
      knownAt: number(row.ts) ?? response.receivedAt,
    }, '/v5/market/orderbook', response.receivedAt)
  }

  async health(): Promise<CapabilityResult<VenueHealth>> {
    const startedAt = Date.now()
    try {
      const response = await this.get('/v5/market/time')
      return supported('HEALTH', { venue: this.venue, state: 'CONNECTED', observedAt: response.receivedAt,
        lastSuccessfulAt: response.receivedAt, latencyMs: response.receivedAt - startedAt, error: null },
      '/v5/market/time', response.receivedAt)
    } catch (error) {
      const observedAt = Date.now()
      return supported('HEALTH', { venue: this.venue, state: 'DISCONNECTED', observedAt, lastSuccessfulAt: null,
        latencyMs: observedAt - startedAt, error: error instanceof Error ? error.message : String(error) },
      '/v5/market/time', observedAt)
    }
  }
}
