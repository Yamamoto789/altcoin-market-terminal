/**
 * Arbitrage — reserved. Navigation, sub-tabs and the field contract exist;
 * the engine does not.
 *
 * The repository is called for real: `queryArbitrage` rejects with
 * NOT_IMPLEMENTED today, and this page renders that honestly. The table below
 * is a LAYOUT SPECIMEN, hatched and labelled as such — it is column structure
 * for the backend to fill, never presented as data.
 *
 * Deliberately NOT wired into the rotation model: dislocation alpha is priced
 * from venue microstructure, not from the deleveraging event.
 */

import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Label, Panel, StatCell } from '@/components/primitives'
import { useRepository } from '@/data/repository'
import { useWatchlist } from '@/data/hooks'
import { INK } from '@/design/state'
import type { ArbitrageKind } from '@contracts/types'

const TABS: { slug: string; kind: ArbitrageKind; label: string }[] = [
  { slug: 'cross-exchange', kind: 'CROSS_EXCHANGE', label: 'Cross Exchange' },
  { slug: 'funding', kind: 'FUNDING', label: 'Funding' },
  { slug: 'basis', kind: 'BASIS', label: 'Basis' },
]

interface TabSpec {
  note: string
  warn: string
  refresh: string
  transport: string
  columns: { key: string; width: number; align?: 'l' }[]
  /** Illustrative rows, matching the design canvas. Never presented as data. */
  sample: string[][]
  fields: { k: string; t: string; d: string }[]
}

const SPECS: Record<string, TabSpec> = {
  'cross-exchange': {
    note: 'venue price dislocation · 3 venues',
    warn: 'Spread alone is not edge. Net edge = gross spread − taker fees on both legs − expected slippage at size − funding drift over the expected convergence window. The table must never rank on gross spread.',
    refresh: '1s book top · 5s recompute',
    transport: 'WebSocket bookTicker per venue',
    columns: [
      { key: 'Symbol', width: 92, align: 'l' },
      { key: 'Binance', width: 92 },
      { key: 'OKX', width: 92 },
      { key: 'Bybit', width: 92 },
      { key: 'Spread', width: 78 },
      { key: 'Spread Z', width: 76 },
      { key: 'Gross', width: 72 },
      { key: 'Fees', width: 68 },
      { key: 'Slip', width: 68 },
      { key: 'Net Edge', width: 84 },
      { key: 'Liquidity', width: 84 },
      { key: 'Conv P', width: 68 },
      { key: 'Risk', width: 68 },
    ],
    sample: [
      ['ACE', '0.3012', '0.3028', '0.3019', '+0.53%', '+2.8σ', '0.53%', '0.10%', '0.08%', '+0.35%', '$184M', '0.78', 'MED'],
      ['NEIRO', '0.001284', '0.001281', '0.001287', '−0.23%', '−1.4σ', '0.23%', '0.10%', '0.11%', '+0.02%', '$232M', '0.61', 'HIGH'],
      ['SUI', '3.4120', '3.4139', '3.4126', '+0.06%', '+0.4σ', '0.06%', '0.10%', '0.03%', '−0.07%', '$940M', '0.88', 'LOW'],
      ['WIF', '1.8420', '1.8462', '1.8433', '+0.23%', '+1.6σ', '0.23%', '0.10%', '0.06%', '+0.07%', '$512M', '0.74', 'MED'],
      ['STRK', '0.3128', '0.3149', '0.3134', '+0.67%', '+3.1σ', '0.67%', '0.10%', '0.19%', '+0.38%', '$96M', '0.52', 'HIGH'],
      ['TAO', '342.70', '342.94', '342.81', '+0.07%', '+0.5σ', '0.07%', '0.10%', '0.04%', '−0.07%', '$410M', '0.85', 'LOW'],
    ],
    fields: [
      { k: 'venuePrices', t: 'Record<Venue, number>', d: 'Mid or best bid/ask per venue, same timestamp' },
      { k: 'venueTimestamps', t: 'Record<Venue, number>', d: 'Per-venue epoch ms — required to reject stale legs' },
      { k: 'spreadPct', t: 'number', d: 'Signed, relative to the reference venue' },
      { k: 'spreadZ', t: 'number', d: 'Z-score over a rolling window' },
      { k: 'grossEdgePct', t: 'number', d: 'Spread before any cost' },
      { k: 'takerFeePct', t: 'number', d: 'Both legs at the account fee tier' },
      { k: 'expectedSlippagePct', t: 'number', d: 'Modelled from book depth at target notional' },
      { k: 'netEdgePct', t: 'number', d: 'gross − fees − slippage. The only sortable edge column' },
      { k: 'convergenceProb', t: 'number', d: '0–1, empirical spread mean reversion' },
      { k: 'riskClass', t: "'LOW'|'MED'|'HIGH'", d: 'Depth, staleness, withdrawal state' },
    ],
  },
  funding: {
    note: 'perpetual funding differential · 8h settlement',
    warn: 'Funding edge is only realisable if both legs stay open across settlement. Time-to-next-funding must be shown per venue — venues do not settle on the same clock, and a mismatch turns carry into directional risk.',
    refresh: '30s snapshot · countdown 1s',
    transport: 'REST premiumIndex + fundingRate history',
    columns: [
      { key: 'Symbol', width: 96, align: 'l' },
      { key: 'Binance', width: 96 },
      { key: 'OKX', width: 96 },
      { key: 'Bybit', width: 96 },
      { key: 'Edge', width: 88 },
      { key: 'Edge Z', width: 80 },
      { key: 'Next', width: 92 },
      { key: '8h Carry', width: 88 },
      { key: 'Annualised', width: 96 },
      { key: 'OI Skew', width: 88 },
      { key: 'Risk', width: 72 },
    ],
    sample: [
      ['ACE', '+0.112%', '−0.018%', '+0.041%', '0.130%', '+2.6σ', '02:00:00', '0.130%', '142.4%', '+0.34', 'MED'],
      ['NEIRO', '+0.086%', '+0.012%', '+0.058%', '0.074%', '+1.8σ', '02:00:00', '0.074%', '81.0%', '+0.28', 'MED'],
      ['WIF', '+0.041%', '+0.009%', '+0.022%', '0.032%', '+0.9σ', '02:00:00', '0.032%', '35.0%', '+0.11', 'LOW'],
      ['TIA', '−0.064%', '−0.011%', '−0.048%', '0.053%', '+1.4σ', '02:00:00', '0.053%', '58.0%', '−0.22', 'MED'],
      ['ZK', '−0.118%', '−0.024%', '−0.091%', '0.094%', '+2.2σ', '02:00:00', '0.094%', '102.9%', '−0.41', 'HIGH'],
      ['SUI', '+0.014%', '+0.010%', '+0.011%', '0.004%', '+0.1σ', '02:00:00', '0.004%', '4.4%', '+0.03', 'LOW'],
    ],
    fields: [
      { k: 'fundingByVenue', t: 'Record<Venue, number>', d: 'Current rate, decimal per interval' },
      { k: 'intervalHoursByVenue', t: 'Record<Venue, number>', d: '8 on Binance, may differ elsewhere — never assume' },
      { k: 'nextFundingAtByVenue', t: 'Record<Venue, number>', d: 'Epoch ms per venue' },
      { k: 'fundingEdgePct', t: 'number', d: 'abs(long-leg funding − short-leg funding)' },
      { k: 'fundingEdgeZ', t: 'number', d: 'Z-score over a 30d rolling window' },
      { k: 'carry8hPct', t: 'number', d: 'Edge realised over one settlement' },
      { k: 'annualisedPct', t: 'number', d: 'Compounded, assumes the position is held' },
      { k: 'openInterestSkew', t: 'number', d: '−1..1 long/short OI imbalance' },
    ],
  },
  basis: {
    note: 'spot vs perp vs quarterly',
    warn: 'Basis is a term-structure trade, not a spread trade. Days to expiry drives the annualised number — surface both the raw basis and the annualised carry, and mark the roll date.',
    refresh: '5s spot/perp · 60s quarterly',
    transport: 'WebSocket ticker + delivery contract REST',
    columns: [
      { key: 'Symbol', width: 96, align: 'l' },
      { key: 'Spot', width: 100 },
      { key: 'Perp', width: 100 },
      { key: 'Basis', width: 88 },
      { key: 'Basis Z', width: 84 },
      { key: 'Quarterly', width: 104 },
      { key: 'Q Basis', width: 92 },
      { key: 'Annualised', width: 100 },
      { key: 'DTE', width: 72 },
      { key: 'Liquidity', width: 96 },
      { key: 'Risk', width: 76 },
    ],
    sample: [
      ['ACE', '0.3006', '0.3012', '+0.20%', '+1.9σ', '0.3068', '+2.06%', '+18.4%', '41d', '$184M', 'MED'],
      ['SUI', '3.4098', '3.4120', '+0.06%', '+0.6σ', '3.4602', '+1.48%', '+13.2%', '41d', '$940M', 'LOW'],
      ['TAO', '342.52', '342.70', '+0.05%', '+0.4σ', '347.31', '+1.40%', '+12.5%', '41d', '$410M', 'LOW'],
      ['WIF', '1.8398', '1.8420', '+0.12%', '+1.1σ', '1.8724', '+1.77%', '+15.8%', '41d', '$512M', 'MED'],
      ['TIA', '5.1342', '5.1280', '−0.12%', '−1.3σ', '5.1096', '−0.48%', '−4.3%', '41d', '$268M', 'HIGH'],
      ['ZK', '0.12854', '0.12840', '−0.11%', '−1.2σ', '0.12782', '−0.56%', '−5.0%', '41d', '$84M', 'HIGH'],
    ],
    fields: [
      { k: 'spotPrice', t: 'number', d: 'Spot mark from the same venue' },
      { k: 'perpPrice', t: 'number', d: 'Perpetual mark price' },
      { k: 'basisPct', t: 'number', d: '(perp − spot) / spot' },
      { k: 'basisZ', t: 'number', d: 'Z-score over a rolling window' },
      { k: 'quarterlyPrice', t: 'number | null', d: 'null when no delivery contract is listed' },
      { k: 'quarterlyBasisPct', t: 'number | null', d: '(quarterly − spot) / spot' },
      { k: 'annualisedPct', t: 'number | null', d: 'Annualised by days to expiry' },
      { k: 'daysToExpiry', t: 'number | null', d: 'Drives the annualised figure' },
    ],
  },
}

const ROADMAP = [
  {
    k: 'RELATIVE VALUE',
    status: 'DESIGN',
    cls: 'b-build',
    d: 'Pair construction from rotation output: long the absorbing side, short the losing side, beta-neutralised.',
    needs: ['pair correlation matrix', 'beta vs BTC', 'borrow / funding cost'],
  },
  {
    k: 'CROSS EXCHANGE',
    status: 'PLANNED',
    cls: 'b-plan',
    d: 'Venue price dislocation with cost-aware net edge and convergence probability.',
    needs: ['multi-venue book top', 'fee tiers', 'depth at notional'],
  },
  {
    k: 'FUNDING',
    status: 'PLANNED',
    cls: 'b-plan',
    d: 'Funding differential carry across venues, settlement-clock aware.',
    needs: ['funding by venue', 'settlement times', 'OI skew'],
  },
  {
    k: 'BASIS',
    status: 'PLANNED',
    cls: 'b-plan',
    d: 'Spot / perp / quarterly term structure with annualised carry and roll dates.',
    needs: ['spot marks', 'delivery contracts', 'days to expiry'],
  },
  {
    k: 'OPEN INTEREST',
    status: 'PLANNED',
    cls: 'b-plan',
    d: 'OI build and unwind alongside price — separates real absorption from short covering.',
    needs: ['OI history 15m', 'OI value in USD', 'long/short ratio'],
  },
  {
    k: 'LIQUIDATION',
    status: 'PLANNED',
    cls: 'b-plan',
    d: 'Liquidation clusters mapped onto the crash window to size the forced-seller cohort.',
    needs: ['liquidation stream', 'per-symbol aggregation', 'cascade detection'],
  },
]

/** Sample cells keep the product's directional semantics so the column's
 *  meaning is legible, without pretending to be live data. */
function sampleInk(v: string, col: number): string {
  if (col === 0) return INK.hi
  if (v === 'LOW') return INK.up
  if (v === 'MED') return INK.amber
  if (v === 'HIGH') return INK.down
  if (v.startsWith('+')) return INK.up
  if (v.startsWith('−')) return INK.down
  return INK.dim
}

export default function ArbitragePage() {
  const { tab = 'cross-exchange' } = useParams()
  const navigate = useNavigate()
  const repo = useRepository()
  const { symbols } = useWatchlist()
  const [probe, setProbe] = useState<{ kind: ArbitrageKind; available: boolean } | null>(null)

  const active = TABS.find((t) => t.slug === tab) ?? TABS[0]
  const spec = SPECS[active.slug]

  // The repository is the source of truth about whether this engine exists.
  useEffect(() => {
    let live = true
    repo
      .queryArbitrage(active.kind)
      .then(() => live && setProbe({ kind: active.kind, available: true }))
      .catch(() => live && setProbe({ kind: active.kind, available: false }))
    return () => {
      live = false
    }
  }, [repo, active.kind])

  const status =
    probe?.kind === active.kind ? (probe.available ? 'live' : 'contract-only') : 'checking'

  return (
    <AppShell
      module="Arbitrage"
      watchCount={symbols.length}
      navFooter={
        <div className="border-t border-rule px-3 py-[11px]">
          <Label className="mb-2 block">Venues Required</Label>
          {[
            { k: 'Binance', v: 'primary' },
            { k: 'OKX', v: 'planned' },
            { k: 'Bybit', v: 'planned' },
            { k: 'Binance spot', v: 'basis' },
          ].map((v) => (
            <div key={v.k} className="flex items-center justify-between py-1">
              <span className="n text-[10px] text-ink-2">{v.k}</span>
              <span className="n text-[9px] text-ink-3">{v.v}</span>
            </div>
          ))}
        </div>
      }
      status={[
        { key: 'Module', value: 'arbitrage' },
        { key: 'State', value: status },
        { key: 'Data sources', value: '0 connected' },
        { key: 'Target', value: 'Q4' },
      ]}
      keys={[{ key: 'R', action: 'Rotation' }]}
    >
      {/* module header */}
      <div className="flex h-24 shrink-0 border-b border-rule-2 bg-panel">
        <div className="flex w-[704px] shrink-0 flex-col justify-center gap-2 px-[18px] py-[14px]">
          <div className="flex items-center gap-[10px]">
            <Label>Alpha Engine</Label>
            <span className="n text-[9.5px] text-ink-3">independent of the rotation model</span>
          </div>
          <div className="font-sans text-[19px] leading-none font-semibold tracking-[0.03em] text-ink-hi">
            CROSS-EXCHANGE · FUNDING · BASIS
          </div>
          <div className="max-w-[620px] font-sans text-[11px] leading-[1.5] text-ink-2">
            Dislocation alpha is priced from venue microstructure, not from the deleveraging event.
            It stays a separate engine and never feeds the rotation rank.
          </div>
        </div>
        <div className="flex flex-1 items-stretch">
          <StatCell label="Status" value="NOT WIRED" sub="UI contract only" color={INK.amber} size={17} />
          <StatCell label="Venues planned" value="3" sub="Binance · OKX · Bybit" size={17} />
          <StatCell label="Feeds required" value="5" sub="book · funding · OI · spot · delivery" size={17} />
          <StatCell label="Rotation coupling" value="NONE" sub="by design" color={INK.up} size={17} />
        </div>
      </div>

      {/* sub tabs */}
      <div className="flex h-10 shrink-0 items-center gap-[6px] border-b border-rule-2 bg-panel-2 px-[14px]">
        {TABS.map((t) => (
          <button
            key={t.slug}
            type="button"
            className={`tab ${t.slug === active.slug ? 'on' : ''}`}
            onClick={() => navigate(`/arbitrage/${t.slug}`)}
          >
            {t.label}
          </button>
        ))}
        <div className="flex-1" />
        <span className="n text-[10px] text-ink-3">{spec.note}</span>
      </div>

      <div className="flex h-[480px] shrink-0 border-b border-rule-2">
        {/* layout specimen */}
        <div className="hatch flex min-w-0 flex-1 flex-col border-r border-rule-2 bg-panel">
          <div className="ph">
            <span className="pt">{active.label} · Layout Preview</span>
            <Badge variant="b-plan" style={{ fontSize: 9 }}>
              SAMPLE STRUCTURE — NOT LIVE DATA
            </Badge>
          </div>
          <div className="overflow-auto px-3">
            <table className="rt w-full" style={{ tableLayout: 'fixed' }}>
              <thead>
                <tr>
                  {spec.columns.map((c) => (
                    <th
                      key={c.key}
                      className={c.align === 'l' ? 'l' : ''}
                      style={{ width: c.width, cursor: 'default', position: 'static' }}
                    >
                      {c.key}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {spec.sample.map((row, r) => (
                  <tr key={r} style={{ cursor: 'default' }}>
                    {row.map((v, i) => (
                      <td
                        key={spec.columns[i]?.key ?? i}
                        className={spec.columns[i]?.align === 'l' ? 'l' : ''}
                        style={{ color: sampleInk(v, i) }}
                      >
                        {v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex-1" />
          <div className="flex items-start gap-3 border-t border-rule px-[14px] py-[11px]">
            <svg width="14" height="14" viewBox="0 0 14 14" className="mt-[1px] shrink-0">
              <circle cx="7" cy="7" r="6.2" stroke={INK.amber} fill="none" />
              <path d="M7 3.6 V7.8" stroke={INK.amber} strokeLinecap="round" />
              <circle cx="7" cy="10.2" r="0.8" fill={INK.amber} />
            </svg>
            <div className="font-sans text-[10.5px] leading-[1.55] text-ink-2">{spec.warn}</div>
          </div>
        </div>

        {/* contract */}
        <Panel
          title="Backend Contract Required"
          note={`${spec.fields.length} fields`}
          className="w-[400px] shrink-0"
        >
          <div className="min-h-0 flex-1 overflow-auto">
            {spec.fields.map((f) => (
              <div key={f.k} className="cr">
                <span className="cr-k">{f.k}</span>
                <span className="cr-t">{f.t}</span>
                <span className="cr-d">{f.d}</span>
              </div>
            ))}
          </div>
          <div className="flex flex-col gap-[7px] border-t border-rule px-3 py-[10px]">
            <div className="flex justify-between">
              <Label>Refresh</Label>
              <span className="n text-[10.5px] text-ink">{spec.refresh}</span>
            </div>
            <div className="flex justify-between">
              <Label>Transport</Label>
              <span className="n text-[10.5px] text-ink">{spec.transport}</span>
            </div>
          </div>
        </Panel>
      </div>

      {/* roadmap */}
      <Panel
        title="Module Roadmap"
        note="navigation and data contracts reserved now — logic later"
        className="min-h-0 flex-1"
      >
        <div className="flex min-h-0 flex-1">
          {ROADMAP.map((m) => (
            <div
              key={m.k}
              className="flex min-w-0 flex-1 flex-col gap-[10px] border-r border-rule px-[14px] py-[14px]"
            >
              <div className="flex items-center justify-between">
                <span className="n text-[11px] tracking-[0.05em] text-ink-hi">{m.k}</span>
                <Badge variant={m.cls} style={{ fontSize: 8 }}>
                  {m.status}
                </Badge>
              </div>
              <div className="font-sans text-[10px] leading-[1.55] text-ink-3">{m.d}</div>
              <div className="mt-auto flex flex-col gap-[5px]">
                <Label style={{ fontSize: 8 }}>Needs</Label>
                {m.needs.map((n) => (
                  <span key={n} className="n text-[9.5px] text-ink-2">
                    {n}
                  </span>
                ))}
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </AppShell>
  )
}
