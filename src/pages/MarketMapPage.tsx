import { zhText } from '@/i18n/labels'
/**
 * Market Map — the cross-section in one view.
 * X recovery percentile · Y 1h price change vs event median · size 24h notional ·
 * colour EMA state or sector. A bubble opens the same inspection path a
 * table row does.
 */

import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, Label, Panel, SectionBand, SectionRegion } from '@/components/primitives'
import { EventScopeFallback, HistoricalEventRibbon } from '@/components/EventScopeNotice'
import { EmptyText, SnapshotNotice } from '@/components/SnapshotNotice'
import { MarketMapScatter } from '@/components/charts/Statistical'
import { useEventScope, useMarketMap, usePollingSnapshot, type AsyncResult } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useAppData, useEventVerdict } from '@/data/app-state'
import { FilterMenu } from '@/components/ui/filter-menu'
import { parseSector } from '@/data/rotation-query'
import { useWatchlist } from '@/data/watchlist'
import { useHotkeys } from '@/lib/hotkeys'
import { symbolPath } from '@/lib/navigation'
import { useI18n } from '@/i18n'
import {
  INK,
  QUADRANT_GRID,
  QUADRANT_REST,
  SECTORS,
  STRUCTURE_BADGE,
  emaClass,
  emaShort,
  quadrantMeta,
  recoveryColor,
  sectorColor,
} from '@/design/state'
import { DASH, notional, pct, percentile, signed, signedPct, snapshotStamp } from '@/design/format'
import type { EmaState, MarketMapPoint, QuadrantAggregate } from '@contracts/types'
import type { MarketStructureState, StructureMarket, StructureResult } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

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

const STRUCTURE_INK: Record<MarketStructureState, string> = {
  RISK_REBUILD: '#74ADDA', SHORT_COVERING: '#8DD7C2', LEVERAGED_CHASE: '#B7A1E8',
  FAILED_RECOVERY: '#D58B68', NEUTRAL: '#8993A1', INCOMPLETE: INK.faint,
}

const plottable = (rows: StructureResult[]) => rows.filter((row) => row.price.changePct !== null && row.openInterest.changePct !== null)

function StructureMap({ result, chosen, onSelect, onOpen, locale }: { result: AsyncResult<StructureMarket>; chosen: StructureResult | null; onSelect: (symbol: string) => void; onOpen: (symbol: string) => void; locale: 'en' | 'zh-TW' | 'zh-CN' }) {
  const rows = result.data?.rows ?? []
  const complete = plottable(rows)
  const xExtent = Math.max(1, ...complete.map((row) => Math.abs(row.price.changePct ?? 0)))
  const yExtent = Math.max(1, ...complete.map((row) => Math.abs(row.openInterest.changePct ?? 0)))
  const counts = rows.reduce<Partial<Record<MarketStructureState, number>>>((acc, row) => ({ ...acc, [row.state]: (acc[row.state] ?? 0) + 1 }), {})
  return <div className="flex min-h-0 flex-1 m-stack">
    <Panel title={locale !== 'en' ? zhText(locale, '價格 × 未平倉量結構地圖') : 'Price × Open Interest Structure Map'} note={result.data ? `${complete.length} / ${rows.length} ${locale !== 'en' ? zhText(locale, '可顯示') : 'plottable'}` : DASH} className="min-w-0 flex-1 border-r border-rule-2">
      <div className="relative min-h-0 flex-1 p-3 compact:h-[300px] compact:flex-none">
        {complete.length ? null : <div className="absolute inset-0 flex items-center justify-center text-[11px] text-ink-3"><EmptyText result={result} empty={locale !== 'en' ? zhText(locale, '沒有同時具備價格與未平倉量變化的標的。') : 'No symbol has both a price and an open-interest change.'} /></div>}
        <svg className="h-full w-full" viewBox="0 0 1000 620" role="img" aria-label={`${locale !== 'en' ? zhText(locale, '價格 × 未平倉量結構地圖') : 'Price × open interest structure map'}: ${complete.length}`}>
          <rect x="70" y="30" width="880" height="520" fill="#0A0D11" stroke="#1B212A" />
          <line x1="510" y1="30" x2="510" y2="550" stroke="#39424E" strokeDasharray="4 4" />
          <line x1="70" y1="290" x2="950" y2="290" stroke="#39424E" strokeDasharray="4 4" />
          <text x="88" y="52" fill={INK.faint} fontSize="11">{locale !== 'en' ? zhText(locale, '反彈失敗 · 價格− / OI+') : 'FAILED RECOVERY · PRICE− / OI+'}</text>
          <text x="932" y="52" textAnchor="end" fill={INK.faint} fontSize="11">{locale !== 'en' ? zhText(locale, '槓桿追價 · 價格+ / OI+') : 'LEVERAGED CHASE · PRICE+ / OI+'}</text>
          <text x="88" y="532" fill={INK.faint} fontSize="11">{locale !== 'en' ? zhText(locale, 'OI 收縮 · 價格− / OI−') : 'OI CONTRACTION · PRICE− / OI−'}</text>
          <text x="932" y="532" textAnchor="end" fill={INK.faint} fontSize="11">{locale !== 'en' ? zhText(locale, '空頭回補 · 價格+ / OI−') : 'SHORT COVERING · PRICE+ / OI−'}</text>
          <text x="510" y="600" textAnchor="middle" fill={INK.dim} fontSize="12">{locale !== 'en' ? zhText(locale, '價格變化 %') : 'Price change %'}</text>
          <text x="20" y="290" textAnchor="middle" fill={INK.dim} fontSize="12" transform="rotate(-90 20 290)">{locale !== 'en' ? zhText(locale, '未平倉量變化 %') : 'Open interest change %'}</text>
          {complete.map((row) => {
            const x = 510 + ((row.price.changePct ?? 0) / xExtent) * 420
            const y = 290 - ((row.openInterest.changePct ?? 0) / yExtent) * 240
            return <g key={row.symbol} onClick={() => onSelect(row.symbol)} onDoubleClick={() => onOpen(row.symbol)} className="cursor-pointer">
              <circle cx={x} cy={y} r={row.symbol === chosen?.symbol ? 8 : 5} fill={STRUCTURE_INK[row.state]} stroke={row.symbol === chosen?.symbol ? '#F3F6FA' : 'none'} />
              {row.symbol === chosen?.symbol ? <text x={x + 11} y={y + 4} fill="#F3F6FA" fontSize="11">{row.symbol}</text> : null}
            </g>
          })}
        </svg>
      </div>
    </Panel>
    <aside className="flex w-[400px] compact:w-auto shrink-0 flex-col overflow-auto bg-panel">
      <div className="ph"><span className="pt">{locale !== 'en' ? zhText(locale, '狀態分布') : 'State Breakdown'}</span><span className="n text-[9.5px] text-ink-3">{result.data ? rows.length : DASH}</span></div>
      {(Object.keys(STRUCTURE_INK) as MarketStructureState[]).map((state) => <div className="mr border-b border-rule" key={state}><Badge variant={STRUCTURE_BADGE[state]}>{enumLabel(state, locale)}</Badge><span className="mv">{result.data ? counts[state] ?? 0 : DASH}</span></div>)}
      {chosen ? <><div className="ph"><span className="pt">{locale !== 'en' ? zhText(locale, '已選取') : 'Selected'}</span></div><div className="p-3"><div className="n text-[18px] text-ink-hi">{chosen.symbol}</div><div className="mt-3 grid grid-cols-2 gap-2"><div><Label>{locale !== 'en' ? zhText(locale, '價格') : 'Price'}</Label><div className="n mt-1">{pct(chosen.price.changePct)}</div></div><div><Label>{locale !== 'en' ? zhText(locale, '未平倉量') : 'Open interest'}</Label><div className="n mt-1">{pct(chosen.openInterest.changePct)}</div></div></div><button type="button" className="btn pri mt-4 w-full" onClick={() => onOpen(chosen.symbol)}>{locale !== 'en' ? zhText(locale, '查看判定依據') : 'Open structure evidence'}</button></div></> : null}
    </aside>
  </div>
}

const momentumInk = (value: number | null | undefined) => !value ? INK.dim : value > 0 ? INK.up : INK.down

function QuadrantGrid({
  quadrants,
}: {
  quadrants: QuadrantAggregate[]
}) {
  const { t, tr, locale } = useI18n()
  const byKey = new Map(quadrants.map((q) => [q.quadrant, q]))
  return (
    <>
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
                {tr(meta.label)}
              </span>
              <span className="n text-[16px] text-ink-hi">{q?.count ?? 0}</span>
            </div>
            <div className="font-sans text-[9.5px] leading-[1.4] text-ink-3">{tr(meta.blurb)}</div>
            <div className="flex gap-3">
              <div>
                <Label>{locale !== 'en' ? zhText(locale, '收復率中位數') : 'Med rec'}</Label>
                <div className="n mt-[3px] text-[11px] text-ink">
                  {pct(q?.medianRecoveryPct)}
                </div>
              </div>
              <div>
                <Label>{t('map.medianMomentum')}</Label>
                <div className="n mt-[3px] text-[11px]" style={{ color: momentumInk(q?.medianMomentumPct) }}>
                  {signed(q?.medianMomentumPct, 2, 'pp')}
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
    {QUADRANT_REST.map((key) => (
      <div className="mr border-b border-rule" key={key} title={tr(quadrantMeta(key).blurb)}>
        <span className="mk">{tr(quadrantMeta(key).label)}</span>
        <span className="mv">{byKey.get(key)?.count ?? 0}</span>
      </div>
    ))}
    </>
  )
}

function SelectedCard({
  point,
  onOpen,
  onWatch,
  watched,
  watchLocked,
}: {
  point: MarketMapPoint
  onOpen: () => void
  onWatch: () => void
  watched: boolean
  watchLocked: boolean
}) {
  const { t, tr, locale } = useI18n()
  const rows = [
    { k: locale !== 'en' ? zhText(locale, '收復率百分位') : 'Recovery percentile', v: percentile(point.x), c: INK.hi },
    {
      k: locale !== 'en' ? zhText(locale, '跌幅收復率') : 'Recovery ratio',
      v: pct(point.recoveryPct),
      c: recoveryColor(point.recoveryPct),
    },
    { k: t('map.momentum'), v: signed(point.y, 2, 'pp'), c: momentumInk(point.y) },
    { k: t('common.sector'), v: tr(point.sector), c: sectorColor(point.sector) },
    { k: t('map.notional'), v: notional(point.size), c: INK.base },
    { k: t('map.position'), v: tr(quadrantMeta(point.quadrant).label), c: INK.hi },
  ]
  return (
    <>
      <div className="ph">
        <span className="pt">{locale !== 'en' ? zhText(locale, '已選取') : 'Selected'}</span>
        <span className="n text-[9.5px] text-ink-3">{tr(quadrantMeta(point.quadrant).label)}</span>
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
          {locale !== 'en' ? zhText(locale, '開啟標的詳情') : 'Open Symbol Detail'}
        </button>
        <button type="button" className="btn w-[74px] compact:w-24" aria-disabled={watchLocked} onClick={onWatch}>
          {watched ? '✓ Watch' : '+ Watch'}
        </button>
      </div>
    </>
  )
}

function InactiveMarketMap() {
  const app = useAppData()
  const { t, tr } = useI18n()
  const verdict = useEventVerdict()
  // The shell already carries the error itself, with its retry.
  if (app.state === 'ERROR') return <div className="flex flex-1 items-center justify-center"><span className="inact">{t('overview.errorBody')}</span></div>
  if (app.state === 'INITIALIZING') return <div className="flex flex-1 items-center justify-center"><Badge variant="b-load">{t('shell.initializing')}</Badge></div>
  const candidate = signedPct(app.health?.noEventCandidate?.medianDrawdownPct, 2)
  return (
    <div className="flex min-h-0 flex-1 m-stack">
      <Panel title={t('map.crossSection')} note={`0 symbols · ${t('overview.noBaseline')}`} className="min-w-0 flex-1 border-r border-rule-2">
        <div className="m-hide flex h-[38px] shrink-0 items-center gap-2.5 border-b border-rule bg-[#0D1015] px-3"><Label>{t('map.colourBy')}</Label><span className="f">{t('map.emaState')}</span><span className="f">{t('common.sector')}</span><div className="h-4 w-px bg-rule-2" /><Label>{t('common.sector')}</Label>{SECTORS.map((sector) => <span className="f" key={sector}>{tr(sector)}</span>)}<div className="flex-1" /><Badge variant="b-none">{t('map.noBaseline')}</Badge></div>
        <div className="relative min-h-0 flex-1 p-5 compact:h-[340px] compact:flex-none">
          <svg aria-hidden="true" width="100%" height="100%" viewBox="0 0 1140 820" preserveAspectRatio="none"><rect x="70" y="30" width="1030" height="720" fill="#0A0D11" stroke="#1B212A" />{[150,270,510,630].map((y) => <line key={y} x1="70" y1={y} x2="1100" y2={y} stroke="#12171D" />)}{[276,482,688,894].map((x) => <line key={x} x1={x} y1="30" x2={x} y2="750" stroke="#12171D" />)}<line x1="585" y1="30" x2="585" y2="750" stroke="#232B35" strokeDasharray="3 3" /><line x1="70" y1="390" x2="1100" y2="390" stroke="#232B35" strokeDasharray="3 3" /><text x="585" y="800" textAnchor="middle" fill={INK.faint} fontSize="10.5">{t('map.axisRecovery')}</text><text x="18" y="390" textAnchor="middle" fill={INK.faint} fontSize="10.5" transform="rotate(-90 18 390)">{t('map.axisMomentum')}</text></svg>
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><div className="max-w-[560px] border border-rule-2 bg-[rgb(10_13_17_/_92%)] px-[30px] py-[22px] text-center compact:mx-3 compact:px-4"><div className="text-[13px] font-semibold tracking-[.05em] text-ink-hi">{t(verdict === 'PENDING' ? 'overview.pendingTitle' : verdict === 'UNKNOWN' ? 'overview.unknownTitle' : 'map.noActiveTitle')}</div><div className="mt-[11px] text-[11px] leading-[1.65] text-ink-3">{t(verdict === 'PENDING' ? 'overview.pendingBody' : verdict === 'UNKNOWN' ? 'overview.unknownBody' : 'map.noActiveBody')}</div><div className="mt-4 flex justify-center gap-[26px] border-t border-rule pt-[14px]">{[[t('common.monitoring'),t(verdict === 'UNKNOWN' ? 'shell.unknown' : 'shell.active'),verdict === 'UNKNOWN' ? INK.amber : INK.up],[t('common.universe'),String(app.health?.universe.discovered ?? DASH),INK.hi],[t('common.latestCandidate'),candidate,INK.base]].map(([label,value,color]) => <div key={label}><Label>{label}</Label><div className="n mt-2 text-[11.5px]" style={{ color }}>{value}</div></div>)}</div></div></div>
        </div>
      </Panel>
      <div className="flex w-[340px] shrink-0 flex-col bg-panel compact:w-auto"><div className="ph"><span className="pt">{t('map.quadrants')}</span><span className="n text-[9.5px] text-ink-3">{t('common.inactive')}</span></div>{QUADRANT_GRID.map((key) => { const meta = quadrantMeta(key); return <div key={key} className="border-b border-rule px-[14px] py-[13px]"><div className="flex items-center gap-2"><span className="h-[7px] w-[7px] border" style={{ borderColor: meta.color }} /><span className="n text-[10.5px] tracking-[.09em]" style={{ color: meta.color }}>{tr(meta.label)}</span><span className="dash ml-auto">—</span></div><div className="mt-2 text-[10px] leading-[1.55] text-ink-3">{tr(meta.blurb)}</div></div> })}<div className="border-b border-rule p-[14px]"><Label>{t('map.axisDefinitions')}</Label><div className="inact mt-2.5">{t('map.recoveryPercentileDefinition')}</div><div className="inact mt-2">{t('map.momentumDefinition')}</div></div><div className="mt-auto border-t border-rule p-[14px]"><div className="inact">{t('map.axesUnavailable')}</div></div></div>
    </div>
  )
}

const liquidityFloors = ['0', '10', '40', '60', '100', '250'] as const

export default function MarketMapPage() {
  const navigate = useNavigate()
  const { t, tr, locale } = useI18n()
  const [params, setParams] = useSearchParams()
  const repo = useRepository()
  const scope = useEventScope(params.get('event'))
  const { event, historical, revision } = scope
  const watchlist = useWatchlist()
  const [colorBy, setColorBy] = useState<'EMA State' | 'Sector'>('EMA State')
  const mode = repo.getMarketStructure && params.get('mode') === 'market-structure' ? 'market-structure' : 'recovery'
  const structure = usePollingSnapshot(repo.getMarketStructure ? () => repo.getMarketStructure!() : undefined, 'map-structure', 60_000, mode === 'market-structure')

  const sector = parseSector(params)
  const selected = params.get('symbol')
  const liquidity = liquidityFloors.find(value => value === params.get('liq')) ?? '0'
  const liquidityLabel = (value: string) => value === '0' ? t('rotation.anyLiquidity') : `≥ $${value}M`
  const map = useMarketMap(event?.id, sector, revision, historical, Number(liquidity) * 1_000_000)
  const verdict = useEventVerdict()
  const { data, snapshot, loading } = map

  const points = data?.points ?? []
  const placed = points.filter((p) => p.y !== null)
  const point = points.find((p) => p.symbol === selected) ?? placed[0] ?? points[0] ?? null
  const openSymbol = (symbol: string) => navigate(symbolPath(symbol, 'map', historical ? event?.id : null))
  const structureRows = plottable(structure.data?.rows ?? [])
  const structurePoint = structure.data?.rows.find((row) => row.symbol === selected) ?? structureRows[0] ?? null
  const openStructure = (symbol: string) => navigate(`/market-structure?symbol=${encodeURIComponent(symbol)}`)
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

  // The plots are mouse targets; the same selection moves with J / K.
  const plotted = mode === 'market-structure' ? structureRows : placed
  const current = mode === 'market-structure' ? structurePoint : point
  const step = (delta: number) => {
    if (!plotted.length) return
    const index = plotted.findIndex((item) => item.symbol === current?.symbol)
    patch({ symbol: plotted[Math.min(plotted.length - 1, Math.max(0, index + delta))].symbol })
  }
  useHotkeys(mode === 'market-structure' || event ? {
    j: () => step(1),
    k: () => step(-1),
    Enter: current ? () => (mode === 'market-structure' ? openStructure(current.symbol) : openSymbol(current.symbol)) : undefined,
    c: mode === 'recovery' ? () => setColorBy((value) => (value === 'Sector' ? 'EMA State' : 'Sector')) : undefined,
  } : {})
  const announcement = mode === 'market-structure'
    ? structurePoint && `${structurePoint.symbol}, ${enumLabel(structurePoint.state, locale)}`
    : point && `${point.symbol}, ${tr(quadrantMeta(point.quadrant).label)}, ${pct(point.recoveryPct)}`

  const emaCounts = points.reduce<Partial<Record<EmaState, number>>>((acc, p) => {
    acc[p.emaState] = (acc[p.emaState] ?? 0) + 1
    return acc
  }, {})

  return (
    <AppShell
      module={t('shell.marketMap')}
      navFooter={
        <div className="border-t border-rule px-3 py-[10px]">
          <Label className="mb-2 block">{t('map.bubbleSize')}</Label>
          <svg width={150} height={52} className="block" aria-hidden="true">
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
                fontSize={9.5}
                fontFamily="IBM Plex Mono, monospace"
              >
                {t.k}
              </text>
            ))}
          </svg>
          <Label className="mt-[10px] block">{t('map.notional')}</Label>
        </div>
      }
      status={[
        { key: t('shell.event'), value: mode === 'market-structure' ? (locale !== 'en' ? zhText(locale, '不適用') : 'N/A') : event?.id ?? t(historical || verdict === 'UNKNOWN' ? 'shell.unknown' : verdict === 'PENDING' ? 'shell.pending' : 'shell.none') },
        { key: locale !== 'en' ? zhText(locale, '已繪製') : 'Plotted', value: mode === 'market-structure' ? (structure.data ? `${structure.data.coverage.computed} / ${structure.data.coverage.requested}` : DASH) : (data && event ? `${placed.length} / ${event.universeSize}` : DASH) },
        ...(mode === 'recovery' ? [{ key: t('common.sector'), value: tr(sector) }] : []),
        { key: t('common.lastCalc'), value: snapshotStamp((mode === 'market-structure' ? structure.snapshot : snapshot)?.computedAt) },
      ]}
      keys={[
        ...(plotted.length ? [
          { key: 'J K', action: t('common.move') },
          { key: '↵', action: mode === 'market-structure' ? (locale !== 'en' ? zhText(locale, '判定依據') : 'Evidence') : t('symbol.detail') },
        ] : []),
        ...(mode === 'recovery' && event ? [{ key: 'C', action: locale !== 'en' ? zhText(locale, '顏色模式') : 'Colour mode' }] : []),
      ]}
    >
      <span className="sr-only" role="status">{announcement}</span>
      <div className="m-wrap flex h-[46px] shrink-0 items-center gap-2 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{locale !== 'en' ? zhText(locale, '地圖模式') : 'Map mode'}</Label><Chip active={mode === 'recovery'} onClick={() => patch({ mode: null })}>{locale !== 'en' ? zhText(locale, '事件後反彈') : 'Event Recovery'}</Chip>{repo.getMarketStructure && <Chip active={mode === 'market-structure'} onClick={() => patch({ mode: 'market-structure', event: null })}>{locale !== 'en' ? zhText(locale, '市場結構') : 'Market Structure'}</Chip>}
        {mode === 'recovery' && event ? (
          <FilterMenu
            label={t('rotation.liquidity')}
            value={liquidityLabel(liquidity)}
            options={liquidityFloors.map(value => ({ value, label: liquidityLabel(value) }))}
            selected={[liquidity]}
            onToggle={value => patch({ liq: value === '0' ? null : value, symbol: null })}
            single
          />
        ) : null}
      </div>
      <SectionBand title={mode === 'market-structure' ? (locale !== 'en' ? zhText(locale, '模式 · 市場結構') : 'Mode · Market Structure') : (locale !== 'en' ? zhText(locale, '事件後反彈') : 'Mode · Recovery')} rail={mode === 'market-structure' ? '#A98BE8' : '#C99A3A'} note={mode === 'market-structure' ? (locale !== 'en' ? zhText(locale, '價格與未平倉量變化，無事件時也可查看') : 'price × open interest; no event required') : t('map.crossSection')} />
      <SectionRegion rail={mode === 'market-structure' ? '#A98BE8' : '#C99A3A'} className="flex min-h-0 flex-1 flex-col compact:flex-none">
      {mode === 'market-structure' ? <><SnapshotNotice title={locale !== 'en' ? zhText(locale, '市場結構地圖無法更新') : 'Market structure map could not be refreshed'} results={[structure]} /><StructureMap result={structure} chosen={structurePoint} locale={locale} onSelect={(symbol) => patch({ symbol })} onOpen={openStructure} /></> : !event ? (historical ? <EventScopeFallback scope={scope} onReturn={() => patch({ event: null })} /> : <InactiveMarketMap />) : <>
      <HistoricalEventRibbon scope={scope} onReturn={() => patch({ event: null, symbol: null })} />
      <SnapshotNotice title={t('map.error')} results={[map]} />

      <div className="flex min-h-0 flex-1 m-stack">
        <Panel
          title={t('map.crossSection')}
          note={`${placed.length} / ${points.length} ${locale !== 'en' ? zhText(locale, '標的') : 'symbols'}`}
          className="min-w-0 flex-1 border-r border-rule-2"
        >
          <div className="m-wrap flex h-[38px] shrink-0 items-center gap-[10px] border-b border-rule bg-[#0D1015] px-3">
            <Label>{t('map.colourBy')}</Label>
            <div className="flex gap-1">
              {(['EMA State', 'Sector'] as const).map((m) => (
                <Chip key={m} active={colorBy === m} onClick={() => setColorBy(m)}>
                  {tr(m)}
                </Chip>
              ))}
            </div>
            <div className="m-hide h-4 w-px bg-rule-2" />
            <Label className="m-hide">{t('common.sector')}</Label>
            <div className="m-strip flex gap-1 compact:-mx-3 compact:w-[calc(100%+24px)] compact:px-3">
              {SECTORS.map((s) => (
                <Chip
                  key={s}
                  active={sector === s}
                  onClick={() => patch({ sector: s === 'All' ? null : s })}
                >
                  {tr(s)}
                </Chip>
              ))}
            </div>
            <div className="m-hide flex-1" />
            <span className="n text-[10px] text-ink-3">
              {t('map.sizeNote')}
            </span>
          </div>
          <div className="m-chart min-h-0 flex-1 px-3 pb-2 compact:px-1">
            {loading ? (
              <div className="flex h-full items-center justify-center">
                <span className="n text-[10.5px] text-ink-3">{locale !== 'en' ? zhText(locale, '正在繪製市場地圖…') : 'Plotting cross-section…'}</span>
              </div>
            ) : data && placed.length === 0 ? (
              <div className="flex h-full items-center justify-center">
                <span className="n text-[10.5px] text-ink-3">{t(points.length ? 'map.noMomentum' : 'map.noPoints')}</span>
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

        <div className="flex w-[400px] shrink-0 flex-col overflow-hidden bg-panel compact:w-auto">
          <div className="ph">
            <span className="pt">{t('map.quadrants')}</span>
            <span className="n text-[9.5px] text-ink-3">{points.length} symbols</span>
          </div>
          {data ? <QuadrantGrid quadrants={data.quadrants} /> : null}

          {/* What a tap on the map picked belongs right under the map. */}
          {point ? (
            <div className="contents compact:order-first compact:block"><SelectedCard
              point={point}
              watched={watchlist.has(point.symbol)}
              watchLocked={watchlist.locked(point.symbol)}
              onWatch={() => watchlist.toggle(point.symbol)}
              onOpen={() => openSymbol(point.symbol)}
            /></div>
          ) : null}

          <div className="ph">
            <span className="pt">{locale !== 'en' ? zhText(locale, 'EMA 狀態圖例') : 'EMA State Legend'}</span>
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
      </>}
      </SectionRegion>
    </AppShell>
  )
}
