/**
 * Statistical charts (Recharts). Axis typography, grid weights and the
 * colour ramp are transcribed from the design canvas — a chart here has to
 * sit next to a data table without looking like it came from a different
 * product.
 */

import { useMemo, type ReactNode } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Cell,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts'
import type { XAxisTickContentProps } from 'recharts'
import type {
  BreadthTimelinePoint,
  Distribution,
  MarketMapPoint,
  Quadrant,
  RecoveryPathPoint,
  RelativeStrengthSeries,
} from '@contracts/types'
import { INK, QUADRANT_GRID, quadrantMeta, recoveryColor, sectorColor } from '@/design/state'
import { hours, pct, ratio, signed, utcDate, utcTime } from '@/design/format'
import { useI18n } from '@/i18n'
import { bucketLabel, medianPosition, symmetricExtent } from './scales'

const AXIS_TICK = { fill: INK.faint, fontSize: 9.5, fontFamily: 'IBM Plex Mono, monospace' } as const
const AXIS_LINE = { stroke: INK.rule2 } as const

/**
 * A chart is one image to a screen reader, described by the figures it draws.
 * Recharts' own keyboard layer only drives tooltips, which these charts do not
 * have, so it is switched off rather than left as an empty tab stop.
 */
function Figure({ label, height, children }: { label: string; height: number | '100%'; children: ReactNode }) {
  return (
    <div role="img" aria-label={label} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        {children}
      </ResponsiveContainer>
    </div>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Distribution histogram — recovery and crash severity
   ══════════════════════════════════════════════════════════════════════ */

const RECOVERY_RAMP = ['#7A3733', '#8A5030', '#8A6E28', '#256B52', '#43C892']
const CRASH_RAMP = ['#39424E', '#8A6E28', '#8A5030', '#8E3A35']

export function DistributionHistogram({
  distribution,
  kind,
  medianLabel,
  height = 196,
}: {
  distribution: Distribution
  kind: 'recovery' | 'crash'
  medianLabel: string
  height?: number
}) {
  const { tr } = useI18n()
  const ramp = kind === 'recovery' ? RECOVERY_RAMP : CRASH_RAMP
  const buckets = distribution.buckets

  const data = useMemo(
    () => buckets.map((b, i) => ({ i, ...b, label: bucketLabel(b), fill: ramp[i] ?? ramp[ramp.length - 1] })),
    [buckets, ramp],
  )

  /**
   * The median marker sits at its true position INSIDE its bucket, not at the
   * bucket centre — that offset is the whole point of showing it. A numeric
   * x-axis is what makes the fractional placement possible.
   */
  const medianX = medianPosition(buckets, distribution.median)

  return (
    <Figure
      label={`${medianLabel}. ${data.map((b) => `${b.label}: ${b.count}`).join(', ')}`}
      height={height}
    >
      <BarChart accessibilityLayer={false} data={data} margin={{ top: 22, right: 4, bottom: 30, left: 4 }} barCategoryGap={0}>
        <XAxis
          type="number"
          dataKey="i"
          domain={[-0.5, buckets.length - 0.5]}
          ticks={data.map((d) => d.i)}
          axisLine={AXIS_LINE}
          tickLine={false}
          interval={0}
          height={30}
          tick={(props: XAxisTickContentProps) => {
            const d = data[Number(props.payload?.value)]
            if (!d) return <g />
            return (
              <g transform={`translate(${Number(props.x)},${Number(props.y)})`}>
                <text
                  y={12}
                  textAnchor="middle"
                  fill={INK.dim}
                  fontSize={10}
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {d.label}
                </text>
                <text
                  y={26}
                  textAnchor="middle"
                  fill={INK.faint}
                  fontSize={9.5}
                  fontFamily="IBM Plex Mono, monospace"
                >
                  {kind === 'crash' ? tr(d.severity ?? '') : `${d.pct.toFixed(1)}%`}
                </text>
              </g>
            )
          }}
        />
        <YAxis hide domain={[0, 'dataMax']} />
        <ReferenceLine y={0} stroke={INK.rule2} />
        <Bar
          dataKey="count"
          barSize={62}
          isAnimationActive={false}
          label={{
            position: 'top',
            fill: INK.hi,
            fontSize: 12,
            fontWeight: 500,
            fontFamily: 'IBM Plex Mono, monospace',
            offset: 7,
          }}
        >
          {data.map((d) => (
            <Cell key={d.key} fill={d.fill} />
          ))}
        </Bar>
        {medianX !== null ? (
          <ReferenceLine
            x={medianX}
            stroke={INK.amber}
            strokeDasharray="3 2"
            label={{
              value: medianLabel,
              position: 'insideTopLeft',
              fill: INK.amber,
              fontSize: 9.5,
              fontFamily: 'IBM Plex Mono, monospace',
              offset: 6,
            }}
          />
        ) : null}
      </BarChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Breadth timeline — 48h, three series, phase shading
   ══════════════════════════════════════════════════════════════════════ */

const PHASE_TINT: Record<string, string> = {
  LOW_RECOVERY: 'rgba(184,79,73,0.06)',
  ADVANCED_RECOVERY: 'rgba(67,200,146,0.06)',
  DELEVERAGING: 'rgba(184,79,73,0.06)',
  EARLY_RECOVERY: 'rgba(206,122,69,0.05)',
  BROAD_RECOVERY: 'rgba(201,154,58,0.05)',
  ROTATION: 'rgba(67,200,146,0.05)',
  FOMO: 'transparent',
  RISK_OFF: 'rgba(184,79,73,0.06)',
}
const PHASE_SHORT: Record<string, string> = {
  DELEVERAGING: 'LEGACY DRAWDOWN',
  LOW_RECOVERY: 'LOW RECOVERY',
  ADVANCED_RECOVERY: 'ADVANCED RECOVERY',
  EARLY_RECOVERY: 'EARLY REC',
  BROAD_RECOVERY: 'BROAD REC',
  ROTATION: 'ROTATION',
  FOMO: 'FOMO',
  RISK_OFF: 'RISK OFF',
}

export function BreadthTimeline({
  points,
  phases,
  height = 230,
}: {
  points: BreadthTimelinePoint[]
  phases: { regime: string; startedAt: number; endedAt: number | null }[]
  height?: number
}) {
  const { tr, locale } = useI18n()
  const t0 = points[0]?.t ?? 0
  const t1 = points[points.length - 1]?.t ?? 1

  // 6-hourly ticks on the wall clock, not evenly-spaced sample indices.
  const ticks = useMemo(() => {
    const out: number[] = []
    const first = Math.ceil(t0 / 3600_000) * 3600_000
    for (let t = first; t <= t1; t += 3600_000) {
      if (new Date(t).getUTCHours() % 6 === 0) out.push(t)
    }
    return out
  }, [t0, t1])

  const visible = phases.filter((p) => (p.endedAt ?? t1) > t0 && p.startedAt < t1)
  const latest = points.at(-1)

  return (
    <Figure
      label={`${tr('Breadth Timeline · 48h')}. ${tr('NOW')}: > EMA20 ${pct(latest?.aboveEma20Pct, 1)}, > EMA200 ${pct(latest?.aboveEma200Pct, 1)}, ${tr('Recovery')} > 50% ${pct(latest?.recoveryGt50Pct, 1)}`}
      height={height}
    >
      <LineChart accessibilityLayer={false} data={points} margin={{ top: 14, right: 8, bottom: 8, left: 0 }}>
        {visible.map((p) => (
          <ReferenceArea
            key={p.regime + p.startedAt}
            x1={Math.max(t0, p.startedAt)}
            x2={Math.min(t1, p.endedAt ?? t1)}
            fill={PHASE_TINT[p.regime] ?? 'transparent'}
            stroke="none"
            label={{
              value: tr(PHASE_SHORT[p.regime] ?? p.regime),
              position: 'insideTopLeft',
              fill: INK.faint,
              fontSize: 9.5,
              fontFamily: 'IBM Plex Mono, monospace',
              offset: 6,
            }}
          />
        ))}
        {[0, 25, 50, 75, 100].map((v) => (
          <ReferenceLine key={v} y={v} stroke={INK.grid} />
        ))}
        <XAxis
          type="number"
          dataKey="t"
          domain={[t0, t1]}
          ticks={ticks}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={AXIS_TICK}
          tickFormatter={(t: number) => {
            const day = new Date(t)
            if (day.getUTCHours() !== 0) return utcTime(t)
            return locale !== 'en' ? `${day.getUTCMonth() + 1}月${day.getUTCDate()}日` : utcDate(t)
          }}
          height={22}
        />
        <YAxis
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          axisLine={false}
          tickLine={false}
          tick={AXIS_TICK}
          width={34}
          tickFormatter={(v: number) => `${v}%`}
        />
        <Line
          type="monotone"
          dataKey="aboveEma20Pct"
          stroke={INK.ema20}
          strokeWidth={1.4}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="aboveEma200Pct"
          stroke={INK.ema200}
          strokeWidth={1.4}
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="recoveryGt50Pct"
          stroke={INK.up}
          strokeWidth={1.4}
          dot={false}
          isAnimationActive={false}
        />
        <ReferenceLine
          x={t1}
          stroke={INK.amber}
          label={{
            value: tr('NOW'),
            position: 'insideTopRight',
            fill: INK.amber,
            fontSize: 9.5,
            fontFamily: 'IBM Plex Mono, monospace',
          }}
        />
      </LineChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Relative strength — everything normalised to 100 at the crash low
   ══════════════════════════════════════════════════════════════════════ */

export const RS_COLORS = { btc: '#B8925A', eth: '#7A6FA8', sector: '#5B6470' } as const

export function RelativeStrengthChart({
  series,
  symbolColor,
  height = 112,
  showAxis = true,
}: {
  series: RelativeStrengthSeries
  symbolColor: string
  height?: number
  showAxis?: boolean
}) {
  const { tr } = useI18n()
  const data = useMemo(
    () =>
      series.t.map((t, i) => ({
        t,
        symbol: series.symbol[i],
        btc: series.btc[i],
        eth: series.eth[i],
        sector: series.sectorMedian[i],
      })),
    [series],
  )
  // A null is an unmeasured bar: it leaves a gap in its line and must not drag
  // the axis to zero.
  const all = [...series.symbol, ...series.btc, ...series.eth, ...series.sectorMedian, 100]
    .filter((value): value is number => value !== null)
  const lo = Math.min(...all) - 2
  const hi = Math.max(...all) + 2

  return (
    <Figure
      label={`${tr('Relative Strength · from crash low = 100')}: ${ratio(series.symbol.at(-1), 1)}, BTC ${ratio(series.btc.at(-1), 1)}, ETH ${ratio(series.eth.at(-1), 1)}, ${tr('Sector')} ${ratio(series.sectorMedian.at(-1), 1)}`}
      height={height}
    >
      <LineChart accessibilityLayer={false} data={data} margin={{ top: 8, right: 6, bottom: 4, left: 0 }}>
        <ReferenceLine y={100} stroke="#3A434F" strokeDasharray="3 3" />
        <XAxis type="number" dataKey="t" domain={['dataMin', 'dataMax']} hide />
        <YAxis
          domain={[lo, hi]}
          axisLine={false}
          tickLine={false}
          tick={showAxis ? { ...AXIS_TICK, fontSize: 9.5 } : false}
          width={showAxis ? 30 : 4}
          tickFormatter={(v: number) => v.toFixed(0)}
        />
        <Line dataKey="sector" stroke={RS_COLORS.sector} strokeWidth={1.3} dot={false} isAnimationActive={false} />
        <Line dataKey="eth" stroke={RS_COLORS.eth} strokeWidth={1.3} dot={false} isAnimationActive={false} />
        <Line dataKey="btc" stroke={RS_COLORS.btc} strokeWidth={1.3} dot={false} isAnimationActive={false} />
        <Line dataKey="symbol" stroke={symbolColor} strokeWidth={2} dot={false} isAnimationActive={false} />
      </LineChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Recovery path — speed, not just the final percentage
   ══════════════════════════════════════════════════════════════════════ */

export function RecoveryPathChart({
  path,
  milestones,
  recoveryPct,
  height = 112,
}: {
  path: RecoveryPathPoint[]
  milestones: { level: 25 | 50 | 80 | 100; hours: number | null }[]
  recoveryPct: number
  height?: number
}) {
  const { tr } = useI18n()
  const color = recoveryColor(recoveryPct)
  const peak = Math.max(115, ...path.map((p) => p.recoveryPct)) + 6
  const maxH = path.length ? path[path.length - 1].hoursSinceLow : 24
  const ticks = [0, 6, 12, 18, 24].filter((h) => h <= maxH)

  return (
    <Figure
      label={`${tr('Recovery Path')}: ${pct(recoveryPct)}. ${milestones.map((m) => `T${m.level} ${hours(m.hours)}`).join(', ')}`}
      height={height}
    >
      <AreaChart accessibilityLayer={false} data={path} margin={{ top: 8, right: 8, bottom: 2, left: 0 }}>
        <defs>
          <linearGradient id="ari-recovery-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.16} />
            <stop offset="100%" stopColor={color} stopOpacity={0.02} />
          </linearGradient>
        </defs>
        {([100, 80, 50, 25] as const).map((v) => (
          <ReferenceLine
            key={v}
            y={v}
            stroke={v === 100 ? '#3A434F' : INK.rule}
            strokeDasharray="2 3"
            label={{
              value: `R${v}`,
              position: 'left',
              fill: recoveryPct >= v ? INK.dim : INK.off,
              fontSize: 9.5,
              fontFamily: 'IBM Plex Mono, monospace',
            }}
          />
        ))}
        <XAxis
          type="number"
          dataKey="hoursSinceLow"
          domain={[0, maxH]}
          ticks={ticks}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={{ ...AXIS_TICK, fontSize: 9.5 }}
          tickFormatter={(h: number) => `${h}h`}
          height={18}
        />
        <YAxis domain={[0, peak]} hide width={26} />
        <Area
          type="monotone"
          dataKey="recoveryPct"
          stroke={color}
          strokeWidth={1.8}
          fill="url(#ari-recovery-fill)"
          isAnimationActive={false}
        />
        {milestones
          .filter((m) => m.hours !== null)
          .map((m) => (
            <ReferenceDot
              key={m.level}
              x={m.hours as number}
              y={m.level}
              r={3}
              fill="#080A0D"
              stroke={recoveryColor(m.level)}
              strokeWidth={1.5}
              label={{
                value: `T${m.level}`,
                position: 'top',
                fill: recoveryColor(m.level),
                fontSize: 9.5,
                fontFamily: 'IBM Plex Mono, monospace',
              }}
            />
          ))}
      </AreaChart>
    </Figure>
  )
}

/* ══════════════════════════════════════════════════════════════════════
   Market map — recovery percentile × 1h price change vs the event median
   ══════════════════════════════════════════════════════════════════════ */

interface BubbleDatum extends MarketMapPoint {
  y: number
  fill: string
  selected: boolean
  labelled: boolean
}

/** `right` and `up` place the area. The y scale follows the data. */
const QUADRANT_AREA: Partial<Record<Quadrant, { right: boolean; up: boolean; fill: string; ink: string }>> = {
  HIGH_RECOVERY_1H_ABOVE: { right: true, up: true, fill: 'rgba(67,200,146,0.030)', ink: '#3F9474' },
  LOW_RECOVERY_1H_ABOVE: { right: false, up: true, fill: 'rgba(91,147,196,0.028)', ink: '#5B86A8' },
  HIGH_RECOVERY_1H_BELOW: { right: true, up: false, fill: 'rgba(201,154,58,0.022)', ink: '#9A7D3C' },
  LOW_RECOVERY_1H_BELOW: { right: false, up: false, fill: 'rgba(184,79,73,0.028)', ink: '#B56A64' },
}

export function MarketMapScatter({
  points,
  selected,
  colorBy,
  onSelect,
}: {
  points: MarketMapPoint[]
  selected: string | null
  colorBy: 'EMA State' | 'Sector'
  onSelect: (symbol: string) => void
}) {
  const { t, tr } = useI18n()
  const emaInk: Record<string, string> = {
    LEADER: '#5FE2B0',
    TREND_RECOVERED: '#3EB88C',
    HOLDING_EMA200: '#579E87',
    RECLAIM: '#74ADDA',
    TESTING_EMA200: '#D2AB4E',
    EMA200_REJECTED: '#DC8A55',
    BOUNCE: '#8A94A2',
    BROKEN: '#D2665F',
  }

  const data: BubbleDatum[] = useMemo(
    () =>
      // A symbol without a 1h reading has no position. The page counts it instead.
      points.flatMap((p) => p.y === null ? [] : [{
        ...p,
        y: p.y,
        fill: colorBy === 'Sector' ? sectorColor(p.sector) : (emaInk[p.emaState] ?? '#8A94A2'),
        selected: p.symbol === selected,
        labelled: (p.size ?? 0) >= 150e6 || p.symbol === selected,
      }]),
    // emaInk is a module-stable literal.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [points, colorBy, selected],
  )

  const maxSize = Math.max(...data.map((p) => p.size ?? 0), 1)
  const chosen = data.find((p) => p.symbol === selected)
  const extent = symmetricExtent(data.map((p) => p.y))
  const areas = QUADRANT_GRID.flatMap((q) => {
    const area = QUADRANT_AREA[q]
    return area ? [{ q, ...area }] : []
  })

  return (
    <Figure
      label={`${t('map.crossSection')}: ${data.length}. ${chosen ? `${tr('Selected')} ${chosen.symbol}, P${chosen.x.toFixed(0)}, ${signed(chosen.y, 2, 'pp')}` : ''}`}
      height="100%"
    >
      <ScatterChart accessibilityLayer={false} margin={{ top: 22, right: 24, bottom: 34, left: 8 }}>
        {areas.map(({ q, right, up, fill }) => (
          <ReferenceArea
            key={q}
            x1={right ? 50 : 0}
            x2={right ? 100 : 50}
            y1={up ? 0 : -extent}
            y2={up ? extent : 0}
            fill={fill}
            stroke="none"
          />
        ))}
        {[0, 25, 75, 100].map((x) => (
          <ReferenceLine key={`x${x}`} x={x} stroke="#151A20" />
        ))}
        {[-extent, -extent / 2, extent / 2, extent].map((y) => (
          <ReferenceLine key={`y${y}`} y={y} stroke="#151A20" />
        ))}
        <ReferenceLine x={50} stroke="#39424E" />
        <ReferenceLine y={0} stroke="#39424E" />
        {areas.map(({ q, right, up, ink }) => (
          <ReferenceDot
            key={`lbl-${q}`}
            x={right ? 98 : 2}
            y={(up ? 0.92 : -0.92) * extent}
            r={0}
            label={{
              value: tr(quadrantMeta(q).label),
              position: right ? 'left' : 'right',
              fill: ink,
              fontSize: 10,
              fontWeight: 500,
              letterSpacing: '0.06em',
              fontFamily: 'IBM Plex Mono, monospace',
            }}
          />
        ))}
        <XAxis
          type="number"
          dataKey="x"
          domain={[0, 100]}
          ticks={[0, 25, 50, 75, 100]}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={AXIS_TICK}
          tickFormatter={(v: number) => `P${v}`}
          height={34}
          label={{
            value: t('map.axisRecovery'),
            position: 'insideBottom',
            offset: -18,
            fill: INK.dim,
            fontSize: 10,
            letterSpacing: '0.12em',
            fontFamily: 'IBM Plex Sans, sans-serif',
          }}
        />
        <YAxis
          type="number"
          dataKey="y"
          domain={[-extent, extent]}
          ticks={[-extent, -extent / 2, 0, extent / 2, extent]}
          axisLine={AXIS_LINE}
          tickLine={false}
          tick={AXIS_TICK}
          tickFormatter={(v: number) => signed(v, Number.isInteger(extent / 2) ? 0 : 1)}
          width={44}
          label={{
            value: t('map.axisMomentum'),
            angle: -90,
            position: 'insideLeft',
            fill: INK.dim,
            fontSize: 10,
            letterSpacing: '0.12em',
            fontFamily: 'IBM Plex Sans, sans-serif',
            style: { textAnchor: 'middle' },
          }}
        />
        <ZAxis type="number" dataKey="size" range={[60, 900]} domain={[0, maxSize]} />
        <Scatter
          data={data}
          isAnimationActive={false}
          shape={(props: unknown) => {
            const p = props as { cx: number; cy: number; payload: BubbleDatum; size?: number }
            const d = p.payload
            const r = 5 + Math.sqrt((d.size ?? 0) / maxSize) * 15
            return (
              <g className="dot" onClick={() => onSelect(d.symbol)}>
                <circle
                  cx={p.cx}
                  cy={p.cy}
                  r={r}
                  fill={d.fill + (d.selected ? 'E6' : '55')}
                  stroke={d.selected ? INK.hi : d.fill}
                  strokeWidth={d.selected ? 1.8 : 1}
                />
                <text
                  x={p.cx}
                  y={p.cy - r - 5}
                  textAnchor="middle"
                  fill={d.selected ? INK.hi : INK.dim}
                  fontSize={d.selected ? 11 : 9.5}
                  fontFamily="IBM Plex Mono, monospace"
                  opacity={d.labelled ? 1 : 0.75}
                  pointerEvents="none"
                >
                  {d.base}
                </text>
              </g>
            )
          }}
        />
      </ScatterChart>
    </Figure>
  )
}
