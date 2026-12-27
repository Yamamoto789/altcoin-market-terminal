import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import pLimit from 'p-limit'
import type { BinanceSymbol, MarketCandle } from '../binance/types.ts'

const execFileAsync = promisify(execFile)
const DATA_VISION_BUCKET = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision'
const DATA_VISION_PUBLIC = 'https://data.binance.vision'

export interface HistoricalContractRecord extends Record<string, unknown> {
  symbol: string
  onboardAt: number
  delistedAt: number | null
  source: string
  sourceRetrievedAt: string
  timestampPrecision: 'ARCHIVE_MONTH_BOUND'
  availableMonths: string[]
  currentlyDiscoverable: boolean
}

export interface HistoricalContractManifest extends Record<string, unknown> {
  generatedAt: string
  source: string
  sourceDescription: string
  records: HistoricalContractRecord[]
}

const unescapeXml = (value: string) => value.replaceAll('&amp;', '&').replaceAll('&lt;', '<').replaceAll('&gt;', '>')

async function fetchText(url: string): Promise<string> {
  const response = await fetch(url, { headers: { Accept: 'application/xml,text/plain' } })
  if (!response.ok) throw new Error(`Official Binance archive ${response.status}: ${url}`)
  return response.text()
}

function monthStart(month: string): number {
  return Date.parse(`${month}-01T00:00:00.000Z`)
}

function monthEnd(month: string): number {
  const [year, numericMonth] = month.split('-').map(Number)
  return Date.UTC(year, numericMonth, 1) - 1
}

export async function fetchHistoricalContractManifest(
  currentlyDiscoverable: Set<string>, retrievedAt = new Date().toISOString(), concurrency = 12,
): Promise<HistoricalContractManifest> {
  const rootPrefix = 'data/futures/um/monthly/klines/'
  const rootXml = await fetchText(`${DATA_VISION_BUCKET}?delimiter=/&prefix=${encodeURIComponent(rootPrefix)}`)
  const symbols = [...rootXml.matchAll(/<CommonPrefixes><Prefix>data\/futures\/um\/monthly\/klines\/([^<]+)\/<\/Prefix><\/CommonPrefixes>/g)]
    .map((match) => unescapeXml(match[1])).filter((symbol) => symbol.endsWith('USDT')).sort()
  const limit = pLimit(concurrency)
  const records = (await Promise.all(symbols.map((symbol) => limit(async (): Promise<HistoricalContractRecord | null> => {
    const prefix = `${rootPrefix}${symbol}/15m/`
    const xml = await fetchText(`${DATA_VISION_BUCKET}?delimiter=/&prefix=${encodeURIComponent(prefix)}`)
    const months = [...xml.matchAll(new RegExp(`<Key>${prefix.replaceAll('/', '\\/')}${symbol}-15m-(\\d{4}-\\d{2})\\.zip<\\/Key>`, 'g'))]
      .map((match) => match[1]).sort()
    if (!months.length) return null
    return {
      symbol, onboardAt: monthStart(months[0]), delistedAt: currentlyDiscoverable.has(symbol) ? null : monthEnd(months.at(-1)!),
      source: `${DATA_VISION_PUBLIC}/?prefix=${prefix}`, sourceRetrievedAt: retrievedAt,
      timestampPrecision: 'ARCHIVE_MONTH_BOUND', availableMonths: months, currentlyDiscoverable: currentlyDiscoverable.has(symbol),
    }
  })))).filter((record): record is HistoricalContractRecord => record !== null)
  return {
    generatedAt: retrievedAt, source: DATA_VISION_PUBLIC,
    sourceDescription: 'Official Binance Data Vision USD-M monthly 15m kline directory; onboard/delist bounds are archive-month estimates.',
    records,
  }
}

export async function writeHistoricalContractManifest(file: string, manifest: HistoricalContractManifest): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`)
  await rename(temporary, file)
}

export function historicalInstruments(manifest: HistoricalContractManifest): BinanceSymbol[] {
  return manifest.records.map((record) => ({
    symbol: record.symbol, baseAsset: record.symbol.slice(0, -4), quoteAsset: 'USDT', contractType: 'PERPETUAL',
    status: record.currentlyDiscoverable ? 'TRADING' : 'HISTORICAL_ARCHIVE',
  }))
}

function requestedMonths(from: number, to: number): string[] {
  const values: string[] = []
  const cursor = new Date(Date.UTC(new Date(from).getUTCFullYear(), new Date(from).getUTCMonth(), 1))
  const end = new Date(to)
  while (cursor.getTime() <= end.getTime()) {
    values.push(`${cursor.getUTCFullYear()}-${String(cursor.getUTCMonth() + 1).padStart(2, '0')}`)
    cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  }
  return values
}

function parseArchiveCsv(csv: string, from: number, to: number): MarketCandle[] {
  const candles: MarketCandle[] = []
  for (const line of csv.split(/\r?\n/)) {
    if (!line || !/^\d/.test(line)) continue
    const row = line.split(',')
    const t = Number(row[0]), closeTime = Number(row[6])
    if (!Number.isFinite(t) || t < from || t > to) continue
    candles.push({
      t, o: Number(row[1]), h: Number(row[2]), l: Number(row[3]), c: Number(row[4]), v: Number(row[5]), closeTime,
      quoteVolume: Number(row[7]), takerBuyBase: Number(row[9]),
    })
  }
  return candles
}

export class DataVisionHistoryLoader {
  constructor(private readonly cacheRoot = path.resolve('.cache/research/data-vision/15m'), private readonly concurrency = 4) {}

  private cacheFile(symbol: string, month: string): string {
    return path.join(this.cacheRoot, symbol, `${month}.json`)
  }

  private async loadMonth(symbol: string, month: string): Promise<{ candles: MarketCandle[]; request: boolean }> {
    const target = this.cacheFile(symbol, month)
    try { return { candles: JSON.parse(await readFile(target, 'utf8')) as MarketCandle[], request: false } } catch { /* download */ }
    const url = `${DATA_VISION_PUBLIC}/data/futures/um/monthly/klines/${symbol}/15m/${symbol}-15m-${month}.zip`
    const response = await fetch(url)
    if (!response.ok) {
      if (response.status === 404) return { candles: [], request: true }
      throw new Error(`Official Binance archive ${response.status}: ${url}`)
    }
    const bytes = Buffer.from(await response.arrayBuffer())
    await mkdir(path.dirname(target), { recursive: true })
    const digest = createHash('sha256').update(url).digest('hex').slice(0, 16)
    const zipFile = path.join(path.dirname(target), `${month}.${process.pid}.${digest}.zip`)
    await writeFile(zipFile, bytes)
    try {
      const { stdout } = await execFileAsync('/usr/bin/unzip', ['-p', zipFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
      const candles = parseArchiveCsv(stdout, monthStart(month), monthEnd(month))
      const temporary = `${target}.${process.pid}.tmp`
      await writeFile(temporary, JSON.stringify(candles))
      await rename(temporary, target)
      return { candles, request: true }
    } finally {
      await unlink(zipFile).catch(() => undefined)
    }
  }

  async load(records: HistoricalContractRecord[], from: number, to: number): Promise<{
    candles: Map<string, MarketCandle[]>; requests: number; cacheHits: number; failures: Map<string, string>
  }> {
    const wanted = new Set(requestedMonths(from, to))
    const candles = new Map<string, MarketCandle[]>(), failures = new Map<string, string>()
    const limit = pLimit(this.concurrency)
    let requests = 0, cacheHits = 0
    await Promise.all(records.map((record) => limit(async () => {
      try {
        const rows: MarketCandle[] = []
        for (const month of record.availableMonths.filter((item) => wanted.has(item))) {
          const result = await this.loadMonth(record.symbol, month)
          rows.push(...result.candles)
          if (result.request) requests += 1
          else cacheHits += 1
        }
        const selected = rows.filter((candle) => candle.t >= from && candle.closeTime <= to).sort((left, right) => left.t - right.t)
        if (selected.length) candles.set(record.symbol, selected)
      } catch (error) { failures.set(record.symbol, error instanceof Error ? error.message : String(error)) }
    })))
    return { candles, requests, cacheHits, failures }
  }
}
