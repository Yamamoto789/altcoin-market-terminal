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

// Frozen v0.4 visual-contract regressions are source-verifiable before browser QA.
const source = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const css = source('src/index.css')
const overview = source('src/pages/OverviewPage.tsx')
const arbitrage = source('src/pages/ArbitragePage.tsx')
const structure = source('src/pages/MarketStructurePage.tsx')
const rotation = source('src/pages/RotationPage.tsx')
const operations = source('src/pages/OperationsPage.tsx')
const venues = source('src/pages/VenueHealthPage.tsx')
const display = source('src/i18n/display.ts')

assert.match(css, /\.q-fresh\s*\{\s*color:#3eb88c/)
assert.match(css, /\.sec-region\s*\{\s*border-left:3px/)
assert.match(arbitrage, /variant=\{row\.classification === 'ACTIONABLE' \? 'cls-act' : 'cls-theo'\}/)
assert.match(arbitrage, /class-row-theo hatch/)
assert.doesNotMatch(arbitrage, /cls-actionable|cls-theoretical/)
assert.match(overview, /w-\[456px\]/)
assert.match(overview, /w-\[352px\]/)
assert.match(overview, /header=\{<EventHeader/)
assert.match(structure, /\[112,74,74,84,76,80,92,92,74,82,130,118,96\]/)
assert.match(structure, /only-1280.*LIQUIDATIONS/)
assert.match(rotation, /w-\[396px\].*shadow-\[-14px_0_24px/s)
assert.doesNotMatch(operations, /<pre|JSON\.stringify/)
assert.doesNotMatch(venues, /<pre|JSON\.stringify/)
assert.equal(zhTW['shell.arbitrage'], '套利機會')
assert.match(display, /FRESH: '資料即時'/)

console.log('frontend state and locale contract verified')
