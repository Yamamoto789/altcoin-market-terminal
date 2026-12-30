import { bookDecoder, DecodedLevels } from '../compute/venueBook.ts'
import type { HttpRequest, JsonHttpTransport } from './http.ts'
import {
  canonicalId, instrumentId, supported, unsupported,
  type CapabilityResult, type NormalizedDepth, type NormalizedFunding, type NormalizedInstrument,
  type NormalizedOpenInterest, type NormalizedReferencePrice, type NormalizedTicker,
  type NormalizedTopOfBook, type VenueAdapter, type VenueHealth,
} from './types.ts'

type Row = Record<string, unknown>
const capabilities: VenueAdapter['capabilities'] = {
  INSTRUMENTS: 'SUPPORTED', TICKER: 'SUPPORTED', TOP_OF_BOOK: 'SUPPORTED', FUNDING: 'SUPPORTED',
  OPEN_INTEREST: 'SUPPORTED', MARK_PRICE: 'SUPPORTED', INDEX_PRICE: 'SUPPORTED', DEPTH: 'SUPPORTED', HEALTH: 'SUPPORTED',
}
const number = (value: unknown): number | null => {
  const parsed = Number(value)
  return value !== '' && value !== null && value !== undefined && Number.isFinite(parsed) ? parsed : null
}
const symbol = (value: unknown) => typeof value === 'string' ? value.trim() : ''
const text = (value: unknown) => typeof value === 'string' ? value.toUpperCase() : ''

export class HyperliquidVenueAdapter implements VenueAdapter {
  readonly venue = 'HYPERLIQUID' as const
  readonly capabilities = capabilities
  constructor(private readonly http: JsonHttpTransport, private readonly baseUrl = 'https://api.hyperliquid.xyz') {}

  private post<T>(body: unknown, decode?: HttpRequest['decode']) {
    return this.http.request<T>({ method: 'POST', url: `${this.baseUrl}/info`, body, decode })
  }

  async getInstruments(): Promise<CapabilityResult<NormalizedInstrument[]>> {
    const [perps, spots] = await Promise.all([
      this.post<unknown[]>({ type: 'metaAndAssetCtxs' }),
      this.post<unknown[]>({ type: 'spotMetaAndAssetCtxs' }),
    ])
    const perpMeta = perps.data[0] && typeof perps.data[0] === 'object' ? perps.data[0] as Row : {}
    const universe = Array.isArray(perpMeta.universe) ? perpMeta.universe as Row[] : []
    const perpInstruments = universe.flatMap((row) => {
      const venueSymbol = symbol(row.name)
      if (!venueSymbol) return []
      return [{
        id: instrumentId('HYPERLIQUID', venueSymbol, 'PERPETUAL'),
        canonicalId: canonicalId(text(venueSymbol), 'USDC', 'USDC', 'PERPETUAL', null),
        venue: 'HYPERLIQUID' as const, venueSymbol, base: text(venueSymbol), quote: 'USDC', settle: 'USDC',
        marketType: 'PERPETUAL' as const, contractType: 'LINEAR' as const,
        contractMultiplier: 1, contractMultiplierUnit: 'BASE' as const,
        tickSize: null, quantityStep: number(row.szDecimals) === null ? null : 10 ** -number(row.szDecimals)!,
        quantityUnit: 'BASE' as const, fundingIntervalHours: null, expiryAt: null,
        status: row.isDelisted === true ? 'SUSPENDED' as const : 'TRADING' as const,
        indexSymbol: venueSymbol, observedAt: perps.receivedAt,
        metadata: { maxLeverage: number(row.maxLeverage), onlyIsolated: row.onlyIsolated ?? false },
      }]
    })
    const spotMeta = spots.data[0] && typeof spots.data[0] === 'object' ? spots.data[0] as Row : {}
    const tokens = Array.isArray(spotMeta.tokens) ? spotMeta.tokens as Row[] : []
    const tokenByIndex = new Map(tokens.map((token) => [number(token.index), token]))
    const spotUniverse = Array.isArray(spotMeta.universe) ? spotMeta.universe as Row[] : []
    const spotInstruments = spotUniverse.flatMap((row) => {
      const indexes = Array.isArray(row.tokens) ? row.tokens.map(number) : []
      const baseToken = tokenByIndex.get(indexes[0] ?? null), quoteToken = tokenByIndex.get(indexes[1] ?? null)
      const base = text(baseToken?.name), quote = text(quoteToken?.name), venueSymbol = symbol(row.name)
      if (!base || !quote || !venueSymbol) return []
      return [{
        id: instrumentId('HYPERLIQUID', venueSymbol, 'SPOT'), canonicalId: canonicalId(base, quote, quote, 'SPOT', null),
        venue: 'HYPERLIQUID' as const, venueSymbol, base, quote, settle: quote,
        marketType: 'SPOT' as const, contractType: 'SPOT' as const,
        contractMultiplier: null, contractMultiplierUnit: null, tickSize: null,
        quantityStep: number(baseToken?.szDecimals) === null ? null : 10 ** -number(baseToken?.szDecimals)!,
        quantityUnit: 'BASE' as const, fundingIntervalHours: null, expiryAt: null,
        status: 'TRADING' as const, indexSymbol: null, observedAt: spots.receivedAt,
        metadata: { tokenIndexes: indexes, isCanonical: row.isCanonical ?? null },
      }]
    })
    return supported('INSTRUMENTS', [...perpInstruments, ...spotInstruments],
      'info:metaAndAssetCtxs + info:spotMetaAndAssetCtxs', Math.max(perps.receivedAt, spots.receivedAt))
  }

  private async context(instrument: NormalizedInstrument): Promise<{ row: Row; receivedAt: number }> {
    const type = instrument.marketType === 'SPOT' ? 'spotMetaAndAssetCtxs' : 'metaAndAssetCtxs'
    const response = await this.post<unknown[]>({ type })
    const meta = response.data[0] && typeof response.data[0] === 'object' ? response.data[0] as Row : {}
    const contexts = Array.isArray(response.data[1]) ? response.data[1] as Row[] : []
    const universe = Array.isArray(meta.universe) ? meta.universe as Row[] : []
    const index = universe.findIndex((row) => symbol(row.name) === instrument.venueSymbol)
    if (index < 0 || !contexts[index]) throw new Error(`Hyperliquid context missing for ${instrument.venueSymbol}`)
    return { row: contexts[index], receivedAt: response.receivedAt }
  }

  async getTicker(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTicker>> {
    const [{ row, receivedAt }, book] = await Promise.all([this.context(instrument), this.getTopOfBook(instrument)])
    const top = book.status === 'SUPPORTED' ? book.data : null
    return supported('TICKER', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      last: null, bid: top?.bid ?? null, ask: top?.ask ?? null,
      bidSize: top?.bidSize ?? null, askSize: top?.askSize ?? null,
      volume24h: number(row.dayNtlVlm), volumeUnit: 'QUOTE', quoteVolume24h: number(row.dayNtlVlm),
      observedAt: receivedAt,
    }, `info:${instrument.marketType === 'SPOT' ? 'spotMetaAndAssetCtxs' : 'metaAndAssetCtxs'} + info:l2Book`, receivedAt)
  }

  async getTopOfBook(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTopOfBook>> {
    const depth = await this.getDepth(instrument, 1)
    if (depth.status === 'UNSUPPORTED') return depth
    return supported('TOP_OF_BOOK', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      bid: depth.data.bids[0]?.price ?? null, ask: depth.data.asks[0]?.price ?? null,
      bidSize: depth.data.bids[0]?.quantity ?? null, askSize: depth.data.asks[0]?.quantity ?? null,
      observedAt: depth.data.knownAt,
    }, 'info:l2Book', depth.observedAt)
  }

  async getFunding(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedFunding>> {
    if (instrument.marketType !== 'PERPETUAL') return unsupported('FUNDING', 'Hyperliquid spot instruments have no funding')
    const { row, receivedAt } = await this.context(instrument)
    const rate = number(row.funding)
    if (rate === null) throw new Error(`Hyperliquid funding missing for ${instrument.venueSymbol}`)
    return supported('FUNDING', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      rate, fundingAt: null, nextFundingAt: null, intervalHours: instrument.fundingIntervalHours,
      knownAt: receivedAt,
    }, 'info:metaAndAssetCtxs', receivedAt)
  }

  async getOpenInterest(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedOpenInterest>> {
    if (instrument.marketType !== 'PERPETUAL') return unsupported('OPEN_INTEREST', 'Hyperliquid spot instruments have no open interest')
    const { row, receivedAt } = await this.context(instrument)
    const raw = number(row.openInterest)
    if (raw === null) throw new Error(`Hyperliquid OI missing for ${instrument.venueSymbol}`)
    return supported('OPEN_INTEREST', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      contracts: null, base: raw, quote: null, raw, rawUnit: 'BASE', knownAt: receivedAt,
    }, 'info:metaAndAssetCtxs', receivedAt)
  }

  private async reference(instrument: NormalizedInstrument, kind: 'MARK' | 'INDEX'): Promise<CapabilityResult<NormalizedReferencePrice>> {
    if (instrument.marketType !== 'PERPETUAL') return unsupported(kind === 'MARK' ? 'MARK_PRICE' : 'INDEX_PRICE', 'Hyperliquid spot uses executable market prices')
    const { row, receivedAt } = await this.context(instrument)
    const price = number(row[kind === 'MARK' ? 'markPx' : 'oraclePx'])
    if (price === null) throw new Error(`Hyperliquid ${kind.toLowerCase()} missing for ${instrument.venueSymbol}`)
    return supported(kind === 'MARK' ? 'MARK_PRICE' : 'INDEX_PRICE', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      kind, price, knownAt: receivedAt,
    }, 'info:metaAndAssetCtxs', receivedAt)
  }

  getMarkPrice(instrument: NormalizedInstrument) { return this.reference(instrument, 'MARK') }
  getIndexPrice(instrument: NormalizedInstrument) { return this.reference(instrument, 'INDEX') }

  async getDepth(instrument: NormalizedInstrument, limit = 20): Promise<CapabilityResult<NormalizedDepth>> {
    const maxLevels = Math.min(20, limit)
    const response = await this.post<Row>({ type: 'l2Book', coin: instrument.venueSymbol }, bookDecoder('HYPERLIQUID', maxLevels))
    const levels = Array.isArray(response.data.levels) ? response.data.levels as unknown[] : []
    // This parser is the reference for rust/market-core/src/venues/book.rs.
    const normalize = (side: unknown) => side instanceof DecodedLevels ? side.toLevels('BASE')
      : Array.isArray(side) ? side.slice(0, maxLevels).flatMap((level) => {
        if (!level || typeof level !== 'object') return []
        const row = level as Row, price = number(row.px), quantity = number(row.sz)
        return price === null || quantity === null ? [] : [{ price, quantity, quantityUnit: 'BASE' as const }]
      }) : []
    return supported('DEPTH', {
      instrumentId: instrument.id, venue: this.venue, venueSymbol: instrument.venueSymbol,
      bids: normalize(levels[0]), asks: normalize(levels[1]), sequence: null,
      knownAt: number(response.data.time) ?? response.receivedAt,
    }, 'info:l2Book', response.receivedAt)
  }

  async health(): Promise<CapabilityResult<VenueHealth>> {
    const startedAt = Date.now()
    try {
      const response = await this.post<Record<string, string>>({ type: 'allMids' })
      return supported('HEALTH', { venue: this.venue, state: 'CONNECTED', observedAt: response.receivedAt,
        lastSuccessfulAt: response.receivedAt, latencyMs: response.receivedAt - startedAt, error: null },
      'info:allMids', response.receivedAt)
    } catch (error) {
      const observedAt = Date.now()
      return supported('HEALTH', { venue: this.venue, state: 'DISCONNECTED', observedAt, lastSuccessfulAt: null,
        latencyMs: observedAt - startedAt, error: error instanceof Error ? error.message : String(error) },
      'info:allMids', observedAt)
    }
  }
}
