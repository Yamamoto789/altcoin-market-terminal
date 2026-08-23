import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { BinanceSymbol, BinanceTicker } from '../binance/types.ts'
import type { BinanceClient } from '../binance/client.ts'
import { discoverUniverse } from '../binance/universe.ts'

export function parseArgs(argv = process.argv.slice(2)): Map<string, string> {
  const values = new Map<string, string>()
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const [key, inline] = token.slice(2).split('=', 2)
    const next = argv[index + 1]
    if (inline !== undefined) values.set(key, inline)
    else if (next && !next.startsWith('--')) { values.set(key, next); index += 1 }
    else values.set(key, 'true')
  }
  return values
}

export function timestampArg(value: string | undefined, fallback: number): number {
  if (!value) return fallback
  const numeric = Number(value)
  const parsed = Number.isFinite(numeric) ? numeric : Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error(`Invalid timestamp: ${value}`)
  return parsed
}

export function numberList(value: string | undefined, fallback: number[]): number[] {
  return value ? value.split(',').map(Number).filter(Number.isFinite) : fallback
}

export async function researchUniverse(client: BinanceClient, top: number | null) {
  const [info, tickers] = await Promise.all([client.exchangeInfo(), client.tickers24h()])
  const universe = discoverUniverse(info, [])
  const tickerMap = new Map(tickers.map((ticker) => [ticker.symbol, ticker]))
  const ranking = [...universe.ranking].sort((a, b) => Number(tickerMap.get(b.symbol)?.quoteVolume ?? 0) - Number(tickerMap.get(a.symbol)?.quoteVolume ?? 0))
  const selected = top === null ? ranking : ranking.slice(0, top)
  const requested = [...new Map([...selected, ...universe.benchmarks].map((instrument) => [instrument.symbol, instrument])).values()]
  return { totalUniverse: universe.ranking.length, selected, requested, tickers: tickerMap }
}

export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return ''
  const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))]
  const quote = (value: unknown) => {
    const text = value === null || value === undefined ? '' : String(value)
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
  }
  return `${keys.join(',')}\n${rows.map((row) => keys.map((key) => quote(row[key])).join(',')).join('\n')}\n`
}

export async function writeResearchOutput(name: string, content: string): Promise<string> {
  const directory = path.resolve('research/output')
  const target = path.join(directory, name)
  await mkdir(path.dirname(target), { recursive: true })
  await writeFile(target, content)
  return target
}

export function instrumentsBySymbol(instruments: BinanceSymbol[]): Map<string, BinanceSymbol> {
  return new Map(instruments.map((instrument) => [instrument.symbol, instrument]))
}

export function tickerSubset(tickers: Map<string, BinanceTicker>, symbols: string[]): Map<string, BinanceTicker> {
  return new Map(symbols.flatMap((symbol) => {
    const ticker = tickers.get(symbol)
    return ticker ? [[symbol, ticker] as const] : []
  }))
}
