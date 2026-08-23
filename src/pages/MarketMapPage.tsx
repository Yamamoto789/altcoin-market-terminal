/**
 * Market Map — the cross-section in one view.
 * X recovery percentile · Y deleveraging alpha · size 24h notional ·
 * colour EMA state or sector. A bubble opens the same inspection path a
 * table row does.
 */

import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, ErrorBanner, Label, Panel } from '@/components/primitives'
import { MarketMapScatter } from '@/components/charts/Statistical'
import { useActiveEvent, useMarketMap, useWatchlist } from '@/data/hooks'
import {
  INK,
  QUADRANT_GRID,
  SECTORS,
  emaClass,
  emaShort,
  quadrantMeta,
  recoveryColor,
  sectorColor,
} from '@/design/state'
import { DASH, notional, pct, percentile, signedPct, utcTime } from '@/design/format'
import type { EmaState, MarketMapPoint, Quadrant, Sector } from '@contracts/types'

const EMA_ORDER: EmaState[] = [
  'LEADER',
  'TREND_RECOVERED',
  'HOLDING_EMA200',
  'RECLAIM',
  'TESTING_EMA200',
  'EMA200_REJECTED',
  'BOUNCE',
  'BROKEN',
]
const EMA_INK: Record<EmaState, string> = {
  LEADER: '#5FE2B0',
  TREND_RECOVERED: '#3EB88C',
  HOLDING_EMA200: '#579E87',
  RECLAIM: '#74ADDA',
  TESTING_EMA200: '#D2AB4E',
  EMA200_REJECTED: '#DC8A55',
  BOUNCE: '#8A94A2',
  BROKEN: '#D2665F',
}

function QuadrantGrid({
  quadrants,
}: {
  quadrants: { quadrant: Quadrant; count: number; medianRecoveryPct: number; medianAlphaPct: number }[]
}) {
  const byKey = new Map(quadrants.map((q) => [q.quadrant, q]))
  return (
    <div className="grid grid-cols-2 gap-px border-b border-rule bg-rule">
      {QUADRANT_GRID.map((key) => {
        const q = byKey.get(key)
        const meta = quadrantMeta(key)
        return (
          <div
            key={key}
            className="flex flex-col gap-2 bg-panel px-3 py-[11px]"
            style={{ borderTop: `2px solid ${meta.color}` }}
          >
            <div className="flex items-baseline justify-between">
              <span
                className="n text-[10px] tracking-[0.1em]"
                style={{ color: meta.color }}
              >
                {meta.label}
              </span>
              <span className="n text-[16px] text-ink-hi">{q?.count ?? 0}</span>
            </div>
            <div className="font-sans text-[9.5px] leading-[1.4] text-ink-3">{meta.blurb}</div>
            <div className="flex gap-3">
              <div>
                <Label style={{ fontSize: 8 }}>Med rec</Label>
                <div className="n mt-[3px] text-[11px] text-ink">
                  {q && q.count ? pct(q.medianRecoveryPct) : DASH}
                </div>
              </div>
              <div>
                <Label style={{ fontSize: 8 }}>Med alpha</Label>
                <div
                  className="n mt-[3px] text-[11px]"
                  style={{
                    color: (q?.medianAlphaPct ?? 0) > 0 ? INK.up : INK.down,
                  }}
                >
                  {q && q.count ? signedPct(q.medianAlphaPct) : DASH}
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function SelectedCard({
  point,
  onOpen,
  onWatch,
  watched,
}: {
  point: MarketMapPoint
  onOpen: () => void
  onWatch: () => void
  watched: boolean
}) {
  const rows = [
    { k: 'Recovery percentile', v: percentile(point.x), c: INK.hi },
    {
      k: 'Recovery ratio',
      v: pct(point.recoveryPct),
      c: recoveryColor(point.recoveryPct),
    },
    { k: 'Deleveraging alpha', v: signedPct(point.y), c: point.y > 0 ? INK.up : INK.down },
    { k: 'Sector', v: point.sector, c: sectorColor(point.sector) },
    { k: '24h notional', v: notional(point.size), c: INK.base },
    { k: 'Quadrant', v: quadrantMeta(point.quadrant).label, c: INK.hi },
  ]
  return (
    <>
      <div className="ph">
        <span className="pt">Selected</span>
        <span className="n text-[9.5px] text-ink-3">{quadrantMeta(point.quadrant).label}</span>
      </div>
      <div className="border-b border-rule p-3">
        <div className="flex items-baseline justify-between">
          <span className="n text-[18px] font-semibold text-ink-hi">{point.symbol}</span>
          <Badge variant={emaClass(point.emaState)} style={{ fontSize: 10, padding: '4px 6px' }}>
            {emaShort(point.emaState)}
          </Badge>
        </div>
        <div className="mt-[7px] flex items-baseline gap-[10px]">
          <span className="n text-[10px] text-ink-3">{point.sector}</span>
          <span className="n text-[10px] text-ink-3">24h notional {notional(point.size)}</span>
        </div>
      </div>
      {rows.map((r) => (
        <div className="mr border-b border-[#0F1318]" key={r.k}>
          <span className="mk">{r.k}</span>
          <span className="mv" style={{ color: r.c }}>
            {r.v}
          </span>
        </div>
      ))}
      <div className="flex gap-[7px] border-b border-rule p-3">
        <button type="button" className="btn pri flex-1" onClick={onOpen}>
          Open Symbol Detail
        </button>
        <button type="button" className="btn w-[74px]" onClick={onWatch}>
          {watched ? '✓ Watch' : '+ Watch'}
        </button>
      </div>
    </>
  )
}

export default function MarketMapPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const { data: event } = useActiveEvent()
  const { symbols: watchlist, toggle: toggleWatch } = useWatchlist()
  const [colorBy, setColorBy] = useState<'EMA State' | 'Sector'>('EMA State')

  const sector = (params.get('sector') as Sector | 'All') ?? 'All'
  const selected = params.get('symbol')
  const { data, snapshot, loading, error } = useMarketMap(event?.id, sector)

  const points = data?.points ?? []
  const point = points.find((p) => p.symbol === selected) ?? points[0] ?? null

  const patch = (next: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const p = new URLSearchParams(prev)
        for (const [k, v] of Object.entries(next)) {
          if (v === null || v === '') p.delete(k)
          else p.set(k, v)
        }
        return p
      },
      { replace: true },
    )

  const emaCounts = points.reduce<Partial<Record<EmaState, number>>>((acc, p) => {
    acc[p.emaState] = (acc[p.emaState] ?? 0) + 1
    return acc
  }, {})

  return (
    <AppShell
      module="Market Map"
      watchCount={watchlist.length}
      navFooter={
        <div className="border-t border-rule px-3 py-[10px]">
          <Label className="mb-2 block">Bubble Size</Label>
          <svg width={150} height={52} className="block">
            <circle cx={14} cy={26} r={6} fill="none" stroke={INK.faint} />
            <circle cx={46} cy={26} r={11} fill="none" stroke={INK.faint} />
            <circle cx={88} cy={26} r={17} fill="none" stroke={INK.faint} />
            {[
              { x: 14, k: '50M' },
              { x: 46, k: '250M' },
              { x: 88, k: '900M' },
            ].map((t) => (
              <text
                key={t.k}
                x={t.x}
                y={48}
                textAnchor="middle"
                fill={INK.faint}
                fontSize={8.5}
                fontFamily="IBM Plex Mono, monospace"
              >
                {t.k}
              </text>
            ))}
          </svg>
          <Label className="mt-[10px] block">24h notional</Label>
        </div>
      }
      status={[
        { key: 'Event', value: event?.id ?? DASH },
        { key: 'Plotted', value: `${points.length} / ${event?.universeSize ?? 0}` },
        { key: 'Filter', value: 'liquidity ≥ $40M' },
        { key: 'Last calc', value: snapshot ? `${utcTime(snapshot.computedAt)}:00 UTC` : DASH },
      ]}
      keys={[
        { key: 'Click', action: 'Inspect' },
        { key: '↵', action: 'Symbol detail' },
        { key: 'C', action: 'Colour mode' },
      ]}
    >
      {error ? <ErrorBanner title="Market map could not be computed" detail={error.message} /> : null}

      <div className="flex min-h-0 flex-1">
        <Panel
          title="Recovery × Alpha Cross-Section"
          note={`${points.length} symbols · liquidity ≥ $40M`}
          className="min-w-0 flex-1 border-r border-rule-2"
        >
          <div className="flex h-[38px] shrink-0 items-center gap-[10px] border-b border-rule bg-[#0D1015] px-3">
            <Label>Colour by</Label>
            <div className="flex gap-1">
              {(['EMA State', 'Sector'] as const).map((m) => (
                <Chip key={m} active={colorBy === m} onClick={() => setColorBy(m)}>
                  {m}
                </Chip>
              ))}
            </div>
            <div className="h-4 w-px bg-rule-2" />
            <Label>Sector</Label>
            <div className="flex gap-1">
              {SECTORS.map((s) => (
                <Chip
                  key={s}
                  active={sector === s}
                  onClick={() => patch({ sector: s === 'All' ? null : s })}
                >
                  {s}
                </Chip>
              ))}
            </div>
            <div className="flex-1" />
            <span className="n text-[10px] text-ink-3">
              X recovery percentile · Y deleveraging alpha · size 24h notional
            </span>
          </div>
          <div className="min-h-0 flex-1 px-3 pb-2">
            {loading ? (
              <div className="flex h-full items-center justify-center">
                <span className="n text-[10.5px] text-ink-3">Plotting cross-section…</span>
              </div>
            ) : (
              <MarketMapScatter
                points={points}
                selected={point?.symbol ?? null}
                colorBy={colorBy}
                onSelect={(symbol) => patch({ symbol })}
              />
            )}
          </div>
        </Panel>

        <div className="flex w-[400px] shrink-0 flex-col overflow-hidden bg-panel">
          <div className="ph">
            <span className="pt">Quadrant Breakdown</span>
            <span className="n text-[9.5px] text-ink-3">{points.length} symbols</span>
          </div>
          {data ? <QuadrantGrid quadrants={data.quadrants} /> : null}

          {point ? (
            <SelectedCard
              point={point}
              watched={watchlist.includes(point.symbol)}
              onWatch={() => toggleWatch(point.symbol)}
              onOpen={() => navigate(`/symbol/${point.symbol}?from=map`)}
            />
          ) : null}

          <div className="ph">
            <span className="pt">EMA State Legend</span>
          </div>
          <div className="flex flex-col overflow-auto px-3 py-[9px]">
            {EMA_ORDER.map((s) => (
              <div key={s} className="flex h-6 items-center gap-[9px]">
                <span
                  className="block h-[9px] w-[9px] shrink-0 rounded-full"
                  style={{ background: EMA_INK[s] }}
                />
                <span className="n flex-1 text-[10px] text-ink-2">{s}</span>
                <span className="n text-[10px] text-ink-3">{emaCounts[s] ?? 0}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </AppShell>
  )
}
