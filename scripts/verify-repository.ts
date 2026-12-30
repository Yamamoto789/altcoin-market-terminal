/**
 * Deterministic checks over the mock repository — the data layer the UI
 * renders. Runs outside the browser so no timer throttling can confuse the
 * result. `npm run verify:data`
 */
import { mockRepository } from '../handoff/mock-repository.ts'
import type { QuickFilter, RotationQuery, SortKey } from '../handoff/types.ts'

const fail: string[] = []
const ok = (cond: boolean, msg: string) => { if (!cond) fail.push(msg) }
const EVENT = 'EVT-2608-21A'
const LIQ = 60e6

/** Symbols above the Rotation liquidity floor in the seeded universe. */
const ROTATION_ROWS = 40

const base = (over: Partial<RotationQuery> = {}): RotationQuery => ({
  eventId: EVENT, minLiquidityUsd: LIQ, ...over,
})

const pick = (rows: { base: string }[]) => rows[0]?.base ?? '(none)'

const run = async () => {
  // ── sorting: first row for both directions of every sortable column ──
  const EXPECT: Partial<Record<SortKey, { asc: string; desc: string }>> = {
    rotationRank: { asc: 'ACE', desc: 'ZK' },
    symbol: { asc: 'AAVE', desc: 'ZK' },
    lastPrice: { asc: 'PEPE', desc: 'TAO' },
    change24hPct: { asc: 'ZK', desc: 'ACE' },
    drawdownPct: { asc: 'ZK', desc: 'LTC' },
    recoveryPct: { asc: 'ZK', desc: 'ACE' },
    recoveryPercentile: { asc: 'ZK', desc: 'ACE' },
    deleveragingAlphaPct: { asc: 'ZK', desc: 'ACE' },
    alphaZ: { asc: 'ZK', desc: 'ACE' },
    vsSectorPct: { asc: 'ZK', desc: 'PENDLE' },
    volumeZ: { asc: 'ZK', desc: 'ACE' },
    takerBuyRatio: { asc: 'ZK', desc: 'ACE' },
  }
  const sortLines: string[] = []
  for (const [key, exp] of Object.entries(EXPECT) as [SortKey, { asc: string; desc: string }][]) {
    for (const dir of ['asc', 'desc'] as const) {
      const page = await mockRepository.queryRotation(base({ sortKey: key, sortDir: dir }))
      const got = pick(page.data.rows)
      ok(page.data.rows.length === ROTATION_ROWS, `sort ${key} ${dir}: ${page.data.rows.length} rows, want ${ROTATION_ROWS}`)
      ok(got === exp[dir], `sort ${key} ${dir}: got ${got}, want ${exp[dir]}`)
      sortLines.push(`${key}.${dir}=${got}`)
    }
  }
  // T80 sorts nulls last ascending — the never-reached case must not lead.
  const t80 = await mockRepository.queryRotation(base({ sortKey: 't80Hours', sortDir: 'asc' }))
  ok(t80.data.rows[0].base === 'ACE', `t80 asc leads with ${t80.data.rows[0].base}, want ACE`)
  ok(
    t80.data.rows.at(-1)!.recovery.t80Hours === null,
    't80 asc must place never-reached rows last',
  )

  // ── quick filters: every one returns only matching rows ──
  const PREDICATE: Record<QuickFilter, (a: (typeof t80.data.rows)[number]) => boolean> = {
    LEADERS: (a) => a.trend.state === 'LEADER',
    STRONG_RECOVERY: (a) => a.recovery.recoveryPct >= 80,
    EMA200_RECLAIM: (a) => a.trend.state === 'RECLAIM' || a.trend.state === 'TREND_RECOVERED',
    EMA200_REJECTED: (a) => a.trend.state === 'EMA200_REJECTED',
    NEW_HIGH: (a) => a.recovery.state === 'NEW_HIGH',
    EXTREME_CRASH: (a) => a.crash.severity === 'EXTREME',
    HIGH_ALPHA: (a) => a.relative.alphaZ >= 1.5,
    LOSING_BID: (a) => a.relative.alphaZ <= -1,
  }
  const quickLines: string[] = []
  for (const [key, pred] of Object.entries(PREDICATE) as [QuickFilter, (a: never) => boolean][]) {
    const page = await mockRepository.queryRotation(base({ quickFilter: key }))
    const rows = page.data.rows
    ok(rows.length > 0, `quick ${key}: empty`)
    ok(rows.every((r) => (pred as (a: typeof r) => boolean)(r)), `quick ${key}: non-matching row leaked`)
    ok(rows.length === page.data.matched, `quick ${key}: matched ${page.data.matched} vs ${rows.length}`)
    quickLines.push(`${key}=${rows.length}`)
  }

  // ── sectors partition the universe slice ──
  const sectors = ['L1', 'L2', 'Meme', 'DeFi', 'AI', 'Gaming', 'Other'] as const
  let sum = 0
  for (const s of sectors) {
    const page = await mockRepository.queryRotation(base({ sector: s }))
    ok(page.data.rows.every((r) => r.sector === s), `sector ${s}: foreign row`)
    sum += page.data.rows.length
  }
  const all = await mockRepository.queryRotation(base({ sector: 'All' }))
  ok(sum === all.data.rows.length, `sectors sum to ${sum}, All is ${all.data.rows.length}`)

  // ── search ──
  const hit = await mockRepository.queryRotation(base({ search: 'AC' }))
  ok(hit.data.rows.length === 1 && hit.data.rows[0].base === 'ACE', 'search AC should match ACE only')
  const miss = await mockRepository.queryRotation(base({ search: 'ZZZ' }))
  ok(miss.data.rows.length === 0, 'search ZZZ should match nothing')

  // ── footer aggregates describe the FILTERED set ──
  const ai = await mockRepository.queryRotation(base({ sector: 'AI' }))
  const aiAbove = ai.data.rows.filter((r) => r.trend.aboveEma200).length
  ok(
    ai.data.summary.aboveEma200Count === aiAbove,
    `summary aboveEma200 ${ai.data.summary.aboveEma200Count} vs ${aiAbove}`,
  )

  // ── symbol detail: the three canvas reference states ──
  const detailLines: string[] = []
  for (const sym of ['ACEUSDT', 'NEIROUSDT', 'TIAUSDT']) {
    const d = (await mockRepository.getSymbolDetail(EVENT, sym)).data
    const kinds = d.series.markers.map((m) => m.kind)
    ok(d.series.candles.length === 150, `${sym}: ${d.series.candles.length} candles, want 150`)
    ok(d.series.ema20.length === 150 && d.series.ema200.length === 150, `${sym}: EMA arrays misaligned`)
    ok(d.series.levels.length === 6, `${sym}: ${d.series.levels.length} levels, want 6`)
    ok(kinds.includes('FOMO_HIGH'), `${sym}: no FOMO_HIGH marker`)
    ok(kinds.includes('STRUCTURAL_LOW'), `${sym}: no STRUCTURAL_LOW marker`)
    ok(kinds.includes('WICK_LOW'), `${sym}: no WICK_LOW marker`)
    ok(d.relativeStrength.symbol[0] === 100, `${sym}: RS not normalised to 100 at the low`)
    ok(d.recoveryPath.length > 0 && d.recoveryPath[0].hoursSinceLow === 0, `${sym}: recovery path start`)
    // Anchors must be internally consistent with the stated ratios.
    const { fomoHigh, structuralLow, wickLow, drawdownPct } = d.asset.crash
    ok(wickLow < structuralLow, `${sym}: wick low must sit below the structural low`)
    const dd = ((structuralLow - fomoHigh) / fomoHigh) * 100
    ok(Math.abs(dd - drawdownPct) < 0.05, `${sym}: drawdown ${dd.toFixed(2)} vs stated ${drawdownPct}`)
    const rec = ((d.asset.lastPrice - structuralLow) / (fomoHigh - structuralLow)) * 100
    ok(Math.abs(rec - d.asset.recovery.recoveryPct) < 0.6,
      `${sym}: recovery ${rec.toFixed(2)} vs stated ${d.asset.recovery.recoveryPct}`)
    detailLines.push(`${sym}: ${kinds.join('/')}`)
  }

  // ── market map: every point is counted once, each side of the medians is populated ──
  const map = (await mockRepository.getMarketMap(EVENT)).data
  const moves: number[] = []
  const qSum = map.quadrants.reduce((a, q) => a + q.count, 0)
  ok(qSum === map.points.length, `quadrants sum ${qSum} vs ${map.points.length} points`)
  ok(map.quadrants.every((q) => q.count > 0 || q.quadrant === 'NEUTRAL' || q.quadrant === 'UNAVAILABLE'), 'a quadrant is empty')
  for (const point of map.points) {
    const closes = (await mockRepository.getSymbolDetail(EVENT, point.symbol)).data.series.candles.map((c) => c.c)
    ok(point.y !== null && Number.isFinite(point.y), `${point.symbol}: no 1h move`)
    moves.push((closes.at(-1)! / closes.at(-5)! - 1) * 100 - (point.y ?? 0))
  }
  ok(moves.every((center) => Math.abs(center - moves[0]) < 1e-9), 'map moves differ from the demo candles')

  // ── overview ──
  const ov = (await mockRepository.getOverview(EVENT)).data
  ok(ov.breadth.timeline.length > 100, `breadth timeline only ${ov.breadth.timeline.length} points`)
  ok(ov.breadth.metrics.length === 6, `breadth metrics ${ov.breadth.metrics.length}, want 6`)
  ok(ov.sectors.length === 7, `sectors ${ov.sectors.length}, want 7`)
  ok(ov.topAlpha.length === 6 && ov.bottomAlpha.length === 6, 'extremes not 6+6')
  const recSum = ov.recoveryDistribution.buckets.reduce((a, b) => a + b.count, 0)
  const crashSum = ov.crashDistribution.buckets.reduce((a, b) => a + b.count, 0)
  ok(recSum === ov.event.universeSize, `recovery distribution sums to ${recSum}, want ${ov.event.universeSize}`)
  ok(crashSum === ov.event.universeSize, `crash distribution sums to ${crashSum}, want ${ov.event.universeSize}`)


  // Every milestone the UI shows must actually have happened.
  for (const r of all.data.rows) {
    const { t25Hours, t50Hours, t80Hours, t100Hours, maxRecoveryPct } = r.recovery
    const pairs: [number, number | null][] = [[25, t25Hours], [50, t50Hours], [80, t80Hours], [100, t100Hours]]
    for (const [level, h] of pairs) {
      if (h !== null) ok(maxRecoveryPct >= level, `${r.base}: reports T${level} but peaked at ${maxRecoveryPct}%`)
      if (h === null) ok(maxRecoveryPct < level, `${r.base}: reached ${maxRecoveryPct}% but has no T${level}`)
    }
    const times = pairs.map(([, h]) => h).filter((h): h is number => h !== null)
    ok(times.every((h, i) => i === 0 || h > times[i - 1]), `${r.base}: milestone times out of order`)
    ok(maxRecoveryPct >= r.recovery.recoveryPct, `${r.base}: max recovery below current`)
  }

  // The chart must never contradict the badge.
  for (const r of all.data.rows.slice(0, 12)) {
    const d = (await mockRepository.getSymbolDetail(EVENT, r.symbol)).data
    const kinds = new Set(d.series.markers.map((m) => m.kind))
    if (r.trend.state === 'EMA200_REJECTED') {
      ok(kinds.has('EMA200_REJECTED'), `${r.base}: rejected state without a rejection marker`)
      ok(!kinds.has('EMA200_RECLAIM'), `${r.base}: rejected state drawing a RECLAIM marker`)
    }
    if (r.trend.state === 'BROKEN') ok(!kinds.has('EMA200_RECLAIM'), `${r.base}: broken state drawing a RECLAIM marker`)
    if (r.trend.aboveEma200) {
      const lastEma200 = d.series.ema200.at(-1)!
      ok(d.asset.lastPrice > lastEma200, `${r.base}: state says above EMA200 but the line sits above price`)
    }
  }

  // ── arbitrage stays unimplemented ──
  let threw = false
  await mockRepository.queryArbitrage('CROSS_EXCHANGE').catch(() => { threw = true })
  ok(threw, 'queryArbitrage should reject until the engine exists')

  // ── no NaN anywhere in what the UI renders ──
  const scan = (v: unknown, path: string): void => {
    if (typeof v === 'number' && !Number.isFinite(v)) fail.push(`non-finite at ${path}`)
    else if (Array.isArray(v)) v.forEach((x, i) => scan(x, `${path}[${i}]`))
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) scan(x, `${path}.${k}`)
  }
  scan(all.data, 'rotation')
  scan(ov, 'overview')
  scan(map, 'map')
  scan((await mockRepository.getSymbolDetail(EVENT, 'ACEUSDT')).data, 'detail')

  console.log('sorts   ', sortLines.join('  '))
  console.log('quick   ', quickLines.join('  '))
  detailLines.forEach((l) => console.log('markers  ', l))
  console.log(fail.length ? `\n✗ ${fail.length} failure(s):\n  ${fail.join('\n  ')}` : '\n✓ data layer verified')
  process.exit(fail.length ? 1 : 0)
}

run()
