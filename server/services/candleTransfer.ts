import type { MarketCandle } from '../binance/types.ts'

// Large initial histories can share the parent-owned immutable baseline
// instead of allocating a second full copy just for transfer to the worker.
const stride = 11
export function packCandles(rows: MarketCandle[], initial = false) {
  const bytes = rows.length * stride * Float64Array.BYTES_PER_ELEMENT
  const values = new Float64Array(initial && bytes >= 64 * 1024 ? new SharedArrayBuffer(bytes) : new ArrayBuffer(bytes))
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

export function unpackCandles(buffer: ArrayBufferLike): MarketCandle[] {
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

export interface CandlePatch {
  drop: number
  keep: number
  tail: ArrayBufferLike
}

// Never compare against caller-owned objects. A reused Map, array, or
// candle may already contain the next tick by the time the worker responds.
export function candlePatch(previous: Float64Array | undefined, next: Float64Array): CandlePatch {
  let drop = 0, keep = 0
  if (previous && next.length) {
    while (drop < previous.length && previous[drop] < next[0]) drop += stride
    const limit = Math.min(previous.length - drop, next.length)
    while (keep < limit && Object.is(previous[drop + keep], next[keep])) keep++
    keep -= keep % stride
  }
  const tail = !keep && next.buffer instanceof SharedArrayBuffer && !next.byteOffset && next.byteLength === next.buffer.byteLength
    ? next.buffer : next.slice(keep).buffer
  return { drop: drop / stride, keep: keep / stride, tail }
}
