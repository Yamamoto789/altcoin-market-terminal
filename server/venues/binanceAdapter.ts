import { bookDecoder, DecodedLevels } from '../compute/venueBook.ts'
import type { JsonHttpTransport } from './http.ts'
import {
  canonicalId, instrumentId, supported, unsupported,
  type CapabilityResult, type NormalizedDepth, type NormalizedFunding, type NormalizedInstrument,
  type NormalizedOpenInterest, type NormalizedReferencePrice, type NormalizedTicker,
  type NormalizedTopOfBook, type VenueAdapter, type VenueHealth,
} from './types.ts'

type Row = Record<string, unknown>
type ExchangeInfo = { symbols?: Row[] }

const capabilities: VenueAdapter['capabilities'] = {
  INSTRUMENTS: 'SUPPORTED', TICKER: 'SUPPORTED', TOP_OF_BOOK: 'SUPPORTED',
  FUNDING: 'SUPPORTED', OPEN_INTEREST: 'SUPPORTED', MARK_PRICE: 'SUPPORTED',
  INDEX_PRICE: 'SUPPORTED', DEPTH: 'SUPPORTED', HEALTH: 'SUPPORTED',
}

const number = (value: unknown): number | null => {
  const parsed = Number(value)
  return value !== '' && value !== null && value !== undefined && Number.isFinite(parsed) ? parsed : null
}

const text = (value: unknown) => typeof value === 'string' ? value.toUpperCase() : ''
const first = (value: unknown): Row | null => Array.isArray(value)
  ? value.find((item): item is Row => item !== null && typeof item === 'object') ?? null
  : value !== null && typeof value === 'object' ? value as Row : null

function filterValue(row: Row, type: string, key: string): number | null {
  const filters = Array.isArray(row.filters) ? row.filters as Row[] : []
  return number(filters.find((filter) => filter.filterType === type)?.[key])
}

export interface BinanceVenueAdapterConfig {
  usdMUrl?: string
  coinMUrl?: string
  spotUrl?: string
}

export class BinanceVenueAdapter implements VenueAdapter {
  readonly venue = 'BINANCE' as const
  readonly capabilities = capabilities
  private readonly usdMUrl: string
  private readonly coinMUrl: string
  private readonly spotUrl: string

  constructor(private readonly http: JsonHttpTransport, config: BinanceVenueAdapterConfig = {}) {
    this.usdMUrl = config.usdMUrl ?? 'https://fapi.binance.com'
    this.coinMUrl = config.coinMUrl ?? 'https://dapi.binance.com'
    this.spotUrl = config.spotUrl ?? 'https://api.binance.com'
  }

  async getInstruments(): Promise<CapabilityResult<NormalizedInstrument[]>> {
    const [usdM, coinM, spot] = await Promise.all([
      this.http.request<ExchangeInfo>({ url: `${this.usdMUrl}/fapi/v1/exchangeInfo` }),
      this.http.request<ExchangeInfo>({ url: `${this.coinMUrl}/dapi/v1/exchangeInfo` }),
      this.http.request<ExchangeInfo>({ url: `${this.spotUrl}/api/v3/exchangeInfo` }),
    ])
    const derivatives = (response: typeof usdM, family: 'USDM' | 'COINM') => (response.data.symbols ?? []).flatMap((row) => {
      const venueSymbol = text(row.symbol), base = text(row.baseAsset), quote = text(row.quoteAsset)
      const settle = text(row.marginAsset) || (family === 'USDM' ? quote : base)
      if (!venueSymbol || !base || !quote) return []
      const sourceContract = text(row.contractType)
      const marketType = sourceContract === 'PERPETUAL' ? 'PERPETUAL' as const : 'FUTURE' as const
      const expiryAt = marketType === 'FUTURE' ? number(row.deliveryDate) : null
      const multiplier = family === 'COINM' ? number(row.contractSize) : 1
      const contractMultiplierUnit = family === 'COINM' ? 'QUOTE' as const : 'BASE' as const
      return [{
        id: instrumentId('BINANCE', venueSymbol, marketType),
        canonicalId: canonicalId(base, quote, settle, marketType, expiryAt),
        venue: 'BINANCE' as const, venueSymbol, base, quote, settle, marketType,
        contractType: family === 'USDM' ? 'LINEAR' as const : 'INVERSE' as const,
        contractMultiplier: multiplier, contractMultiplierUnit,
        tickSize: filterValue(row, 'PRICE_FILTER', 'tickSize'),
        quantityStep: filterValue(row, 'LOT_SIZE', 'stepSize'),
        quantityUnit: family === 'USDM' ? 'BASE' as const : 'CONTRACTS' as const,
        fundingIntervalHours: null, expiryAt,
        status: text(row.status) === 'TRADING' ? 'TRADING' as const : text(row.status) === 'EXPIRED' ? 'EXPIRED' as const : 'SUSPENDED' as const,
        indexSymbol: text(row.pair) || `${base}${quote}`,
        observedAt: response.receivedAt,
        metadata: { apiFamily: family, sourceContractType: sourceContract },
      }]
    })
    const spots = (spot.data.symbols ?? []).flatMap((row) => {
      const venueSymbol = text(row.symbol), base = text(row.baseAsset), quote = text(row.quoteAsset)
      if (!venueSymbol || !base || !quote) return []
      return [{
        id: instrumentId('BINANCE', venueSymbol, 'SPOT'), canonicalId: canonicalId(base, quote, quote, 'SPOT', null),
        venue: 'BINANCE' as const, venueSymbol, base, quote, settle: quote,
        marketType: 'SPOT' as const, contractType: 'SPOT' as const,
        contractMultiplier: null, contractMultiplierUnit: null,
        tickSize: filterValue(row, 'PRICE_FILTER', 'tickSize'), quantityStep: filterValue(row, 'LOT_SIZE', 'stepSize'),
        quantityUnit: 'BASE' as const, fundingIntervalHours: null, expiryAt: null,
        status: text(row.status) === 'TRADING' ? 'TRADING' as const : 'SUSPENDED' as const,
        indexSymbol: null, observedAt: spot.receivedAt, metadata: { apiFamily: 'SPOT' },
      }]
    })
    return supported('INSTRUMENTS', [...derivatives(usdM, 'USDM'), ...derivatives(coinM, 'COINM'), ...spots],
      '/fapi/v1/exchangeInfo + /dapi/v1/exchangeInfo + /api/v3/exchangeInfo', Math.max(usdM.receivedAt, coinM.receivedAt, spot.receivedAt))
  }

  private family(instrument: NormalizedInstrument): { base: string; prefix: string } {
    if (instrument.marketType === 'SPOT') return { base: this.spotUrl, prefix: '/api/v3' }
    return instrument.contractType === 'INVERSE'
      ? { base: this.coinMUrl, prefix: '/dapi/v1' }
      : { base: this.usdMUrl, prefix: '/fapi/v1' }
  }

  async getTicker(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTicker>> {
    const family = this.family(instrument)
    const response = await this.http.request<unknown>({ url: `${family.base}${family.prefix}/ticker/24hr`, query: { symbol: instrument.venueSymbol } })
    const row = first(response.data)
    if (!row) throw new Error(`Binance ticker missing for ${instrument.venueSymbol}`)
    return supported('TICKER', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      last: number(row.lastPrice), bid: number(row.bidPrice), ask: number(row.askPrice),
      bidSize: number(row.bidQty), askSize: number(row.askQty), volume24h: number(row.volume),
      volumeUnit: instrument.quantityUnit, quoteVolume24h: number(row.quoteVolume), observedAt: response.receivedAt,
    }, `${family.prefix}/ticker/24hr`, response.receivedAt)
  }

  async getTopOfBook(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTopOfBook>> {
    const family = this.family(instrument)
    const response = await this.http.request<unknown>({ url: `${family.base}${family.prefix}/ticker/bookTicker`, query: { symbol: instrument.venueSymbol } })
    const row = first(response.data)
    if (!row) throw new Error(`Binance top of book missing for ${instrument.venueSymbol}`)
    return supported('TOP_OF_BOOK', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      bid: number(row.bidPrice), ask: number(row.askPrice), bidSize: number(row.bidQty), askSize: number(row.askQty),
      observedAt: response.receivedAt,
    }, `${family.prefix}/ticker/bookTicker`, response.receivedAt)
  }

  async getFunding(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedFunding>> {
    if (instrument.marketType !== 'PERPETUAL') return unsupported('FUNDING', `${instrument.marketType} instruments do not fund periodically`)
    const family = this.family(instrument)
    const response = await this.http.request<unknown>({ url: `${family.base}${family.prefix}/premiumIndex`, query: { symbol: instrument.venueSymbol } })
    const row = first(response.data), rate = number(row?.lastFundingRate)
    if (!row || rate === null) throw new Error(`Binance funding missing for ${instrument.venueSymbol}`)
    return supported('FUNDING', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      rate, fundingAt: null, nextFundingAt: number(row.nextFundingTime),
      intervalHours: instrument.fundingIntervalHours, knownAt: response.receivedAt,
    }, `${family.prefix}/premiumIndex`, response.receivedAt)
  }

  async getOpenInterest(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedOpenInterest>> {
    if (instrument.marketType === 'SPOT') return unsupported('OPEN_INTEREST', 'Spot instruments have no open interest')
    const family = this.family(instrument)
    const response = await this.http.request<Row>({ url: `${family.base}${family.prefix}/openInterest`, query: { symbol: instrument.venueSymbol } })
    const raw = number(response.data.openInterest)
    if (raw === null) throw new Error(`Binance OI missing for ${instrument.venueSymbol}`)
    const inverse = instrument.contractType === 'INVERSE'
    return supported('OPEN_INTEREST', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      contracts: inverse ? raw : null, base: inverse ? null : raw,
      quote: inverse && instrument.contractMultiplier !== null ? raw * instrument.contractMultiplier : null,
      raw, rawUnit: inverse ? 'CONTRACTS' : 'BASE', knownAt: number(response.data.time) ?? response.receivedAt,
    }, `${family.prefix}/openInterest`, response.receivedAt)
  }

  private async reference(instrument: NormalizedInstrument, kind: 'MARK' | 'INDEX'): Promise<CapabilityResult<NormalizedReferencePrice>> {
    if (instrument.marketType === 'SPOT') return unsupported(kind === 'MARK' ? 'MARK_PRICE' : 'INDEX_PRICE', 'Spot instruments use executable market prices')
    const family = this.family(instrument)
    const response = await this.http.request<unknown>({ url: `${family.base}${family.prefix}/premiumIndex`, query: { symbol: instrument.venueSymbol } })
    const row = first(response.data), price = number(row?.[kind === 'MARK' ? 'markPrice' : 'indexPrice'])
    if (price === null) throw new Error(`Binance ${kind.toLowerCase()} missing for ${instrument.venueSymbol}`)
    const capability = kind === 'MARK' ? 'MARK_PRICE' : 'INDEX_PRICE'
    return supported(capability, {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      kind, price, knownAt: number(row?.time) ?? response.receivedAt,
    }, `${family.prefix}/premiumIndex`, response.receivedAt)
  }

  getMarkPrice(instrument: NormalizedInstrument) { return this.reference(instrument, 'MARK') }
  getIndexPrice(instrument: NormalizedInstrument) { return this.reference(instrument, 'INDEX') }

  async getDepth(instrument: NormalizedInstrument, limit = 100): Promise<CapabilityResult<NormalizedDepth>> {
    const family = this.family(instrument)
    const response = await this.http.request<Row>({
      url: `${family.base}${family.prefix}/depth`, query: { symbol: instrument.venueSymbol, limit },
      decode: bookDecoder('BINANCE'),
    })
    // This parser is the reference for rust/market-core/src/venues/book.rs.
    const levels = (value: unknown) => value instanceof DecodedLevels ? value.toLevels(instrument.quantityUnit)
      : Array.isArray(value) ? value.flatMap((level) => {
        if (!Array.isArray(level)) return []
        const price = number(level[0]), quantity = number(level[1])
        return price === null || quantity === null ? [] : [{ price, quantity, quantityUnit: instrument.quantityUnit }]
      }) : []
    return supported('DEPTH', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      bids: levels(response.data.bids), asks: levels(response.data.asks),
      sequence: response.data.lastUpdateId === undefined ? null : String(response.data.lastUpdateId),
      knownAt: number(response.data.E) ?? response.receivedAt,
    }, `${family.prefix}/depth`, response.receivedAt)
  }

  async health(): Promise<CapabilityResult<VenueHealth>> {
    const startedAt = Date.now()
    try {
      const response = await this.http.request<unknown>({ url: `${this.usdMUrl}/fapi/v1/ping` })
      return supported('HEALTH', {
        venue: this.venue, state: 'CONNECTED', observedAt: response.receivedAt,
        lastSuccessfulAt: response.receivedAt, latencyMs: response.receivedAt - startedAt, error: null,
      }, '/fapi/v1/ping', response.receivedAt)
    } catch (error) {
      const observedAt = Date.now()
      return supported('HEALTH', {
        venue: this.venue, state: 'DISCONNECTED', observedAt, lastSuccessfulAt: null,
        latencyMs: observedAt - startedAt, error: error instanceof Error ? error.message : String(error),
      }, '/fapi/v1/ping', observedAt)
    }
  }
}
