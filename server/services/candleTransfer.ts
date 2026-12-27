import type { MarketCandle } from '../binance/types.ts'

// Send a separate transferable buffer per instrument. The cache keeps its
// original objects, and Node need not clone hundreds of thousands of objects.
const fields = ['t', 'closeTime', 'o', 'h', 'l', 'c', 'v', 'quoteVolume', 'takerBuyBase', 'takerBuyQuote', 'tradeCount'] as const

export function packCandles(rows: MarketCandle[]) {
  const values = new Float64Array(rows.length * fields.length)
  let offset = 0
  for (const row of rows) {
    for (const key of fields) values[offset++] = row[key] ?? NaN
  }
  return values.buffer
}

export function unpackCandles(buffer: ArrayBuffer): MarketCandle[] {
  const values = new Float64Array(buffer)
  const rows: MarketCandle[] = []
  for (let i = 0; i < values.length; i += fields.length) {
    const row = {} as MarketCandle
    for (const [j, key] of fields.entries()) {
      const value = values[i + j]
      if (Number.isNaN(value) && (key === 'takerBuyQuote' || key === 'tradeCount')) continue
      row[key] = value
    }
    rows.push(row)
  }
  return rows
}
