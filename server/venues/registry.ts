import { BinanceVenueAdapter, type BinanceVenueAdapterConfig } from './binanceAdapter.ts'
import { BybitVenueAdapter } from './bybitAdapter.ts'
import { HyperliquidVenueAdapter } from './hyperliquidAdapter.ts'
import type { JsonHttpTransport } from './http.ts'
import { OkxVenueAdapter } from './okxAdapter.ts'
import type { CapabilitySupport, VenueAdapter, VenueCapability } from './types.ts'

export interface VenueAdapterConfig {
  binance?: BinanceVenueAdapterConfig
  okxUrl?: string
  bybitUrl?: string
  hyperliquidUrl?: string
}

export function createVenueAdapters(http: JsonHttpTransport, config: VenueAdapterConfig = {}): VenueAdapter[] {
  return [
    new BinanceVenueAdapter(http, config.binance),
    new OkxVenueAdapter(http, config.okxUrl),
    new BybitVenueAdapter(http, config.bybitUrl),
    new HyperliquidVenueAdapter(http, config.hyperliquidUrl),
  ]
}

export function capabilityMatrix(adapters: VenueAdapter[]): Record<string, Record<VenueCapability, CapabilitySupport>> {
  return Object.fromEntries(adapters.map((adapter) => [adapter.venue, { ...adapter.capabilities }]))
}
