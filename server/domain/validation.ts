import type { MarketCandle } from '../binance/types.ts'

export function validateCandles(candles: MarketCandle[], intervalMs: number): string | null {
  if (candles.length === 0) return 'insufficient history'
  for (let index = 0; index < candles.length; index += 1) {
    const candle = candles[index]
    const numbers = [candle.t, candle.o, candle.h, candle.l, candle.c, candle.v, candle.takerBuyBase, candle.quoteVolume]
    if (!numbers.every(Number.isFinite)) return 'invalid candle data'
    if (candle.l > Math.min(candle.o, candle.c) || candle.h < Math.max(candle.o, candle.c) || candle.l > candle.h) return 'invalid candle data'
    if (index > 0 && candle.t - candles[index - 1].t !== intervalMs) return 'kline gap'
  }
  return null
}
