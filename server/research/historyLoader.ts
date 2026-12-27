import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import pLimit from 'p-limit'
import type { BinanceClient } from '../binance/client.ts'
import type { MarketCandle } from '../binance/types.ts'

interface ResearchCacheFile {
  metadata: {
    symbol: string
    interval: '15m'
    firstTimestamp: number | null
    lastTimestamp: number | null
    coveredFrom: number
    coveredTo: number
    downloadedAt: number
  }
  candles: MarketCandle[]
}

export interface ResearchHistoryResult {
  candles: Map<string, MarketCandle[]>
  failures: Map<string, string>
  requests: number
  cacheHits: number
  from: number
  to: number
}

export interface ResearchExtensionResult {
  failures: Map<string, string>
  requests: number
  cacheHits: number
  audits: CandleCacheAudit[]
  from: number
  to: number
}

export interface CandleCacheAudit extends Record<string, unknown> {
  symbol: string
  candles: number
  duplicateTimestamps: number
  gaps: number
  firstTimestamp: number | null
  lastTimestamp: number | null
  valid: boolean
}

export function auditCandleSeries(symbol: string, candles: MarketCandle[], expectedIntervalMs = intervalMs): CandleCacheAudit {
  const seen = new Set<number>()
  let duplicates = 0, gaps = 0
  for (let index = 0; index < candles.length; index += 1) {
    if (seen.has(candles[index].t)) duplicates += 1
    seen.add(candles[index].t)
    if (index > 0 && candles[index].t - candles[index - 1].t !== expectedIntervalMs) gaps += 1
  }
  return {
    symbol, candles: candles.length, duplicateTimestamps: duplicates, gaps,
    firstTimestamp: candles[0]?.t ?? null, lastTimestamp: candles.at(-1)?.t ?? null,
    valid: duplicates === 0 && gaps === 0,
  }
}

const intervalMs = 15 * 60_000
const firstOpenAtOrAfter = (timestamp: number) => Math.ceil(timestamp / intervalMs) * intervalMs
export const lastClosedOpen = (timestamp: number) => Math.floor((timestamp + 1 - intervalMs) / intervalMs) * intervalMs

export class ResearchHistoryLoader {
  constructor(
    private readonly client: BinanceClient,
    private readonly cacheRoot = path.resolve('.cache/research/binance/15m'),
    private readonly concurrency = 6,
  ) {}

  private fileFor(symbol: string): string {
    return path.join(this.cacheRoot, `${encodeURIComponent(symbol)}.json`)
  }

  private async read(symbol: string): Promise<ResearchCacheFile | null> {
    try { return JSON.parse(await readFile(this.fileFor(symbol), 'utf8')) as ResearchCacheFile } catch { return null }
  }

  private async write(symbol: string, value: ResearchCacheFile): Promise<void> {
    await mkdir(this.cacheRoot, { recursive: true })
    const target = this.fileFor(symbol)
    const temporary = `${target}.${process.pid}.tmp`
    await writeFile(temporary, JSON.stringify(value))
    await rename(temporary, target)
  }

  private async fetchRange(symbol: string, from: number, to: number): Promise<{ candles: MarketCandle[]; requests: number }> {
    const candles: MarketCandle[] = []
    let cursor = from
    let requests = 0
    while (cursor <= to) {
      const batch = await this.client.klines(symbol, '15m', { startTime: cursor, endTime: to + intervalMs - 1, limit: 1500 })
      requests += 1
      if (!batch.length) break
      candles.push(...batch.filter((candle) => candle.t >= from && candle.t <= to && candle.closeTime < Date.now()))
      const next = batch.at(-1)!.t + intervalMs
      if (next <= cursor) break
      cursor = next
      if (batch.length < 1500) break
    }
    return { candles, requests }
  }

  async loadSymbol(symbol: string, requestedFrom: number, requestedTo: number): Promise<{ candles: MarketCandle[]; requests: number; cacheHit: boolean }> {
    const from = firstOpenAtOrAfter(requestedFrom)
    const to = lastClosedOpen(requestedTo)
    const cached = await this.read(symbol)
    const ranges: [number, number][] = []
    if (!cached) ranges.push([from, to])
    else {
      if (from < cached.metadata.coveredFrom) ranges.push([from, Math.min(to, cached.metadata.coveredFrom - intervalMs)])
      if (to > cached.metadata.coveredTo) ranges.push([Math.max(from, cached.metadata.coveredTo + intervalMs), to])
      const known = new Set(cached.candles.filter((candle) => candle.t >= from && candle.t <= to).map((candle) => candle.t))
      let gapStart: number | null = null
      const gapFrom = Math.max(from, cached.metadata.firstTimestamp ?? from)
      const gapTo = Math.min(to, cached.metadata.lastTimestamp ?? to)
      for (let timestamp = gapFrom; timestamp <= gapTo; timestamp += intervalMs) {
        if (!known.has(timestamp) && gapStart === null) gapStart = timestamp
        if (known.has(timestamp) && gapStart !== null) { ranges.push([gapStart, timestamp - intervalMs]); gapStart = null }
      }
      if (gapStart !== null) ranges.push([gapStart, gapTo])
    }
    let requests = 0
    const additions: MarketCandle[] = []
    for (const [rangeFrom, rangeTo] of ranges) {
      if (rangeFrom > rangeTo) continue
      const fetched = await this.fetchRange(symbol, rangeFrom, rangeTo)
      requests += fetched.requests
      additions.push(...fetched.candles)
    }
    const merged = new Map((cached?.candles ?? []).map((candle) => [candle.t, candle]))
    for (const candle of additions) merged.set(candle.t, candle)
    const all = [...merged.values()].sort((a, b) => a.t - b.t)
    const value: ResearchCacheFile = {
      metadata: {
        symbol, interval: '15m', firstTimestamp: all[0]?.t ?? null, lastTimestamp: all.at(-1)?.t ?? null,
        coveredFrom: Math.min(from, cached?.metadata.coveredFrom ?? from),
        coveredTo: Math.max(to, cached?.metadata.coveredTo ?? to), downloadedAt: Date.now(),
      },
      candles: all,
    }
    if (ranges.length) await this.write(symbol, value)
    return { candles: all.filter((candle) => candle.t >= from && candle.t <= to), requests, cacheHit: ranges.length === 0 }
  }

  async loadUniverse(symbols: string[], from: number, to: number): Promise<ResearchHistoryResult> {
    const limit = pLimit(this.concurrency)
    const candles = new Map<string, MarketCandle[]>()
    const failures = new Map<string, string>()
    let requests = 0
    let cacheHits = 0
    await Promise.all(symbols.map((symbol) => limit(async () => {
      try {
        const result = await this.loadSymbol(symbol, from, to)
        candles.set(symbol, result.candles)
        requests += result.requests
        if (result.cacheHit) cacheHits += 1
      } catch (error) {
        failures.set(symbol, error instanceof Error ? error.message : String(error))
      }
    })))
    return { candles, failures, requests, cacheHits, from, to }
  }

  async extendUniverse(symbols: string[], from: number, to: number): Promise<ResearchExtensionResult> {
    const limit = pLimit(this.concurrency)
    const failures = new Map<string, string>()
    const audits: CandleCacheAudit[] = []
    let requests = 0, cacheHits = 0
    await Promise.all(symbols.map((symbol) => limit(async () => {
      try {
        const result = await this.loadSymbol(symbol, from, to)
        requests += result.requests
        if (result.cacheHit) cacheHits += 1
        audits.push(auditCandleSeries(symbol, result.candles, intervalMs))
      } catch (error) { failures.set(symbol, error instanceof Error ? error.message : String(error)) }
    })))
    return { failures, requests, cacheHits, audits: audits.sort((a, b) => a.symbol.localeCompare(b.symbol)), from, to }
  }
}
