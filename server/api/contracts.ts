export interface ApiErrorBody {
  error: {
    code: string
    message: string
    details?: unknown
  }
}

export interface ApiSnapshot<T, Coverage = unknown, Quality = unknown> {
  data: T
  computedAt: number
  stale: boolean
  coverage?: Coverage
  quality?: Quality
}

export interface Paginated<T> {
  rows: T[]
  matched: number
  offset: number
  limit: number
}

export const VENUE_IDS = ['BINANCE', 'OKX', 'BYBIT', 'HYPERLIQUID'] as const
