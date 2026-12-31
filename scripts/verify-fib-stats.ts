import assert from 'node:assert/strict'
import { FIB_PCTS, R_PCTS, atOrAboveLevel, fibBreadth, fibStats, type FibPath } from '../server/domain/fibStats.ts'

// Deterministic checks for the retracement level statistics. Synthetic data only.

const LADDER = [23.6, 25, 38.2, 50, 61.8, 78.6, 80, 100]
let serial = 0

/** Anchors 100 and 200, so a close is written as its retracement percent. */
const path = (pcts: number[], overrides: Partial<FibPath> = {}): FibPath => ({
  eventId: 'EVT-1', symbol: `S${serial += 1}USDT`, sector: 'L1', knownAt: 1_780_000_200_000,
  high: 200, low: 100, closes: pcts.map((pct) => 100 + pct), ...overrides,
})
const at = (paths: FibPath[], hours: number, pct: number) => fibStats(paths, hours).levels.find((level) => level.pct === pct)!
const move = (paths: FibPath[], hours: number, from: number, to: number) =>
  fibStats(paths, hours).transitions.find((row) => row.from === from && row.to === to)!

/* ── ladder and empty samples ───────────────────────────────────────── */

assert.deepEqual(FIB_PCTS, [23.6, 38.2, 50, 61.8, 78.6, 100])
assert.deepEqual(R_PCTS, [25, 50, 80, 100])
const empty = fibStats([], 1)
assert.deepEqual([empty.total, empty.complete], [0, 0])
assert.deepEqual(empty.levels.map((level) => level.pct), LADDER, 'shared 50 and 100 appear once, ascending')
for (const level of empty.levels) {
  assert.deepEqual(level, {
    pct: level.pct, reached: 0, reachPct: null, reachedAtKnown: 0, medianHours: null,
    lost: 0, lossPct: null, reclaimed: 0, reclaimPct: null,
  }, 'an empty sample has no rates')
}
assert.deepEqual(empty.transitions.map(({ from, to }) => [from, to]),
  LADDER.flatMap((from, index) => LADDER.slice(index + 1).map((to) => [from, to])), 'every ascending pair once')
assert.ok(empty.transitions.every((row) => row.eligible === 0 && row.hits === 0 && row.sameBar === 0 && row.ratePct === null))
assert.deepEqual(fibBreadth([]), LADDER.map((pct) => ({ pct, above: 0, abovePct: null })))

/* ── horizon and completeness ───────────────────────────────────────── */

const flat = (bars: number) => path(Array(bars).fill(10))
assert.deepEqual([4, 5, 6].map((bars) => fibStats([flat(bars)], 1).complete), [0, 1, 1], 'one hour needs knownAt plus four closes')
assert.equal(fibStats([flat(2)], 0.25).complete, 1, 'a quarter-hour horizon is one bar')
const truncated = fibStats([path([60, 100, 10])], 1)
assert.deepEqual([truncated.total, truncated.complete], [1, 0])
assert.ok(truncated.levels.every((level) => level.reached === 0 && level.reachPct === null), 'a truncated path has no rates, even if it reached')

const base = [path([0, 40, 30, 65, 10]), path([10, 20, 55, 20, 60])]
assert.deepEqual(
  { ...fibStats([...base, path([100, 100]), path([90])], 1), total: 2 }, fibStats(base, 1),
  'truncated paths change nothing but total',
)
const extend = (tail: number[]) => base.map((item) => ({ ...item, closes: [...item.closes, ...tail.map((pct) => 100 + pct)] }))
assert.deepEqual(fibStats(extend([150, 5, 120]), 1), fibStats(base, 1), 'closes after the horizon are never read')

/* ── reach ──────────────────────────────────────────────────────────── */

const reach = (pcts: number[], pct = 50) => {
  const { reached, reachedAtKnown, medianHours } = at([path(pcts)], 1, pct)
  return [reached, reachedAtKnown, medianHours]
}
assert.deepEqual(reach([50, 0, 0, 0, 0]), [1, 1, 0], 'knownAt itself counts, at zero hours')
assert.deepEqual(reach([0, 50, 0, 0, 0]), [1, 0, 0.25])
assert.deepEqual(reach([0, 0, 0, 0, 50]), [1, 0, 1], 'the horizon bar counts')
assert.deepEqual(reach([0, 0, 0, 0, 0, 50]), [0, 0, null], 'the bar after the horizon does not')
assert.deepEqual(reach([0, 49.999, 0, 0, 0]), [0, 0, null])
assert.deepEqual(reach([0, 60, 0, 90, 0]), [1, 0, 0.25], 'only the first reach is timed')
assert.deepEqual(reach([-20, 0, 0, 0, 130], 100), [1, 0, 1], 'closes outside the anchors are legal')

const timed = (bar: number) => path(Array.from({ length: 9 }, (_, index) => index >= bar ? 50 : 0))
assert.equal(at([timed(1), timed(2), timed(8)], 2, 50).medianHours, 0.5, 'odd median')
assert.equal(at([timed(1), timed(2), timed(4), timed(8)], 2, 50).medianHours, 0.75, 'even median averages the middle pair')
const partial = at([timed(4), flat(9), flat(9), flat(9)], 2, 50)
assert.deepEqual([partial.reached, partial.reachPct, partial.medianHours], [1, 25, 1], 'unreached paths lower the rate, not the time')

// Decimal ticks that sit exactly on a level but land a hair below it in binary.
const naive = (low: number, high: number, pct: number) => low + (high - low) * pct / 100
assert.ok(naive(0.01, 0.07, 50) > 0.04, 'an exact comparison would miss the 50% tick')
assert.ok(naive(0.01, 0.1, 100) > 0.1, 'and a full recovery to the high')
assert.equal(atOrAboveLevel(0.04, { low: 0.01, high: 0.07 }, 50), true)
assert.equal(atOrAboveLevel(0.1, { low: 0.01, high: 0.1 }, 100), true)
assert.equal(atOrAboveLevel(0.0399999, { low: 0.01, high: 0.07 }, 50), false, 'the slack is far below one tick')
const tick = at([path([], { low: 0.01, high: 0.07, closes: [0.02, 0.04, 0.04] })], 0.5, 50)
assert.deepEqual([tick.reached, tick.lost], [1, 0], 'a tick on the level is reached and held')

/* ── loss and reclaim ───────────────────────────────────────────────── */

const cycle = (pcts: number[]) => {
  const { reached, lost, reclaimed } = at([path(pcts)], 1, 50)
  return [reached, lost, reclaimed]
}
assert.deepEqual(cycle([0, 10, 20, 10, 0]), [0, 0, 0], 'a level never reached cannot be lost')
assert.deepEqual(cycle([0, 10, 60, 55, 50]), [1, 0, 0], 'falling to exactly the level holds it')
assert.deepEqual(cycle([50, 49, 49, 49, 49]), [1, 1, 0], 'lost on the bar after the reach')
assert.deepEqual(cycle([50, 49, 50, 50, 50]), [1, 1, 1], 'reclaimed on the bar after the loss')
assert.deepEqual(cycle([0, 0, 0, 0, 50]), [1, 0, 0], 'a reach on the last bar has no room for a loss')
assert.deepEqual(cycle([0, 0, 0, 50, 40]), [1, 1, 0], 'a loss on the horizon bar counts')
assert.deepEqual(cycle([0, 0, 0, 50, 50, 40]), [1, 0, 0], 'a loss after the horizon does not')
assert.deepEqual(cycle([0, 0, 50, 40, 50]), [1, 1, 1], 'a reclaim on the horizon bar counts')
assert.deepEqual(cycle([0, 0, 50, 40, 40, 50]), [1, 1, 0], 'a reclaim after the horizon does not')
assert.deepEqual(cycle([50, 40, 50, 40, 50]), [1, 1, 1], 'repeated cycles count once per path')

const rates = at([path([50, 40, 50, 50, 50]), path([50, 40, 40, 40, 40]), path([50, 50, 50, 50, 50]), path([60, 60, 60, 60, 60]), flat(5)], 1, 50)
assert.deepEqual([rates.reached, rates.lost, rates.reclaimed], [4, 2, 1])
assert.deepEqual([rates.reachPct, rates.lossPct, rates.reclaimPct], [80, 50, 50], 'each rate is conditional on the stage before it')
const held = at([path([50, 50, 50, 50, 50])], 1, 50)
assert.deepEqual([held.lossPct, held.reclaimPct], [0, null], 'no losses is a zero loss rate and an undefined reclaim rate')

/* ── transitions ────────────────────────────────────────────────────── */

const jump = (pcts: number[]) => {
  const { eligible, hits, sameBar, ratePct } = move([path(pcts)], 1, 38.2, 61.8)
  return [eligible, hits, sameBar, ratePct]
}
assert.deepEqual(jump([0, 40, 62, 62, 62]), [1, 1, 0, 100])
assert.deepEqual(jump([0, 38.2, 0, 0, 61.8]), [1, 1, 0, 100], 'exact touches, a dip between them and the horizon bar all count')
assert.deepEqual(jump([0, 40, 50, 61.7, 0]), [1, 0, 0, 0], 'reached the first level only')
assert.deepEqual(jump([0, 40, 50, 50, 50, 70]), [1, 0, 0, 0], 'a hit after the horizon is a miss')
assert.deepEqual(jump([0, 10, 20, 30, 38]), [0, 0, 0, null], 'the condition never held')
assert.deepEqual(jump([0, 70, 70, 70, 70]), [0, 0, 1, null], 'one bar through both levels is not a transition')
assert.deepEqual(jump([70, 70, 70, 70, 70]), [0, 0, 1, null], 'nor is starting above both')
assert.deepEqual(jump([0, 70, 10, 40, 70]), [0, 0, 1, null], 'a second pass does not turn it into one')
assert.deepEqual(jump([40, 40, 40, 40, 70]), [1, 1, 0, 100], 'the condition may already hold at knownAt')
assert.deepEqual(jump([0, 0, 0, 0, 40]), [1, 0, 0, 0], 'a last-bar condition stays in the denominator')

const mixed = move([path([0, 40, 70, 70, 70]), path([0, 40, 40, 40, 40]), path([0, 40, 0, 0, 0]), path([0, 70, 70, 70, 70]), flat(5)], 1, 38.2, 61.8)
assert.deepEqual([mixed.eligible, mixed.hits, mixed.sameBar], [3, 1, 1])
assert.ok(Math.abs(mixed.ratePct! - 100 / 3) < 1e-9)
const skip = [path([0, 24, 100, 100, 100])]
assert.equal(move(skip, 1, 23.6, 25).hits, 1, 'adjacent Fib and R levels form a pair')
assert.equal(move(skip, 1, 23.6, 100).hits, 1, 'as do non-adjacent levels')
assert.equal(move(skip, 1, 80, 100).sameBar, 1)

/* ── breadth ────────────────────────────────────────────────────────── */

const breadth = fibBreadth([path([100, 100, 25]), path([61.8]), path([0, 0, 0, 0, 0, 120]), path([90, -5])])
assert.deepEqual(breadth.map((row) => row.above), [3, 3, 2, 2, 2, 1, 1, 1], 'latest close of every path, whatever its length')
assert.deepEqual(breadth.map((row) => row.abovePct), [75, 75, 50, 50, 50, 25, 25, 25])

/* ── validation ─────────────────────────────────────────────────────── */

for (const hours of [0, -1, 0.1, 1.3, NaN, Infinity]) assert.throws(() => fibStats([], hours), /horizonHours/, `horizon ${hours}`)
const invalid: [string, Partial<FibPath>, RegExp][] = [
  ['eventId', { eventId: '' }, /eventId is empty/],
  ['symbol', { symbol: ' ' }, /symbol is empty/],
  ['sector', { sector: undefined as unknown as string }, /sector is empty/],
  ['NaN time', { knownAt: NaN }, /knownAt/],
  ['zero time', { knownAt: 0 }, /knownAt/],
  ['fractional time', { knownAt: 1.5 }, /knownAt/],
  ['flat anchors', { high: 100 }, /anchors/],
  ['inverted anchors', { high: 90 }, /anchors/],
  ['zero low', { low: 0 }, /anchors/],
  ['NaN low', { low: NaN }, /anchors/],
  ['infinite high', { high: Infinity }, /anchors/],
  ['no closes', { closes: [] }, /closes must start/],
  ['missing closes', { closes: undefined as unknown as number[] }, /closes must start/],
  ['NaN close', { closes: [100, NaN] }, /close 1 /],
  ['zero close', { closes: [0] }, /close 0 /],
  ['null close', { closes: [100, 100, null as unknown as number] }, /close 2 /],
  ['text close', { closes: ['100' as unknown as number] }, /close 0 /],
  ['hole', { closes: Object.assign(Array(3), { 0: 100, 2: 100 }) as number[] }, /close 1 /],
]
for (const [name, overrides, message] of invalid) {
  assert.throws(() => fibStats([path([0], overrides)], 1), message, `fibStats: ${name}`)
  assert.throws(() => fibBreadth([path([0], overrides)]), message, `fibBreadth: ${name}`)
}
const twin = path([0, 0])
const later = { ...twin, knownAt: twin.knownAt + 900_000 }
assert.throws(() => fibStats([twin, later], 1), /duplicate/, 'one symbol counts once per event, even with other anchors')
assert.throws(() => fibBreadth([twin, twin]), /duplicate/)
assert.equal(fibStats([twin, { ...twin, eventId: 'EVT-2' }, { ...twin, symbol: 'OTHERUSDT' }], 0.25).complete, 3)
assert.equal(fibStats([{ ...twin, eventId: 'A/B', symbol: 'C' }, { ...twin, eventId: 'A', symbol: 'B/C' }], 0.25).complete, 2, 'keys cannot collide')

/* ── randomized comparison with a direct reading of the definitions ─── */

let seed = 7
const random = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647
const walks = Array.from({ length: 300 }, () => {
  let pct = random() * 60
  return path(Array.from({ length: 10 + Math.floor(random() * 40) }, () => pct += (random() - 0.48) * 30).map((value) => Math.max(-90, value)))
})
const frozen = Object.freeze(walks.map((item) => Object.freeze({ ...item, closes: Object.freeze([...item.closes]) as unknown as number[] })))
for (const hours of [1, 4, 8]) {
  const stats = fibStats(frozen, hours)
  const windows = walks.filter((item) => item.closes.length >= hours * 4 + 1).map((item) => item.closes.slice(0, hours * 4 + 1).map((close) => close - 100))
  assert.ok(windows.length > 0 && windows.length <= stats.total)
  assert.deepEqual([stats.total, stats.complete], [300, windows.length])
  for (const level of stats.levels) {
    // A string of sides makes the ordering explicit: A above, b below.
    const sides = windows.map((closes) => closes.map((close) => close >= level.pct ? 'A' : 'b').join(''))
    const count = (pattern: RegExp) => sides.filter((side) => pattern.test(side)).length
    assert.deepEqual([level.reached, level.reachedAtKnown, level.lost, level.reclaimed], [count(/A/), count(/^A/), count(/A.*b/), count(/A.*b.*A/)])
  }
  for (const { from, to, eligible, hits, sameBar } of stats.transitions) {
    const zones = windows.map((closes) => closes.map((close) => close >= to ? 'T' : close >= from ? 'F' : '.').join(''))
    const count = (pattern: RegExp) => zones.filter((zone) => pattern.test(zone)).length
    assert.deepEqual([eligible, hits, sameBar], [count(/^\.*F/), count(/^\.*F.*T/), count(/^\.*T/)])
    assert.equal(eligible + sameBar, stats.levels.find((level) => level.pct === from)!.reached, 'every reach is either eligible or same-bar')
  }
  for (let index = 1; index < stats.levels.length; index += 1) assert.ok(stats.levels[index].reached <= stats.levels[index - 1].reached)
  assert.deepEqual(fibStats([...frozen].reverse(), hours), stats, 'input order does not matter')
}

console.log('✓ retracement level statistics verified')
