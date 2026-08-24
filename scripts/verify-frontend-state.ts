import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deriveAppDataState } from '../src/data/app-state'
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  en,
  readInitialLocale,
  zhTW,
  writeLocale,
} from '../src/i18n'
import type { EmaState, HealthStatus, MarketEvent } from '../handoff/types'
import { compactFundingTimes, DASH, pct, signedPct } from '../src/design/format'
import { translateLiteral } from '../src/i18n/literals'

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

class MemoryStorage {
  private values = new Map<string, string>()
  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

const storage = new MemoryStorage()
assert.equal(readInitialLocale(storage), DEFAULT_LOCALE)
assert.equal(DEFAULT_LOCALE, 'en')
writeLocale('zh-TW', storage)
assert.equal(storage.getItem(LOCALE_STORAGE_KEY), 'zh-TW')
assert.equal(readInitialLocale(storage), 'zh-TW')
assert.equal(en['overview.noActiveTitle'], 'NO ACTIVE DELEVERAGING EVENT')
assert.equal(zhTW['overview.noActiveTitle'], '目前沒有活躍的去槓桿事件')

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
assert.match(css, /\[data-locale='zh-TW'\] table\.rt th[\s\S]*?font-size: 9\.5px;[\s\S]*?letter-spacing: 0\.02em;[\s\S]*?text-transform: none;/)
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
assert.match(structure, /locale === 'zh-TW' \? '主動失衡' : headers\[5\]/)
assert.match(css, /\.ms-detail-table\s*\{\s*min-width:730px;/)
const compactLiquidations = structure.indexOf('<th className="only-1280">')
const fullLiquidations = structure.indexOf('{headers.slice(6, 10)')
const stateTail = structure.indexOf('{headers.slice(10)')
assert.ok(compactLiquidations > 0 && compactLiquidations < fullLiquidations && fullLiquidations < stateTail, '1280 Liquidations occupies slot 7 before fenced State')
assert.match(structure, /'標的','價格 Δ','OI Δ','資金費率'.*'狀態','資料完整度','新鮮度'/)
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
assert.equal(zhTW['overview.stressConditions'], '壓力判定條件')
assert.equal(zhTW['rotation.savedScreens'], '已儲存篩選')
assert.equal(translateLiteral('EARLY TURN', 'zh-TW'), '早期轉折')
assert.equal(translateLiteral('Node', 'zh-TW'), 'Node.js 版本')
assert.match(display, /FRESH: '資料即時'/)

console.log('frontend state and locale contract verified')
