import { HyperliquidL4 } from './hyperliquidL4.ts'
import { MboProtocol, type MboVenue } from './mboProtocol.ts'

type Venue = MboVenue | 'HYPERLIQUID'
export type OrderSource = {
  venue: Venue
  market: string
  id: string
  source: 'MBO_BRIDGE' | 'L4_NODE'
  url: string | null
  unavailable: 'NEEDS_PROVIDER' | 'NEEDS_NODE' | 'INVALID_CONFIG' | null
}

const defaults = { BINANCE: 'BTCUSDT', OKX: 'BTC-USDT-SWAP', BYBIT: 'BTCUSDT', HYPERLIQUID: 'BTC' }

function endpoint(raw: string) {
  try {
    const url = new URL(raw)
    if (url.username || url.password || url.hash) return null
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    return url.protocol === 'wss:' || (url.protocol === 'ws:' && loopback) ? url.href : null
  } catch { return null }
}

// A server-side allowlist. A client can select a public instrument ID only.
// URLs (including any provider token in the path) never enter the catalog.
export function externalOrderSources(env = process.env): OrderSource[] {
  if (env.VENUE_L3_ENABLED === 'false') return []
  const result: OrderSource[] = []
  for (const venue of Object.keys(defaults) as Venue[]) {
    const node = venue === 'HYPERLIQUID'
    const raw = env[node ? 'HYPERLIQUID_L4_WS_URL' : venue + '_MBO_WS_URL']?.trim()
    const url = raw ? endpoint(raw) : null
    const configured = (env[venue + '_L3_SYMBOLS'] ?? defaults[venue]).split(',').map(v => v.trim()).filter(Boolean)
    const valid = configured.length > 0 && configured.length <= 4 &&
      configured.every(m => /^[a-zA-Z0-9_.-]{1,40}(:[a-zA-Z0-9_.-]{1,40})?$/.test(m))
    for (const market of new Set(valid ? configured : [defaults[venue]])) {
      result.push({ venue, market, id: venue + ':' + market, source: node ? 'L4_NODE' : 'MBO_BRIDGE',
        url: valid ? url : null, unavailable: !valid || (raw && !url) ? 'INVALID_CONFIG'
          : url ? null : node ? 'NEEDS_NODE' : 'NEEDS_PROVIDER' })
    }
  }
  return result
}

export function decoderFor({ venue, market }: OrderSource) {
  return venue === 'HYPERLIQUID' ? new HyperliquidL4(market) : new MboProtocol(venue, market)
}
