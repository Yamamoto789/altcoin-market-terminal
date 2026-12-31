import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { KeyboardEvent } from 'react'
import { deriveAppDataState } from '../src/data/app-state'
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  en,
  readInitialLocale,
  zhTW,
  zhCN,
  writeLocale,
} from '../src/i18n'
import type { EmaState, FeedStatus, HealthStatus, MarketEvent, RecoveryAsset } from '../handoff/types'
import { mockAssets } from '../handoff/mock-repository'
import { compactFundingTimes, compactStamp, DASH, deltaPp, imbalance, pct, signedPct, snapshotStamp, utcFull } from '../src/design/format'
import { metricGroups } from '../src/design/metricGroups'
import { priceOverlay } from '../src/design/priceLevels'
import { INK, QUADRANT_GRID, QUADRANT_REST, quadrantMeta, regimeInk, takerColor, tone, volumeTone } from '../src/design/state'
import { translateLiteral } from '../src/i18n/literals'
import { parameterTemplate, parseAlertParameters, ALERT_PARAMETERS } from '../src/data/alert-parameters'
import { ApiError, isNotFound } from '../src/data/errors'
import {
  coverageState, deriveEventVerdict, deriveFeedHealth, nextBarClose, sessionTime, SNAPSHOT_STALE_MS,
} from '../src/data/freshness'
import { LiveRotationRepository } from '../src/data/live-repository'
import { parseRotationFilters, rotationBaseQuery, rotationQuery, toggleValue } from '../src/data/rotation-query'
import { resolveDataSource } from '../src/data/source'
import { rowProps, tabStop } from '../src/lib/focus'
import type { AlertRuleType } from '../src/data/terminal-types'

// Both sets of lines measure the same rebound, independent of the wick.
const referenceLevels = [
  { kind: 'FOMO_HIGH', pct: 100, price: 120, reached: false },
  { kind: 'RECOVERY', pct: 50, price: 70, reached: true },
  { kind: 'STRUCTURAL_LOW', pct: null, price: 20, reached: true },
  { kind: 'WICK_LOW', pct: null, price: 5, reached: true },
] as const
const fib = priceOverlay([...referenceLevels], 'Fib')
assert.equal(fib.fib, true)
assert.deepEqual(fib.lines.map(l => l.price), [120, 98.6, 81.8, 70, 58.2, 43.6, 20, 5])
assert.equal(fib.lines.filter(l => l.price === 70).length, 1)
assert.equal(fib.lines.some(l => l.kind === 'RECOVERY'), false)
assert.deepEqual(priceOverlay([...referenceLevels], 'R').lines.map(l => l.price), [120, 70, 20, 5])
assert.equal(priceOverlay(referenceLevels.slice(1), 'Fib').canSwitch, false)
for (const price of [0, 19, 20, Infinity, NaN]) {
  assert.equal(priceOverlay([{ ...referenceLevels[0], price }, referenceLevels[2]], 'Fib').fib, false)
}

const baseHealth: HealthStatus = {
  ok: true,
  ready: true,
  modelReady: false,
  building: false,
  lastError: null,
  computedAt: null,
  universe: { discovered: 523, loaded: 525, failed: 0, requests: 531 },
  noEventCandidate: { at: 1_787_393_699_999, medianDrawdownPct: -9.5527 },
}

const derive = (health: HealthStatus, event: MarketEvent | null = null) =>
  deriveAppDataState({
    health,
    event,
    healthPending: false,
    eventPending: false,
    healthError: null,
    eventError: null,
  })

assert.equal(derive({ ...baseHealth, ready: false }), 'INITIALIZING')
assert.equal(
  deriveAppDataState({
    health: { ...baseHealth, ready: false },
    event: null,
    healthPending: false,
    eventPending: false,
    healthError: null,
    eventError: new Error('MODEL_NOT_READY'),
  }),
  'INITIALIZING',
)
assert.equal(derive({ ...baseHealth, building: true }), 'INITIALIZING')
assert.equal(
  derive({ ...baseHealth, building: true, computedAt: 1 }, { id: 'EVT-TEST' } as MarketEvent),
  'ACTIVE_EVENT',
  'the scheduled 15m rebuild does not blank a screen that already has data',
)
assert.equal(
  derive({ ...baseHealth, ok: false, ready: false, computedAt: 1 }),
  'NO_ACTIVE_EVENT',
  'aged-out data is a freshness problem, not a restart',
)
assert.equal(derive(baseHealth, null), 'NO_ACTIVE_EVENT')
assert.equal(derive(baseHealth, { id: 'EVT-TEST' } as MarketEvent), 'ACTIVE_EVENT')
assert.equal(derive({ ...baseHealth, lastError: 'backend failed' }), 'ERROR')
assert.equal(
  deriveAppDataState({
    health: baseHealth,
    event: null,
    healthPending: false,
    eventPending: false,
    healthError: new Error('network failed'),
    eventError: null,
  }),
  'ERROR',
)

/* ── data source, freshness and verdicts ───────────────────────────── */

for (const value of [undefined, '', 'live', 'LIVE', 'demo', 'mocks', 'true']) {
  assert.equal(resolveDataSource(value), 'live', `${value ?? 'unset'} must not show invented data`)
}
assert.equal(resolveDataSource('mock'), 'mock')
assert.equal(resolveDataSource(' Mock '), 'mock')

const NOW = 1_787_500_000_000
const connected: FeedStatus = { state: 'CONNECTED', latencyMs: 4, lastMessageAt: NOW }
const freshHealth: HealthStatus = { ...baseHealth, computedAt: NOW - 5 * 60_000 }
const feedOf = (patch: Partial<Parameters<typeof deriveFeedHealth>[0]> = {}) =>
  deriveFeedHealth({ source: 'live', feed: connected, health: freshHealth, snapshotStale: false, now: NOW, ...patch })

assert.equal(feedOf(), 'LIVE')
assert.equal(feedOf({ source: 'mock' }), 'DEMO', 'the mock is never LIVE')
assert.equal(feedOf({ feed: null }), 'CONNECTING', 'no response yet is not a connection')
assert.equal(feedOf({ health: null }), 'CONNECTING')
assert.equal(feedOf({ health: { ...baseHealth, ready: false } }), 'CONNECTING')
assert.equal(feedOf({ snapshotStale: true }), 'STALE', 'a fast API serving a stale snapshot is not LIVE')
assert.equal(feedOf({ health: { ...freshHealth, computedAt: NOW - SNAPSHOT_STALE_MS - 1 } }), 'STALE')
assert.equal(
  feedOf({ health: { ...freshHealth, ok: false, ready: false, computedAt: NOW - SNAPSHOT_STALE_MS - 1 } }),
  'STALE',
  'not-ready because of age reads as stale, not as connecting',
)
assert.equal(feedOf({ health: { ...freshHealth, ok: false } }), 'DEGRADED')
assert.equal(feedOf({ health: { ...freshHealth, ready: false } }), 'DEGRADED')
assert.equal(feedOf({ health: { ...freshHealth, computedAt: NOW + 1 } }), 'DEGRADED')
assert.equal(feedOf({ health: { ...freshHealth, lastError: 'klines failed' } }), 'DEGRADED')
assert.equal(feedOf({ health: { ...baseHealth, computedAt: null } }), 'DEGRADED', 'ready with nothing computed is not healthy')
assert.equal(
  feedOf({ health: { ...freshHealth, universe: { ...freshHealth.universe, loaded: 100 } } }),
  'DEGRADED',
  'losing most of the universe is not LIVE',
)
assert.equal(feedOf({ feed: { state: 'STALE', lastMessageAt: NOW, ageMs: 40_000 } }), 'STALE')
assert.equal(
  feedOf({ feed: { state: 'DISCONNECTED', lastMessageAt: 0, code: 0, retryIn: 30, attempt: 1, maxAttempts: 10 } }),
  'DISCONNECTED',
)

assert.equal(coverageState(420, 523), 'OK')
assert.equal(coverageState(400, 523), 'LOW')
assert.equal(coverageState(400, 523, 70), 'OK', 'the floor follows the backend')
assert.equal(coverageState(0, 0), 'UNKNOWN')
assert.equal(coverageState(null, 523), 'UNKNOWN')

assert.equal(deriveEventVerdict('NO_ACTIVE_EVENT', freshHealth, 'LIVE'), 'NONE')
for (const feed of ['STALE', 'DEGRADED', 'DISCONNECTED', 'CONNECTING'] as const) {
  assert.equal(deriveEventVerdict('NO_ACTIVE_EVENT', freshHealth, feed), 'UNKNOWN', `${feed} data cannot rule an event out`)
}
assert.equal(deriveEventVerdict('ERROR', freshHealth, 'LIVE'), 'UNKNOWN')
assert.equal(
  deriveEventVerdict('NO_ACTIVE_EVENT', { ...freshHealth, pendingEventId: 'EVT-9' }, 'LIVE'),
  'PENDING',
  'a detected event awaiting its baseline is not "no event"',
)

assert.equal(sessionTime('live', NOW - 900_000, NOW - 60_000, NOW), NOW, 'the live clock is real time')
assert.equal(sessionTime('mock', 1_000, NOW - 60_000, NOW), 61_000)
assert.equal(sessionTime('live', null, NOW, NOW), null)
assert.equal(nextBarClose(Date.UTC(2026, 0, 1, 3, 0)), Date.UTC(2026, 0, 1, 3, 15), 'a boundary is not its own next close')

/* ── live transport ────────────────────────────────────────────────── */

const realFetch = globalThis.fetch
const sent: string[] = []
const respond = (status: number, body?: unknown) => {
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    sent.push(`${init?.method ?? 'GET'} ${url}`)
    return new Response(body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body), { status })
  }) as typeof fetch
}
const live = new LiveRotationRepository({ baseUrl: '/api/', timeoutMs: 20 })
const feedEvents: FeedStatus[] = []
live.subscribeFeedStatus((status) => feedEvents.push(status))
assert.equal(feedEvents.length, 0, 'subscribing does not announce a connection that was never made')

// Hangs until aborted, as a stalled backend does.
globalThis.fetch = ((_url: string, init?: RequestInit) => new Promise((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))
})) as typeof fetch
await assert.rejects(live.getHealth(), (error: unknown) => error instanceof ApiError && error.code === 'TIMEOUT')
assert.equal(feedEvents.at(-1)?.state, 'DISCONNECTED')

// Headers arrive, the body never finishes.
globalThis.fetch = (async (_url: string, init?: RequestInit) => new Response(new ReadableStream({
  start(controller) { init?.signal?.addEventListener('abort', () => controller.error(new DOMException('aborted', 'AbortError'))) },
}))) as typeof fetch
await assert.rejects(live.getHealth(), (error: unknown) => error instanceof ApiError && error.code === 'TIMEOUT', 'the deadline covers the body')

respond(404, { error: { code: 'EVENT_NOT_FOUND', message: 'Unknown event.' } })
await assert.rejects(live.getEvent('EVT/1'), (error: unknown) => {
  assert.ok(error instanceof ApiError)
  assert.equal(error.message, 'Unknown event.')
  return error.code === 'EVENT_NOT_FOUND' && isNotFound(error)
})
assert.equal(sent.at(-1), 'GET /api/events/EVT%2F1')
respond(404, { message: 'Route not found' })
await assert.rejects(live.getEvent('EVT-1'), (error: unknown) => !isNotFound(error as Error), 'a missing route is not a missing event')
respond(503, { error: { code: 'MODEL_NOT_READY', message: 'starting' } })
await assert.rejects(live.getOverview('EVT-1'), (error: unknown) => !isNotFound(error as Error))
respond(200, '<!doctype html>')
await assert.rejects(live.getHealth(), (error: unknown) => error instanceof ApiError && error.code === 'INVALID_RESPONSE')

for (const invalid of [null, { ok: true, ready: true }, { ...freshHealth, universe: {} }, { ...freshHealth, computedAt: 'stale' }]) {
  respond(200, invalid)
  await assert.rejects(live.getHealth(), (error: unknown) => error instanceof ApiError && error.code === 'INVALID_RESPONSE')
  assert.notEqual(feedEvents.at(-1)?.state, 'CONNECTED')
}

respond(200, { data: ['ACEUSDT'], computedAt: 1, stale: false })
assert.deepEqual((await live.addToWatchlist('ACEUSDT')).data, ['ACEUSDT'])
assert.equal(sent.at(-1), 'PUT /api/watchlist/ACEUSDT')
await live.removeFromWatchlist('ACEUSDT')
assert.equal(sent.at(-1), 'DELETE /api/watchlist/ACEUSDT')
respond(200, freshHealth)
await live.getHealth()
assert.equal(feedEvents.at(-1)?.state, 'CONNECTED')
globalThis.fetch = realFetch

/* ── rotation filters reach the query ──────────────────────────────── */

const filtersOf = (search: string) => parseRotationFilters(new URLSearchParams(search))
assert.deepEqual(rotationQuery('EVT-1', filtersOf('')), {
  eventId: 'EVT-1', sector: 'All', search: undefined, minLiquidityUsd: 60e6,
  crashSeverity: undefined, recoveryState: undefined, emaState: undefined,
  quickFilter: undefined, sortKey: 'rotationRank', sortDir: 'asc',
})
const filtered = rotationQuery('EVT-1', filtersOf('liq=100&crash=SEVERE,EXTREME&rec=WEAK&ema=BROKEN&sector=AI&quick=LEADERS&sort=alphaZ&dir=desc&q=AC'))
assert.equal(filtered.minLiquidityUsd, 100e6)
assert.deepEqual(filtered.crashSeverity, ['SEVERE', 'EXTREME'])
assert.deepEqual(filtered.recoveryState, ['WEAK'])
assert.deepEqual(filtered.emaState, ['BROKEN'])
assert.equal(rotationQuery('EVT-1', filtersOf('liq=0')).minLiquidityUsd, undefined, 'no floor sends no floor')
assert.equal('quickFilter' in rotationBaseQuery('EVT-1', filtersOf('quick=LEADERS')), false, 'chip counts share the filters, not the active chip')
assert.deepEqual(filtersOf('sector=Nope&sort=evil&crash=X,MILD&dir=up&liq=7'), filtersOf('crash=MILD'), 'unknown link values fall back to defaults')
assert.equal(toggleValue(['A', 'B'], 'A'), 'B')
assert.equal(toggleValue(['A'], 'A'), null)
assert.equal(toggleValue([], 'A'), 'A')

/* ── alert parameters ──────────────────────────────────────────────── */

for (const type of Object.keys(ALERT_PARAMETERS) as AlertRuleType[]) {
  assert.equal(parseAlertParameters(type, parameterTemplate(type)).ok, true, `${type} template is submittable`)
}
const rejects = (type: AlertRuleType, text: string) => {
  const parsed = parseAlertParameters(type, text)
  return parsed.ok ? null : parsed.reason
}
assert.equal(rejects('FUNDING_EXTREME', '{}'), 'NUMBER_REQUIRED', 'a rule that could never fire is not saved')
assert.equal(rejects('FUNDING_EXTREME', '{"absoluteRateGte":-1}'), 'NUMBER_REQUIRED')
assert.equal(rejects('SYMBOL_CROSSES_EMA200', '{"direction":"UP"}'), 'INVALID_CHOICE')
assert.equal(rejects('WATCHLIST_CONDITION', '[1]'), 'NOT_OBJECT')
assert.equal(rejects('WATCHLIST_CONDITION', '{oops'), 'NOT_JSON')

class MemoryStorage {
  private values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

const storage = new MemoryStorage()
assert.equal(readInitialLocale(storage), DEFAULT_LOCALE)
assert.equal(DEFAULT_LOCALE, 'en')
assert.deepEqual(Object.keys(zhCN).sort(), Object.keys(en).sort())
assert.deepEqual(Object.keys(zhTW).sort(), Object.keys(en).sort())
storage.setItem('binance-deleveraging-monitor.locale', 'zh-TW')
assert.equal(readInitialLocale(storage), 'zh-TW')
writeLocale('zh-CN', storage)
assert.equal(readInitialLocale(storage), 'zh-CN')
assert.equal(zhCN['shell.overview'], '总览')
assert.equal(translateLiteral('Vol Z', 'zh-CN'), '成交额 Z 值')
assert.equal(translateLiteral('Losing Bid', 'zh-TW'), '收復落後')
writeLocale('zh-TW', storage)
assert.equal(storage.getItem(LOCALE_STORAGE_KEY), 'zh-TW')
assert.equal(readInitialLocale(storage), 'zh-TW')
assert.equal(en['overview.noActiveTitle'], 'NO ACTIVE DRAWDOWN EVENT')
assert.equal(zhTW['overview.noActiveTitle'], '目前沒有回撤事件')

// Locale is display-only: repository/wire enums remain byte-for-byte unchanged.
const backendEnum: EmaState = 'EMA200_REJECTED'
writeLocale('en', storage)
writeLocale('zh-TW', storage)
assert.equal(backendEnum, 'EMA200_REJECTED')
assert.equal(pct(0, 4), '0.0000%', 'measured zero remains a visible numeric value')
assert.equal(pct(null, 4), DASH, 'null remains unavailable rather than becoming zero')
assert.equal(signedPct(-1.25, 2), '−1.25%', 'negative financial values use the frozen Unicode minus')
assert.equal(pct(-1.25, 2), '−1.25%', 'negative percentage values use the frozen Unicode minus')
const fundingTimeA = Date.UTC(2026, 0, 1, 3, 0)
const fundingTimeB = Date.UTC(2026, 0, 1, 20, 0)
assert.equal(compactFundingTimes(fundingTimeA, fundingTimeA), '03:00')
assert.equal(compactFundingTimes(fundingTimeA, fundingTimeB), '03:00·20:00')
assert.equal(compactFundingTimes(null, null), DASH)

assert.equal(imbalance(0.1234), '+0.123', 'taker imbalance stays on its −1..+1 scale')
assert.equal(imbalance(-0.5), '−0.500')
assert.equal(imbalance(null), DASH)
assert.equal(utcFull(Date.UTC(2025, 9, 10, 21, 15)), '2025-10-10 21:15', 'archived times carry their date and year')
assert.equal(utcFull(null), DASH)
assert.equal(snapshotStamp(Date.UTC(2026, 11, 28, 4, 5)), 'Dec 28 04:05 UTC')
assert.equal(snapshotStamp(null), DASH)
assert.equal(compactStamp(NOW - 3_600_000, NOW).length, 5, 'narrow columns show the time today')
assert.match(compactStamp(NOW - 3 * 86_400_000, NOW), /^[A-Z][a-z]{2} \d+$/, 'and the date before that')
assert.equal(compactStamp(null, NOW), DASH)

// Unmeasured inputs render as unavailable — not as zero, and not as a loss.
assert.equal(deltaPp(null), DASH)
assert.equal(tone(null), 'fl')
assert.equal(volumeTone(null), 'fl')
assert.notEqual(takerColor(null), takerColor(0.4), 'a missing taker ratio is not selling pressure')
const [sample] = mockAssets
const unmeasured: RecoveryAsset = {
  ...sample,
  change24hPct: null,
  quoteVolume24h: null,
  relative: { ...sample.relative, vsBtcPct: null, vsEthPct: null, vsSectorPct: null },
  flow: { ...sample.flow, volumeZ: null, takerBuyRatio: null, quoteVolume24h: null },
}
const unmeasuredRows = new Map(metricGroups(unmeasured).flatMap((group) => group.rows).map((row) => [row.key, row]))
for (const key of ['vs BTC', 'vs ETH', 'vs Sector', 'Volume Z', 'Taker buy']) {
  assert.equal(unmeasuredRows.get(key)?.value, DASH, `${key} is unavailable`)
}
assert.notEqual(unmeasuredRows.get('Volume Z')?.sub, '30d', 'the volume baseline is the pre-event window')

// Frozen v0.4 visual-contract regressions are source-verifiable before browser QA.
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const css = source('src/index.css')
const overview = source('src/pages/OverviewPage.tsx')
const arbitrage = source('src/pages/ArbitragePage.tsx')
const structure = source('src/pages/MarketStructurePage.tsx')
const rotation = source('src/pages/RotationPage.tsx')
const operations = source('src/pages/OperationsPage.tsx')
const venues = source('src/pages/VenueHealthPage.tsx')
const basis = source('src/pages/BasisPage.tsx')
const funding = source('src/pages/FundingPage.tsx')
const watchlist = source('src/pages/WatchlistPage.tsx')
const alerts = source('src/pages/AlertsPage.tsx')
const symbol = source('src/pages/SymbolDetailPage.tsx')
const display = source('src/i18n/display.ts')

assert.match(css, /\.q-fresh\s*\{\s*color:#3eb88c/)
assert.match(css, /\.sec-region\s*\{\s*border-left:3px/)
assert.match(css, /table\.rt th[\s\S]*?height: 28px/)
assert.match(css, /\[data-locale\|='zh'\] table\.rt th[\s\S]*?font-size: 9\.5px;[\s\S]*?letter-spacing: 0\.02em;[\s\S]*?text-transform: none;/)
assert.match(arbitrage, /variant=\{row\.classification === 'ACTIONABLE' \? 'cls-act' : 'cls-theo'\}/)
assert.match(arbitrage, /class-row-theo hatch/)
assert.doesNotMatch(arbitrage, /cls-actionable|cls-theoretical/)
assert.match(overview, /w-\[456px\]/)
assert.match(overview, /w-\[352px\]/)
assert.match(overview, /overview-extremes-region flex h-\[186px\]/)
assert.match(overview, /overview-extremes-table table-fixed w-full/)
assert.match(overview, /flex h-\[232px\]/)
assert.match(overview, /flex h-\[200px\]/)
assert.doesNotMatch(overview, /max-\[1280px\]:w-\[428px\]/)
assert.doesNotMatch(overview, /index === 4 \? 'drop-1280'/)
assert.doesNotMatch(css, /overview-extremes-table\s*\{\s*min-width/)
assert.doesNotMatch(css, /:has\(> table\.overview-extremes-table\)/)
assert.match(overview, /header=\{<EventHeader/)
assert.match(structure, /\[112,74,74,84,76,80\]/)
assert.match(structure, /\[92,92,74,82\]/)
assert.match(structure, /\[130,118,96\]/)
assert.match(structure, /DETAIL_COLUMN_WIDTHS = \[96, 62, 62, 72, 66, 68, 124, 100, 80\]/)
assert.match(structure, /DETAIL_DROP_1280 = new Set\(\[4, 5\]\)/)
assert.match(structure, /selected \? <table className="rt ms-table ms-detail-table w-full"/)
assert.match(structure, /locale !== 'en' \? zhText\(locale, '主動買賣差'\) : headers\[5\]/)
assert.match(css, /\.ms-detail-table\s*\{\s*min-width:730px;/)
const compactLiquidations = structure.indexOf('<th className="only-1280">')
const fullLiquidations = structure.indexOf('{headers.slice(6, 10)')
const stateTail = structure.indexOf('{headers.slice(10)')
assert.ok(compactLiquidations > 0 && compactLiquidations < fullLiquidations && fullLiquidations < stateTail, '1280 Liquidations occupies slot 7 before fenced State')
assert.match(structure, /'標的'.*'價格 Δ'.*'OI Δ'.*'資金費率'.*'狀態'.*'資料完整度'.*'時效'/)
assert.match(rotation, /w-\[396px\].*shadow-\[-14px_0_24px/s)
assert.doesNotMatch(operations, /<pre|JSON\.stringify/)
assert.doesNotMatch(venues, /<pre|JSON\.stringify/)
assert.match(basis, />PERP</)
assert.match(basis, />\{best\.spread\}</)
assert.match(funding, /venuePairName\(row\.venueA\).*venuePairName\(row\.venueB\)/)
assert.match(funding, /compactFundingTimes\(row\.funding\.nextFundingAtA, row\.funding\.nextFundingAtB\)/)
assert.match(funding, /title=\{fullTimes\} aria-label=\{fullTimes\}/)
assert.match(arbitrage, /markets: 'PERP·PERP'/)
assert.match(venues, /\[130,44,60,84,66,66,44,96\]/)
assert.match(venues, /utcDateTime\(fieldValue\)/)
assert.match(operations, /operations-transport/)
assert.match(watchlist, /\[28,102,82,56,62,50,126,72,66,74,66,126\]/)
assert.match(alerts, /\[44,\s*196,\s*88,\s*78,\s*218,\s*80,\s*46,\s*92\]/)
assert.match(alerts, /\[108,\s*88,\s*184,\s*86,\s*94,\s*214,\s*84\]/)
assert.doesNotMatch(symbol, /CURRENT MARKET|BACKEND FIELDS|\+ Watch|Liq cov/)
assert.equal(zhTW['shell.arbitrage'], '套利機會')
assert.equal(zhTW['symbol.currentMarket'], '當前市場')
assert.equal(zhTW['overview.stressConditions'], '急跌判定條件')
assert.equal(zhTW['rotation.savedScreens'], '已存篩選')
for (const key of [...QUADRANT_GRID, ...QUADRANT_REST]) for (const locale of ['zh-TW', 'zh-CN'] as const) {
  const { label, blurb } = quadrantMeta(key)
  for (const text of [label, blurb]) assert.notEqual(translateLiteral(text, locale), text, `${locale} translates ${text}`)
}
assert.equal(translateLiteral('Node', 'zh-TW'), 'Node.js 版本')
assert.match(display, /FRESH: '資料即時'/)

// Status words and controls must be backed by data or by behaviour.
const entry = source('src/main.tsx')
const shell = source('src/components/shell/AppShell.tsx')
const map = source('src/pages/MarketMapPage.tsx')
const archive = source('src/pages/EventArchivePage.tsx')
const charts = source('src/components/charts/Statistical.tsx')
assert.doesNotMatch(entry, /^import .*mock-repository/m, 'the mock is only ever loaded on request')
assert.match(shell, /source === 'mock'[\s\S]*?shell\.demoTitle/, 'every page carries the demo banner')
assert.doesNotMatch(shell, /binance-futures/, 'API latency is not presented as the exchange’s')
assert.doesNotMatch(overview, /stat\(t\('common\.feed'\), t\('shell\.live'\)/)
assert.doesNotMatch(symbol, /signedPct\(state\?\.takerFlow\.imbalance\)/)
assert.doesNotMatch(rotation, /SelectFace/)
assert.doesNotMatch(map, /\$40M/)
assert.match(archive, /utcFull\(event\.startedAt\)/)
assert.doesNotMatch(charts, /8月| Aug/, 'the timeline labels the real month')

/* ── accessibility ─────────────────────────────────────────────────── */

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a: string, b: string) => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}
const readable = (ink: string, surface: string, what: string, minimum = 4.5) => {
  const ratio = contrast(ink, surface)
  assert.ok(ratio >= minimum, `${what}: ${ink} on ${surface} is ${ratio.toFixed(2)}:1`)
}
const token = (name: string) => css.match(new RegExp(`--color-${name}: (#[0-9a-f]{6});`))?.[1] ?? assert.fail(`missing token ${name}`)

// #16202a is a selected row under the keyboard cursor, the lightest surface text sits on.
const surfaces = [token('bg'), token('panel'), token('panel-2'), token('panel-3'), '#16202a']
for (const surface of surfaces) {
  for (const name of ['ink', 'ink-hi', 'ink-2', 'ink-3', 'ink-off']) readable(token(name), surface, name)
  for (const name of ['up', 'down', 'amber', 'orange', 'blue', 'purple', 'dim', 'faint', 'off'] as const) readable(INK[name], surface, `INK.${name}`)
  readable(token('focus'), surface, 'focus ring', 3)
}
assert.ok(contrast(token('ink-2'), token('panel')) > contrast(token('ink-3'), token('panel')) * 1.3, 'secondary and tertiary text stay distinguishable')
assert.equal(INK.dim.toLowerCase(), token('ink-2'), 'charts and CSS share one ink')
assert.equal(INK.faint.toLowerCase(), token('ink-3'))
for (const regime of ['LOW_RECOVERY','EARLY_RECOVERY','BROAD_RECOVERY','ADVANCED_RECOVERY','FOMO','DELEVERAGING','ROTATION','RISK_OFF'] as const) readable(regimeInk(regime, false)[1], token('panel-2'), regime)
for (const [, rule] of css.matchAll(/((?:\.(?:b|q|ms|cls)-[a-z]+[,\s]*)+\{[^}]*\})/g)) {
  const [ink, background] = [/[^-]color:\s*(#[0-9a-f]{6})/.exec(rule)?.[1], /background:\s*(#[0-9a-f]{6})/.exec(rule)?.[1]]
  if (ink && background) readable(ink, background, rule.split('{')[0].trim())
}

const sources = (readdirSync(new URL('../src', import.meta.url), { recursive: true }) as string[])
  .filter((path) => /\.tsx?$/.test(path))
  .map((path) => ({ path, text: source(`src/${path}`) }))
for (const { path, text } of sources) {
  for (const [, variant] of text.matchAll(/'((?:b|q|ms|cls)-[a-z]+)'/g)) assert.ok(css.includes(`.${variant}`), `${path} uses undefined style ${variant}`)
}
for (const [size] of css.matchAll(/(?<=font(?:-size)?: [^;]*?)[\d.]+(?=px)/g)) assert.ok(Number(size) >= 9.5, `index.css sets ${size}px text`)
for (const { path, text } of sources) {
  for (const [, size] of text.matchAll(/text-\[([\d.]+)px\]/g)) assert.ok(Number(size) >= 9.5, `${path} sets ${size}px text`)
}
assert.doesNotMatch(structure, /className=\{`chip/)
assert.match(css, /:focus-visible \{\s*outline: 2px solid var\(--color-focus\)/)

// A clickable row does by keyboard what it does by mouse.
assert.equal(tabStop(['A', 'B'], 'B'), 'B')
assert.equal(tabStop(['A', 'B'], 'GONE'), 'A', 'a filtered-out selection leaves the table reachable')
assert.equal(tabStop([], 'A'), null)
interface FakeRow { name: string; tabbable: boolean; nextElementSibling: FakeRow | null; previousElementSibling: FakeRow | null; parentElement: { firstElementChild: FakeRow; lastElementChild: FakeRow } | null; hasAttribute: () => boolean; focus: () => void }
let focused = ''
const fakeRows = ['first', 'middle', 'last', 'note'].map((name): FakeRow => ({
  name, tabbable: name !== 'note', nextElementSibling: null, previousElementSibling: null, parentElement: null,
  hasAttribute() { return this.tabbable }, focus() { focused = name },
}))
fakeRows.forEach((row, index) => {
  row.nextElementSibling = fakeRows[index + 1] ?? null
  row.previousElementSibling = fakeRows[index - 1] ?? null
  row.parentElement = { firstElementChild: fakeRows[0], lastElementChild: fakeRows[2] }
})
let activations = 0
const middle = rowProps({ tabbable: true, selected: true, activate: () => { activations += 1 } })
assert.equal(middle.tabIndex, 0)
assert.equal(middle['aria-current'], 'true')
assert.equal(rowProps({ tabbable: false, activate: () => undefined }).tabIndex, -1)
const pressOn = (row: FakeRow, key: string, extra: Partial<Record<'target' | 'ctrlKey', unknown>> = {}) => {
  let prevented = false
  focused = ''
  middle.onKeyDown({ key, target: row, currentTarget: row, metaKey: false, ctrlKey: false, altKey: false, preventDefault: () => { prevented = true }, ...extra } as unknown as KeyboardEvent<HTMLElement>)
  return { focused, prevented }
}
for (const [key, expected] of [['ArrowDown', 'last'], ['j', 'last'], ['ArrowUp', 'first'], ['K', 'first'], ['Home', 'first'], ['End', 'last']]) {
  assert.deepEqual(pressOn(fakeRows[1], key), { focused: expected, prevented: true }, `${key} moves to the ${expected} row`)
}
assert.equal(pressOn(fakeRows[2], 'ArrowDown').focused, '', 'a trailing message row is not a stop')
pressOn(fakeRows[1], 'Enter')
pressOn(fakeRows[1], ' ')
assert.equal(activations, 2, 'Enter and Space both activate')
pressOn(fakeRows[1], 'Enter', { target: {} })
pressOn(fakeRows[1], 'Enter', { ctrlKey: true })
assert.equal(activations, 2, 'a button inside the row, or a browser shortcut, is left alone')

// Rendering a page needs the app's path aliases, which tsx reads from its tsconfig.
execFileSync(process.execPath, ['--import', 'tsx', fileURLToPath(new URL('./verify-overview-sample.tsx', import.meta.url))], {
  stdio: 'inherit', env: { ...process.env, TSX_TSCONFIG_PATH: fileURLToPath(new URL('../tsconfig.app.json', import.meta.url)) },
})

console.log('frontend state, locale and accessibility contract verified')
