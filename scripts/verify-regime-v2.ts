import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import type { MarketCandle } from '../server/binance/types.ts'
import { resolveModelConfig } from '../server/config/modelSettings.ts'
import { nativeMath } from '../server/compute/native.ts'
import { wasmMath } from '../server/compute/wasm.ts'
import { typescriptMath, type MarketMath } from '../server/compute/marketMath.ts'
import { computeSnapshot } from '../server/domain/computeSnapshot.ts'
import { filterRotation, regimeFor } from '../server/domain/aggregates.ts'
import { marketRegime } from '../server/domain/marketRegime.ts'
import { VenueRegimeMonitor } from '../server/domain/regimeEvidence.ts'
import type { VenueInstrumentFeed } from '../server/venues/feedManager.ts'
import type { NormalizedTicker } from '../server/venues/types.ts'

const config = resolveModelConfig({})
const step = config.intervalMs, start = Date.UTC(2026, 0, 1)
const bar = (i: number, c: number, quoteVolume = 100): MarketCandle => ({
  t: start + i * step, closeTime: start + (i + 1) * step - 1,
  o: c, h: c, l: c, c, v: quoteVolume / c, takerBuyBase: quoteVolume / c / 2, takerBuyQuote: quoteVolume / 2, quoteVolume,
})
const ranking = Array.from({length:48}, (_,i) => ({
  symbol:'S'+i+'USDT', baseAsset:'S'+i, quoteAsset:'USDT', contractType:'PERPETUAL', status:'TRADING',
}))
function replay(prices: number[], math: MarketMath, losses = [21,21,21,21,16,16,16,16]) {
  const candles = new Map(ranking.map(({symbol}, j) => {
    const d = losses[j] ?? 0
    return [symbol, Array.from({length:300 + prices.length}, (_,i) =>
      bar(i, i < 300 ? 100 : 100 - d + d * prices[i-300] / 100))]
  }))
  return computeSnapshot({ranking,candles,tickers:new Map(),failures:new Map()},config,undefined,math)
}

const backends = new Map([['TS', typescriptMath]])
if (existsSync('server/compute/market_browser.wasm')) backends.set('Browser Wasm', wasmMath(new WebAssembly.Module(readFileSync('server/compute/market_browser.wasm'))))
if (existsSync('server/compute/market_core.node')) backends.set('Native', nativeMath())
const path = [0,5,10.4,30,65,85,10]
const reference = replay(path, typescriptMath)
assert.equal(reference.kind, 'event')
for (const [name, math] of backends) {
  const r = replay(path, math)
  assert.equal(r.kind, 'event')
  assert.deepEqual(r.market.status.regimeV2, reference.market.status.regimeV2)
  assert.deepEqual(r.event, reference.event)
  assert.equal(r.event.pressure?.scope, 'CONCENTRATED')
  assert.equal(r.event.universeSize, 8)
  assert.equal(r.market.status.regimeV2.evidence, null)
  assert.equal(r.event.regimeSince, bar(306,1).closeTime)
  assert.equal(r.event.phases[0].startedAt, bar(302,1).closeTime)
  assert.deepEqual(r.event.phases.map(p => p.regime), ['LOW_RECOVERY','EARLY_RECOVERY','BROAD_RECOVERY','ADVANCED_RECOVERY','LOW_RECOVERY'])
  for (const [i,p] of r.event.phases.entries()) assert.equal(p.endedAt, r.event.phases[i+1]?.startedAt ?? null)
  const timeline = r.overview.breadth.timeline
  assert.ok(timeline[0].t < r.event.eventDetectedAt)
  assert.ok(timeline.slice(0,-5).every(p => !p.eligible && p.regime === null && p.aboveEma20Pct === null && p.aboveEma200Pct === null && p.recoveryGt50Pct === null))
  assert.equal(timeline.at(-1)?.recoveryGt50Pct, 0)
  const empty = r.overview.sectors.find(s => !s.count)!
  assert.equal(empty.trend, null)
  assert.equal(empty.medianRecoveryPct, null)
  assert.equal(empty.aboveEma200Pct, null)
  const f = filterRotation(r.analysis.assets, {eventId:r.event.id,search:'NONE'})
  assert.equal(f.summary.medianRecoveryPct, null)
  assert.equal(f.summary.medianAlphaPct, null)
  const laterLow = replay([0,5,10.4,30,65,-20,-10,-5], math)
  assert.equal(laterLow.kind, 'event')
  assert.deepEqual(laterLow.overview.breadth.timeline.slice(-6,-3),timeline.slice(-5,-2))
  assert.equal(replay([0,5],math).kind,'pending')
  assert.equal(replay([0,5,10],math,Array(7).fill(21)).kind,'none')
  assert.equal(replay([0,5,10],math,Array(24).fill(21)).event?.pressure?.scope,'BROAD')
  assert.equal(replay([0,5,...Array(23).fill(96)],math).event?.status,'ACTIVE')
  const closed = replay([0,5,...Array(24).fill(96)],math).event
  assert.equal(closed?.status,'CLOSED')
  assert.equal(closed?.closedAt,bar(325,1).closeTime)
  assert.equal(closed?.phases.at(-1)?.endedAt,closed?.closedAt)
  console.log(name, 'event scope, phase history, closed bars, missing samples passed')
}
assert.deepEqual([19.99,20,50,80].map(regimeFor),['LOW_RECOVERY','EARLY_RECOVERY','BROAD_RECOVERY','ADVANCED_RECOVERY'])

const bases = ['SOL','ADA','SUI','ARB','OP','LINK','UNI','DOGE','FET','T']
const sample = bases.map(baseAsset => ({baseAsset,symbol:baseAsset+'USDT'}))
function classify(end: number[], volume = 100, previous = 100, swing = 0, length = 499) {
  const series = new Map(sample.slice(0,end.length).map(({symbol},j) => [symbol,
    Array.from({length}, (_,i) => i === length - 1 ? bar(i,end[j],volume)
      : i === length - 2 ? bar(i,previous) : bar(i,100 + (i % 2) * swing))]))
  const btc = Array.from({length}, (_,i) => bar(i,100))
  return marketRegime(series,sample,btc,btc.at(-1)!.closeTime,80).windows
}
const all = (n: number) => Array(10).fill(n)
assert.deepEqual(classify(all(101),100)[0].signals,['RISK_ON','ALT_ROTATION'])
assert.equal(classify([90,...Array(9).fill(100)])[0].selloffPct,10)
const quiet = classify(all(100))
assert.deepEqual(quiet.map(w => w.horizon),['15m','1h','4h','24h'])
assert.deepEqual(quiet.map(w => w.baselineWindows),[24,24,24,4])
assert.ok(quiet.every(w => w.signals.join() === 'NEUTRAL'))
assert.deepEqual(classify([90,...Array(9).fill(100)])[0].signals,['IDIOSYNCRATIC_CRASH'])
assert.deepEqual(classify(all(90))[0].signals,['BROAD_SELLOFF','RISK_OFF'])
assert.deepEqual(classify(all(104),300)[0].signals,['RISK_ON','BREAKOUT','FOMO','ALT_ROTATION'])
assert.equal(classify(all(104),300)[0].thresholdPct,quiet[0].thresholdPct)
assert.ok(classify(all(104),300,100,4)[0].thresholdPct! > quiet[0].thresholdPct!)
assert.equal(classify(all(100),100,100,4)[0].signals[0],'COMPRESSION')
assert.ok(classify(all(97),100,90)[0].signals.includes('BROAD_RECOVERY'))
assert.equal(classify([105,105,105,...Array(7).fill(100)])[0].leadingSector,'L1')
assert.deepEqual(classify(all(100).slice(3))[0].signals,['INSUFFICIENT_DATA'])
assert.equal(classify(all(100).slice(2))[0].eligible,8)
assert.equal(classify(all(100),100,100,0,480)[3].medianPct,null)
assert.equal(classify(all(100),100,100,0,481)[3].medianPct,0)
assert.equal(marketRegime(new Map(),sample,undefined,start,80).windows[0].btcPct,null)

// Walk forward through a held-out synthetic path. At every close, compare
// incremental prefixes with a fresh 499-bar replay. Never pass future bars.
const history = new Map(sample.map(({symbol},j) => [symbol, Array.from({length:540}, (_,i) => {
  const level = i === 502 && j === 0 ? 80 : i === 517 ? 84 : i === 531 ? 106 : 100
  return bar(i,level,i === 531 ? 310 : 100)
})]))
let local = 0, broad = 0, hot = 0
for (let i = 499; i < 540; i++) {
  const close = bar(i,1).closeTime
  const slice = (from: number) => marketRegime(new Map(Array.from(history, ([s,bars]) =>
    [s,bars.slice(from,i+1)])),sample,undefined,close,80)
  const result = slice(0)
  // Daily history can legitimately use a different number of prior days.
  assert.deepEqual(result.windows.slice(0,3), slice(i-498).windows.slice(0,3))
  const {signals} = result.windows[0]
  if (signals.includes('IDIOSYNCRATIC_CRASH')) local++
  if (signals.includes('BROAD_SELLOFF')) broad++
  if (signals.includes('FOMO')) hot++
  assert.equal(signals.includes('IDIOSYNCRATIC_CRASH'), i === 502)
  assert.equal(signals.includes('BROAD_SELLOFF'), i === 517 || i === 532) // 106 back to 100 also exceeds a 5% pullback
  assert.equal(signals.includes('FOMO'), i === 531)
}
assert.deepEqual([local,broad,hot],[1,2,1])

// A polling gap, repeated timestamps, stale book or missing spot must break the comparison.
const monitor = new VenueRegimeMonitor()
const cadence = 10_000
function observe(at: number, size: number, width: number, spot: number, perp: number, live = true) {
  const ticker = (instrumentId: string,last: number) => ({venue:'OKX',instrumentId,observedAt:at,last} as NormalizedTicker)
  const levels = (side: number) => Array.from({length:5},(_,i) => ({price:100 + side * (width + i), quantity:size}))
  const feed = {instrument:{id:'p',venue:'OKX',venueSymbol:'TEST',marketType:'PERPETUAL'},ticker:ticker('p',perp),
    depth:{instrumentId:'p',venue:'OKX',knownAt:at,bids:levels(-1),asks:levels(1)},
    l2:{state:live?'LIVE':'STALE',staleAfterMs:cadence}} as VenueInstrumentFeed
  monitor.observe([feed],spot ? new Map([['p',ticker('s',spot)]]) : new Map(),at,cadence)
  return monitor.read(at,cadence)!
}
assert.equal(observe(start,10,1,100,100).signals.length,0)
assert.deepEqual(observe(start+cadence,4,3,101,100.2).signals.map(s=>s.signal),['LIQUIDITY_SHOCK','SPOT_LED_RALLY'])
assert.equal(observe(start+cadence,1,7,104,101).signals.length,0)
assert.equal(observe(start+2*cadence,1,7,0,101,false).bookCount,0)
assert.equal(observe(start+3*cadence,1,7,110,103).spotCount,0)
assert.equal(monitor.read(start+6*cadence,cadence),null)
console.log('V2 windows, adaptive thresholds, volume, coverage and venue observations passed')
