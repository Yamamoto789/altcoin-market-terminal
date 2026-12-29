import type { MarketCandle } from '../binance/types.ts'

// Keep the transferable layout symmetric without dynamic property lookups.
const stride = 11
export function packCandles(rows: MarketCandle[]) {
  const values = new Float64Array(rows.length * stride)
  let i = 0
  for (const row of rows) {
    values[i++] = row.t
    values[i++] = row.closeTime
    values[i++] = row.o
    values[i++] = row.h
    values[i++] = row.l
    values[i++] = row.c
    values[i++] = row.v
    values[i++] = row.quoteVolume
    values[i++] = row.takerBuyBase
    values[i++] = row.takerBuyQuote ?? NaN
    values[i++] = row.tradeCount ?? NaN
  }
  return values.buffer
}

export function unpackCandles(buffer: ArrayBuffer): MarketCandle[] {
  const values = new Float64Array(buffer)
  const rows: MarketCandle[] = []
  for (let i = 0; i < values.length; i += stride) {
    const row: MarketCandle = {
      t: values[i], closeTime: values[i + 1], o: values[i + 2], h: values[i + 3],
      l: values[i + 4], c: values[i + 5], v: values[i + 6],
      quoteVolume: values[i + 7], takerBuyBase: values[i + 8],
    }
    if (!Number.isNaN(values[i + 9])) row.takerBuyQuote = values[i + 9]
    if (!Number.isNaN(values[i + 10])) row.tradeCount = values[i + 10]
    rows.push(row)
  }
  return rows
}
