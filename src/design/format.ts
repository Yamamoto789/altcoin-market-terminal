/**
 * Numeric formatting — the rules on the Design System artboard, in one place.
 *
 * Every number the UI renders passes through here. Nothing formats inline:
 * a stray `.toFixed(2)` in a component is how a table stops scanning
 * vertically. The backend sends raw numbers; presentation lives here.
 */

/** U+2212 MINUS SIGN. A hyphen is not a minus and does not align. */
const MINUS = '−'
export const DASH = '—'

/** Decimals scale with magnitude — see BACKEND_CONTRACT §0. */
export function price(p: number | null | undefined): string {
  if (p === null || p === undefined || !Number.isFinite(p)) return DASH
  const a = Math.abs(p)
  if (a >= 100) return p.toFixed(2)
  if (a >= 10) return p.toFixed(3)
  if (a >= 0.1) return p.toFixed(4)
  if (a >= 0.01) return p.toFixed(5)
  if (a >= 0.0001) return p.toFixed(6)
  return p.toFixed(8)
}

/** Signed value with an explicit + / U+2212 and a fixed suffix. */
export function signed(v: number | null | undefined, dp = 1, suffix = ''): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH
  const sign = v > 0 ? '+' : v < 0 ? MINUS : ''
  return sign + Math.abs(v).toFixed(dp) + suffix
}

/** Unsigned percent, e.g. a recovery ratio. */
export function pct(v: number | null | undefined, dp = 0): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH
  return (v < 0 ? MINUS + Math.abs(v).toFixed(dp) : v.toFixed(dp)) + '%'
}

export function signedPct(v: number | null | undefined, dp = 1): string {
  return signed(v, dp, '%')
}

/** Z-score: one decimal and a sigma. */
export function sigma(v: number | null | undefined, dp = 1): string {
  return signed(v, dp, 'σ')
}

/** Duration in hours. `null` means the milestone was never reached. */
export function hours(h: number | null | undefined): string {
  if (h === null || h === undefined || !Number.isFinite(h)) return DASH
  return h.toFixed(1) + 'h'
}

/** 0..1 ratio rendered at two decimals. */
export function ratio(v: number | null | undefined, dp = 2): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH
  return v < 0 ? MINUS + Math.abs(v).toFixed(dp) : v.toFixed(dp)
}

/** Percentile is 0..100 with one decimal — never suffixed with %. */
export function percentile(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH
  return v.toFixed(1)
}

/** Taker buy ratio arrives 0..1, displays as a whole percent. */
export function takerPct(v: number | null | undefined): string {
  if (v === null || v === undefined || !Number.isFinite(v)) return DASH
  return Math.round(v * 100) + '%'
}

/** Notional. Only ever abbreviated because it is not compared row-to-row. */
export function notional(usd: number | null | undefined): string {
  if (usd === null || usd === undefined || !Number.isFinite(usd)) return DASH
  const a = Math.abs(usd)
  if (a >= 1e9) return '$' + (usd / 1e9).toFixed(1) + 'B'
  if (a >= 1e6) return '$' + Math.round(usd / 1e6) + 'M'
  if (a >= 1e3) return '$' + Math.round(usd / 1e3) + 'K'
  return '$' + Math.round(usd)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const p2 = (v: number) => (v < 10 ? '0' : '') + v

/** All times are UTC, 24h. Seconds only on the live clock. */
export function utcTime(ts: number): string {
  const d = new Date(ts)
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`
}

/** Compact two-leg funding schedule; complete UTC detail stays in the cell title. */
export function compactFundingTimes(first: number | null | undefined, second: number | null | undefined): string {
  const a = first == null ? null : utcTime(first)
  const b = second == null ? null : utcTime(second)
  if (a === null && b === null) return DASH
  if (a === null) return b!
  if (b === null || a === b) return a
  return `${a}·${b}`
}

export function utcDateTime(ts: number): string {
  const d = new Date(ts)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`
}

export function utcClock(ts: number): string {
  const d = new Date(ts)
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${p2(d.getUTCHours())}:${p2(
    d.getUTCMinutes(),
  )}:${p2(d.getUTCSeconds())} UTC`
}

export function utcDate(ts: number): string {
  const d = new Date(ts)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`
}

export function utcStamp(ts: number): string {
  const d = new Date(ts)
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`
}

/** Elapsed time as `25h 32m`, or `6h 52m`. */
export function duration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return DASH
  const totalMin = Math.floor(ms / 60000)
  const h = Math.floor(totalMin / 60)
  const m = totalMin % 60
  return h > 0 ? `${h}h ${p2(m)}m` : `${m}m`
}

/** Percentage-point delta, for breadth. */
export function deltaPp(v: number | null | undefined): string {
  return signed(v, 1, 'pp')
}
