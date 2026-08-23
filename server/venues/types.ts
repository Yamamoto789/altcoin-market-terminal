import type { VenueHealthState, VenueId } from '../storage/types.ts'

export type VenueCapability =
  | 'INSTRUMENTS'
  | 'TICKER'
  | 'TOP_OF_BOOK'
  | 'FUNDING'
  | 'OPEN_INTEREST'
  | 'MARK_PRICE'
  | 'INDEX_PRICE'
  | 'DEPTH'
  | 'HEALTH'

export type CapabilitySupport = 'SUPPORTED' | 'UNSUPPORTED'
export type MarketType = 'SPOT' | 'PERPETUAL' | 'FUTURE'
export type ContractType = 'SPOT' | 'LINEAR' | 'INVERSE'
export type QuantityUnit = 'BASE' | 'QUOTE' | 'CONTRACTS'

export interface NormalizedInstrument {
  id: string
  canonicalId: string
  venue: VenueId
  venueSymbol: string
  base: string
  quote: string
  settle: string
  marketType: MarketType
  contractType: ContractType
  contractMultiplier: number | null
  contractMultiplierUnit: 'BASE' | 'QUOTE' | null
  tickSize: number | null
  quantityStep: number | null
  quantityUnit: QuantityUnit
  fundingIntervalHours: number | null
  expiryAt: number | null
  status: 'TRADING' | 'SUSPENDED' | 'EXPIRED' | 'UNKNOWN'
  indexSymbol: string | null
  observedAt: number
  metadata: Record<string, unknown>
}

export interface NormalizedTicker {
  instrumentId: string
  venue: VenueId
  venueSymbol: string
  last: number | null
  bid: number | null
  ask: number | null
  bidSize: number | null
  askSize: number | null
  volume24h: number | null
  volumeUnit: QuantityUnit | null
  quoteVolume24h: number | null
  observedAt: number
}

export type NormalizedTopOfBook = Pick<NormalizedTicker,
  'instrumentId' | 'venue' | 'venueSymbol' | 'bid' | 'ask' | 'bidSize' | 'askSize' | 'observedAt'>

export interface NormalizedFunding {
  instrumentId: string
  venue: VenueId
  venueSymbol: string
  rate: number
  fundingAt: number | null
  nextFundingAt: number | null
  intervalHours: number | null
  knownAt: number
}

export interface NormalizedOpenInterest {
  instrumentId: string
  venue: VenueId
  venueSymbol: string
  contracts: number | null
  base: number | null
  quote: number | null
  raw: number
  rawUnit: QuantityUnit
  knownAt: number
}

export interface NormalizedReferencePrice {
  instrumentId: string
  venue: VenueId
  venueSymbol: string
  kind: 'MARK' | 'INDEX'
  price: number
  knownAt: number
}

export interface NormalizedDepthLevel {
  price: number
  quantity: number
  quantityUnit: QuantityUnit
}

export interface NormalizedDepth {
  instrumentId: string
  venue: VenueId
  venueSymbol: string
  bids: NormalizedDepthLevel[]
  asks: NormalizedDepthLevel[]
  sequence: string | null
  knownAt: number
}

export interface VenueHealth {
  venue: VenueId
  state: VenueHealthState
  observedAt: number
  lastSuccessfulAt: number | null
  latencyMs: number | null
  error: string | null
}

export type CapabilityResult<T> =
  | { status: 'SUPPORTED'; capability: VenueCapability; data: T; source: string; observedAt: number }
  | { status: 'UNSUPPORTED'; capability: VenueCapability; reason: string }

export interface VenueAdapter {
  readonly venue: VenueId
  readonly capabilities: Readonly<Record<VenueCapability, CapabilitySupport>>
  getInstruments(): Promise<CapabilityResult<NormalizedInstrument[]>>
  getTicker(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTicker>>
  getTopOfBook(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedTopOfBook>>
  getFunding(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedFunding>>
  getOpenInterest(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedOpenInterest>>
  getMarkPrice(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedReferencePrice>>
  getIndexPrice(instrument: NormalizedInstrument): Promise<CapabilityResult<NormalizedReferencePrice>>
  getDepth(instrument: NormalizedInstrument, limit?: number): Promise<CapabilityResult<NormalizedDepth>>
  health(): Promise<CapabilityResult<VenueHealth>>
}

export const supported = <T>(
  capability: VenueCapability, data: T, source: string, observedAt: number,
): CapabilityResult<T> => ({ status: 'SUPPORTED', capability, data, source, observedAt })

export const unsupported = <T>(capability: VenueCapability, reason: string): CapabilityResult<T> =>
  ({ status: 'UNSUPPORTED', capability, reason })

export const instrumentId = (venue: VenueId, venueSymbol: string, marketType: MarketType) =>
  `${venue}:${marketType}:${venueSymbol}`

export const canonicalId = (base: string, quote: string, settle: string, marketType: MarketType, expiryAt: number | null) =>
  `${base}:${quote}:${settle}:${marketType}:${expiryAt ?? 'NONE'}`
