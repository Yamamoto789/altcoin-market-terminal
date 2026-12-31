import type { MarketCandle } from '../binance/types.ts'

export interface EventAnchors {
  fomoHigh: number
  fomoHighAt: number
  wickLow: number
  wickLowAt: number
  structuralLow: number
  crashLowAt: number
  structuralLowIndex: number
}

export type AnchorResult = { ok: true; value: EventAnchors } | { ok: false; reason: string }

export function findAnchors(
  candles: Pick<MarketCandle, 't' | 'h' | 'l' | 'c'>[], eventStart: number, preCrashLookbackHours: number, confirmBars: number,
): AnchorResult {
  const eventIndex = candles.findIndex((candle) => candle.t >= eventStart)
  if (eventIndex < 0) return { ok: false, reason: 'insufficient history' }
  const preStart = eventStart - preCrashLookbackHours * 3_600_000
  const preEvent = candles.filter((candle) => candle.t >= preStart && candle.t < eventStart)
  const expected = Math.floor((preCrashLookbackHours * 60) / 15)
  if (preEvent.length < expected) return { ok: false, reason: 'insufficient pre-crash history' }
  const fomo = preEvent.reduce((best, candle) => candle.h > best.h ? candle : best)
  const sinceEvent = candles.slice(eventIndex)
  const wick = sinceEvent.reduce((best, candle) => candle.l < best.l ? candle : best)

  let selectedIndex = -1
  for (let index = eventIndex; index <= candles.length - confirmBars - 1; index += 1) {
    const candidate = candles[index]
    const confirmed = candles.slice(index + 1, index + 1 + confirmBars).every((candle) => candle.c > candidate.c)
    if (!confirmed) continue
    if (selectedIndex < 0 || candidate.c < candles[selectedIndex].c ||
      (candidate.c === candles[selectedIndex].c && candidate.t > candles[selectedIndex].t)) selectedIndex = index
  }
  if (selectedIndex < 0) return { ok: false, reason: 'no confirmed structural low' }
  const structural = candles[selectedIndex]
  return { ok: true, value: {
    fomoHigh: fomo.h, fomoHighAt: fomo.t,
    wickLow: wick.l, wickLowAt: wick.t,
    structuralLow: structural.c, crashLowAt: structural.t, structuralLowIndex: selectedIndex,
  } }
}
