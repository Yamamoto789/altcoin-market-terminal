import assert from 'node:assert/strict'
import React from 'react'
import { act, create, type ReactTestRenderer, type ReactTestRendererJSON } from 'react-test-renderer'
import { MemoryRouter } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AppDataProvider } from '@/data/app-state'
import { RepositoryProvider, type TerminalRepository } from '@/data/repository'
import { WatchlistProvider } from '@/data/watchlist'
import { DASH, snapshotStamp } from '@/design/format'
import { I18nProvider, type Locale } from '@/i18n'
import OverviewPage from '@/pages/OverviewPage'
import type { OverviewSnapshot, Snapshot, UniverseCoverage } from '@contracts/types'
import { resolveModelConfig } from '../server/config/modelSettings.ts'
import { computeSnapshot } from '../server/domain/computeSnapshot.ts'

// Renders the Overview from a synthetic run of the real recovery model, so the
// published exclusion reasons and the words on screen cannot drift apart.
// verify-frontend-state.ts starts it with the app's path aliases.
const BAR = 900_000
const BARS = 520
const CRASH = 480
const T0 = 1_780_000_200_000 - (1_780_000_200_000 % BAR)

type Input = Parameters<typeof computeSnapshot>[0]
type Bar = Input['candles'] extends Map<string, (infer Item)[]> ? Item : never
type Kind = 'eligible' | 'resilient' | 'unconfirmed' | 'gap' | 'short' | 'missing'
const cast: [Kind, number][] = [['eligible', 12], ['resilient', 3], ['unconfirmed', 2], ['gap', 1], ['short', 1], ['missing', 1]]
const depth: Record<Kind, number> = { eligible: 0.26, resilient: 0.08, unconfirmed: 0.2, gap: 0.26, short: 0.26, missing: 0 }

function series(kind: Kind): Bar[] {
  return Array.from({ length: BARS }, (_, index) => {
    const since = index - CRASH
    // An unconfirmed symbol keeps closing lower. Everything else turns up after the third bar.
    const close = since < 0 ? 100
      : kind === 'unconfirmed' ? 100 * (1 - depth[kind]) - since * 0.1
        : 100 * (1 - depth[kind] * Math.min(1, (since + 1) / 3)) + Math.max(0, since - 2) * 0.2
    return {
      t: T0 + index * BAR, closeTime: T0 + (index + 1) * BAR - 1, o: close, h: close * 1.001, l: close * 0.999, c: close,
      v: 100, quoteVolume: 10_000, takerBuyBase: 50, takerBuyQuote: 5_000,
    }
  }).filter((_, index) => kind === 'gap' ? index !== 100 : kind === 'short' ? index >= BARS - 150 : true)
}

const ranking: Input['ranking'] = []
const candles = new Map<string, Bar[]>()
for (const [kind, count] of cast) {
  for (let index = 0; index < count; index += 1) {
    const base = `${kind.toUpperCase()}${index}`
    ranking.push({ symbol: `${base}USDT`, baseAsset: base, quoteAsset: 'USDT', contractType: 'PERPETUAL', status: 'TRADING' })
    if (kind !== 'missing') candles.set(`${base}USDT`, series(kind))
  }
}
const result = computeSnapshot({ ranking, candles, tickers: new Map(), failures: new Map([['MISSING0USDT', 'timeout']]) }, resolveModelConfig({}))
if (result.kind !== 'event') assert.fail(`fixture must produce an event, got ${result.kind}`)
const { coverage } = result.analysis
assert.deepEqual(Object.fromEntries(coverage.excluded.map((row) => [row.reason, row.count])), {
  'drawdown below event threshold': 3, 'no confirmed structural low': 2, 'kline gap': 1, 'insufficient history': 1, 'request failed': 1,
})
assert.deepEqual([coverage.requested, coverage.computed, result.overview.breadth.metrics[0].universeSize], [20, 12, 12])

const sampleAt = result.market.computedAt
const marketAt = sampleAt + 4 * BAR
const wire = <T,>(value: T) => JSON.parse(JSON.stringify(value)) as T
const wrap = <T,>(data: T, computedAt: number, extra: object = {}) => wire({ data, computedAt, stale: false, ...extra })

interface Scene { locale?: Locale; coverage?: unknown; market?: 'ok' | 'failed'; event?: boolean }
function repositoryFor({ coverage: attached = coverage, market = 'ok', event = true }: Scene): TerminalRepository {
  const current = async <T,>(data: T) => {
    if (market === 'failed') throw new Error('market unavailable')
    return wrap(data, marketAt)
  }
  return {
    getHealth: async () => ({
      ok: true, ready: true, modelReady: event, building: false, lastError: null, computedAt: marketAt, pendingEventId: null,
      universe: { discovered: 23, loaded: 21, failed: 2, requests: 1 }, noEventCandidate: null,
    }),
    getActiveEvent: async () => wrap(event ? result.event : null, sampleAt),
    getOverview: async () => wrap(result.overview, sampleAt, attached === null ? {} : { coverage: attached }) as Snapshot<OverviewSnapshot>,
    // The tracked universe moves on after the event snapshot was taken.
    getMarketStatus: () => current({ ...result.market.status, universeSize: 23, computedSymbols: 21 }),
    getMarketBreadth: () => current(result.market.breadth),
    getMarketStress: () => current(result.market.stress),
    getMarketSymbols: () => current({ rows: result.market.symbols, matched: 0, offset: 0, limit: 0 }),
    getWatchlist: async () => wrap([], marketAt),
    subscribeFeedStatus: () => () => undefined,
  } as unknown as TerminalRepository
}

let search = ''
const focusable = { focus: () => undefined }
Object.assign(globalThis, {
  // tsx compiles files outside the app's `include` with the classic JSX transform.
  React, IS_REACT_ACT_ENVIRONMENT: true,
  window: {
    get location() { return { search, href: `http://localhost/${search}` } },
    localStorage: { getItem: () => null, setItem: () => undefined },
    setInterval: () => 0, clearInterval: () => undefined, setTimeout: () => 0, clearTimeout: () => undefined,
    addEventListener: () => undefined, removeEventListener: () => undefined,
  },
  document: { title: '', documentElement: { lang: '' }, body: focusable, activeElement: focusable, getElementById: () => null },
})

type Node = ReactTestRendererJSON | string
const flat = (node: Node | Node[] | null): string => node === null ? '' : typeof node === 'string' ? node
  : Array.isArray(node) ? node.map(flat).join(' ') : flat(node.children)
const text = (node: Node | Node[] | null) => flat(node).replace(/\s+/g, ' ').trim()
const find = (node: Node | Node[] | null, role: string): ReactTestRendererJSON | null => {
  for (const item of Array.isArray(node) ? node : node ? [node] : []) {
    if (typeof item === 'string') continue
    if (item.props.role === role) return item
    const nested = find(item.children, role)
    if (nested) return nested
  }
  return null
}

async function render(scene: Scene = {}) {
  search = `?lang=${scene.locale ?? 'en'}`
  let renderer!: ReactTestRenderer
  await act(async () => {
    renderer = create(
      <RepositoryProvider repository={repositoryFor(scene)}><AppDataProvider><WatchlistProvider><I18nProvider><TooltipProvider>
        <MemoryRouter><OverviewPage /></MemoryRouter>
      </TooltipProvider></I18nProvider></WatchlistProvider></AppDataProvider></RepositoryProvider>,
    )
    for (let tick = 0; tick < 60; tick += 1) await Promise.resolve()
  })
  const tree = renderer.toJSON()
  const page = text(tree)
  const found = find(tree, 'note')
  await act(async () => renderer.unmount())
  return { page, note: found ? text(found) : null, classes: found ? JSON.stringify(found, (key, value: unknown) => key === 'parent' ? undefined : value) : '' }
}

/* ── the sample, the market it came from and the market now ────────── */

const english = await render()
assert.equal(english.note, [
  `At event snapshot ${snapshotStamp(sampleAt)} tracked 20 eligible sample 12 · 60.0% excluded 8`,
  `Current Market ${snapshotStamp(marketAt)} tracked 23 computed 21`,
  'Exclusion reasons 3 drop below event threshold (resilient) 2 structural low not confirmed 1 too few candles 1 gap in candles 1 latest candles missing',
  'Event percentages below use the eligible sample, not the whole market.',
].join(' '))
assert.match(english.page, /Event Sample Breadth eligible sample 12 ·/, 'the breadth panel names its denominator')
assert.match(english.page, /Event Sample 12 USDT-M perp/, 'the event header does not call the sample a universe')
assert.doesNotMatch(english.page, /Universe 12|of universe|Market Breadth/)

const expected: Record<Exclude<Locale, 'en'>, string[]> = {
  'zh-TW': ['全市場追蹤 20', '合格樣本 12 · 60.0%', '排除 8', '排除原因 3 跌幅未達事件門檻（抗跌）', '2 結構低點未確認', '1 K 線中斷', '1 K 線數量不足', '1 缺少最新 K 線', '當前市場', '全市場追蹤 23', '不代表全市場'],
  'zh-CN': ['全市场跟踪 20', '合格样本 12 · 60.0%', '排除 8', '排除原因 3 跌幅未达事件阈值（抗跌）', '2 结构低点未确认', '1 K 线中断', '1 K 线数量不足', '1 缺少最新 K 线', '当前市场', '全市场跟踪 23', '不代表全市场'],
}
for (const locale of ['zh-TW', 'zh-CN'] as const) {
  const { note, page } = await render({ locale })
  for (const phrase of expected[locale]) assert.ok(note!.includes(phrase), `${locale}: ${phrase} missing from ${note}`)
  assert.doesNotMatch(note!, /[a-z]{4,}/, `${locale}: no untranslated reason`)
  assert.match(page, locale === 'zh-TW' ? /事件樣本廣度/ : /事件样本宽度/)
}

/* ── what a snapshot does not say stays unknown ────────────────────── */

const unknownTracked = /tracked — eligible sample 12 excluded — .*does not state how many symbols were tracked/
assert.match((await render({ coverage: null })).note!, unknownTracked, 'an archive without coverage invents no market size')
assert.match((await render({ coverage: { requested: 5, computed: 12, excluded: [] } })).note!, unknownTracked, 'a universe smaller than its sample is not believed')
assert.match((await render({ coverage: {} })).note!, unknownTracked)

const borrowed = await render({ coverage: result.market.coverage })
assert.equal(result.market.coverage.requested, 20)
assert.notEqual(result.market.coverage.computed, 12)
assert.match(borrowed.note!, /tracked 20 eligible sample 12 · 60\.0% excluded 8 .*does not state why these symbols were excluded/, 'current-market exclusions are not passed off as the sample’s')

const partial: UniverseCoverage = { ...coverage, excluded: coverage.excluded.filter((row) => row.reason !== 'no confirmed structural low') }
assert.match((await render({ coverage: partial })).note!, /2 reason not recorded/, 'reasons that do not add up leave a visible remainder')
assert.match((await render({ coverage: { ...coverage, excluded: [{ reason: 'a later reason', count: 8, symbols: [] }] } })).note!, /8 a later reason/, 'an unlisted reason is shown as received')
assert.match((await render({ coverage: { requested: 12, computed: 12, excluded: [] } })).note!, /eligible sample 12 · 100\.0% excluded 0 .*No tracked symbol was excluded/)

const offline = await render({ market: 'failed' })
assert.match(offline.note!, new RegExp(`tracked 20 .*Current Market ${DASH} tracked ${DASH} computed ${DASH}`), 'an unavailable market is not filled in from the sample')
assert.equal((await render({ event: false })).note, null, 'no event, no event sample')

/* ── narrow layouts wrap rather than clip ──────────────────────────── */

assert.match(english.classes, /flex flex-wrap/)
assert.doesNotMatch(english.classes, /truncate|overflow-hidden|\bh-\[|\bw-\[|only-1280|drop-1280|max-\[/)

console.log('overview event sample, exclusions and current-market denominators verified')
