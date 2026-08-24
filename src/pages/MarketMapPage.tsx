/**
 * Market Map — the cross-section in one view.
 * X recovery percentile · Y deleveraging alpha · size 24h notional ·
 * colour EMA state or sector. A bubble opens the same inspection path a
 * table row does.
 */

import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, ErrorBanner, Label, Panel, SectionBand, SectionRegion } from '@/components/primitives'
import { MarketMapScatter } from '@/components/charts/Statistical'
import { useActiveEvent, useMarketMap, usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useAppData } from '@/data/app-state'
import { useI18n } from '@/i18n'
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
import type { MarketStructureState, StructureResult } from '@/data/terminal-types'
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
  FAILED_RECOVERY: '#D58B68', NEUTRAL: '#8993A1', INCOMPLETE: '#565E6A',
}
const STRUCTURE_BADGE: Record<MarketStructureState, string> = {
  RISK_REBUILD: 'ms-risk', SHORT_COVERING: 'ms-short', LEVERAGED_CHASE: 'ms-chase',
  FAILED_RECOVERY: 'ms-failed', NEUTRAL: 'ms-neutral', INCOMPLETE: 'ms-incomplete',
}

function StructureMap({ rows, selected, onSelect, locale }: { rows: StructureResult[]; selected: string | null; onSelect: (symbol: string) => void; locale: 'en' | 'zh-TW' }) {
  const complete = rows.filter((row) => row.price.changePct !== null && row.openInterest.changePct !== null)
  const xExtent = Math.max(1, ...complete.map((row) => Math.abs(row.price.changePct ?? 0)))
  const yExtent = Math.max(1, ...complete.map((row) => Math.abs(row.openInterest.changePct ?? 0)))
  const chosen = rows.find((row) => row.symbol === selected) ?? rows[0] ?? null
  const counts = rows.reduce<Partial<Record<MarketStructureState, number>>>((acc, row) => ({ ...acc, [row.state]: (acc[row.state] ?? 0) + 1 }), {})
  return <div className="flex min-h-0 flex-1">
    <Panel title={locale === 'zh-TW' ? '價格 × 未平倉量結構地圖' : 'Price × Open Interest Structure Map'} note={`${complete.length} / ${rows.length} plottable`} className="min-w-0 flex-1 border-r border-rule-2">
      <div className="min-h-0 flex-1 p-3">
        <svg className="h-full w-full" viewBox="0 0 1000 620" role="img" aria-label="Market structure scatter">
          <rect x="70" y="30" width="880" height="520" fill="#0A0D11" stroke="#1B212A" />
          <line x1="510" y1="30" x2="510" y2="550" stroke="#39424E" strokeDasharray="4 4" />
          <line x1="70" y1="290" x2="950" y2="290" stroke="#39424E" strokeDasharray="4 4" />
          <text x="88" y="52" fill="#565E6A" fontSize="10">{locale === 'zh-TW' ? '恢復失敗 · 價格− / OI+' : 'FAILED RECOVERY · PRICE− / OI+'}</text>
          <text x="932" y="52" textAnchor="end" fill="#565E6A" fontSize="10">{locale === 'zh-TW' ? '槓桿追價 · 價格+ / OI+' : 'LEVERAGED CHASE · PRICE+ / OI+'}</text>
          <text x="88" y="532" fill="#565E6A" fontSize="10">{locale === 'zh-TW' ? 'OI 收縮 · 價格− / OI−' : 'OI CONTRACTION · PRICE− / OI−'}</text>
          <text x="932" y="532" textAnchor="end" fill="#565E6A" fontSize="10">{locale === 'zh-TW' ? '空頭回補 · 價格+ / OI−' : 'SHORT COVERING · PRICE+ / OI−'}</text>
          <text x="510" y="600" textAnchor="middle" fill="#77808C" fontSize="12">{locale === 'zh-TW' ? '價格變化 %' : 'Price change %'}</text>
          <text x="20" y="290" textAnchor="middle" fill="#77808C" fontSize="12" transform="rotate(-90 20 290)">{locale === 'zh-TW' ? '未平倉量變化 %' : 'Open interest change %'}</text>
          {complete.map((row) => {
            const x = 510 + ((row.price.changePct ?? 0) / xExtent) * 420
            const y = 290 - ((row.openInterest.changePct ?? 0) / yExtent) * 240
            return <g key={row.symbol} onClick={() => onSelect(row.symbol)} className="cursor-pointer">
              <circle cx={x} cy={y} r={row.symbol === chosen?.symbol ? 8 : 5} fill={STRUCTURE_INK[row.state]} stroke={row.symbol === chosen?.symbol ? '#F3F6FA' : 'none'} />
              {row.symbol === chosen?.symbol ? <text x={x + 11} y={y + 4} fill="#F3F6FA" fontSize="11">{row.symbol}</text> : null}
            </g>
          })}
        </svg>
      </div>
    </Panel>
    <aside className="flex w-[400px] shrink-0 flex-col overflow-auto bg-panel">
      <div className="ph"><span className="pt">{locale === 'zh-TW' ? '狀態分布' : 'State Breakdown'}</span><span className="n text-[9.5px] text-ink-3">{rows.length}</span></div>
      {(Object.keys(STRUCTURE_INK) as MarketStructureState[]).map((state) => <div className="mr border-b border-rule" key={state}><Badge variant={STRUCTURE_BADGE[state]}>{enumLabel(state, locale)}</Badge><span className="mv">{counts[state] ?? 0}</span></div>)}
      {chosen ? <><div className="ph"><span className="pt">{locale === 'zh-TW' ? '已選取' : 'Selected'}</span></div><div className="p-3"><div className="n text-[18px] text-ink-hi">{chosen.symbol}</div><div className="mt-3 grid grid-cols-2 gap-2"><div><Label>{locale === 'zh-TW' ? '價格' : 'Price'}</Label><div className="n mt-1">{pct(chosen.price.changePct)}</div></div><div><Label>{locale === 'zh-TW' ? '未平倉量' : 'Open interest'}</Label><div className="n mt-1">{pct(chosen.openInterest.changePct)}</div></div></div><button type="button" className="btn pri mt-4 w-full" onClick={() => onSelect(chosen.symbol)}>{locale === 'zh-TW' ? '開啟結構證據' : 'Open structure evidence'}</button></div></> : null}
    </aside>
  </div>
}

function QuadrantGrid({
  quadrants,
}: {
  quadrants: { quadrant: Quadrant; count: number; medianRecoveryPct: number; medianAlphaPct: number }[]
}) {
  const { tr, locale } = useI18n()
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
                {tr(meta.label)}
              </span>
              <span className="n text-[16px] text-ink-hi">{q?.count ?? 0}</span>
            </div>
            <div className="font-sans text-[9.5px] leading-[1.4] text-ink-3">{tr(meta.blurb)}</div>
            <div className="flex gap-3">
              <div>
                <Label style={{ fontSize: 8 }}>{locale === 'zh-TW' ? '恢復中位數' : 'Med rec'}</Label>
                <div className="n mt-[3px] text-[11px] text-ink">
                  {q && q.count ? pct(q.medianRecoveryPct) : DASH}
                </div>
              </div>
              <div>
                <Label style={{ fontSize: 8 }}>{locale === 'zh-TW' ? 'Alpha 中位數' : 'Med alpha'}</Label>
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
  const { t, tr, locale } = useI18n()
  const rows = [
    { k: locale === 'zh-TW' ? '恢復百分位' : 'Recovery percentile', v: percentile(point.x), c: INK.hi },
    {
      k: locale === 'zh-TW' ? '恢復比例' : 'Recovery ratio',
      v: pct(point.recoveryPct),
      c: recoveryColor(point.recoveryPct),
    },
    { k: locale === 'zh-TW' ? '去槓桿 Alpha' : 'Deleveraging alpha', v: signedPct(point.y), c: point.y > 0 ? INK.up : INK.down },
    { k: t('common.sector'), v: tr(point.sector), c: sectorColor(point.sector) },
    { k: t('map.notional'), v: notional(point.size), c: INK.base },
    { k: locale === 'zh-TW' ? '象限' : 'Quadrant', v: tr(quadrantMeta(point.quadrant).label), c: INK.hi },
  ]
  return (
    <>
      <div className="ph">
        <span className="pt">{locale === 'zh-TW' ? '已選取' : 'Selected'}</span>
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
          {locale === 'zh-TW' ? '開啟標的詳情' : 'Open Symbol Detail'}
        </button>
        <button type="button" className="btn w-[74px]" onClick={onWatch}>
          {watched ? '✓ Watch' : '+ Watch'}
        </button>
      </div>
    </>
  )
}

function InactiveMarketMap() {
  const app = useAppData()
  const { t, tr } = useI18n()
  if (app.state === 'ERROR') return <div className="flex flex-1 flex-col"><ErrorBanner title={t('overview.errorTitle')} detail={app.error?.message} /><div className="flex flex-1 items-center justify-center"><button type="button" className="btn" onClick={app.reload}>{t('common.retry')}</button></div></div>
  if (app.state === 'INITIALIZING') return <div className="flex flex-1 items-center justify-center"><Badge variant="b-load">{t('shell.initializing')}</Badge></div>
  const candidate = signedPct(app.health?.noEventCandidate?.medianDrawdownPct, 2)
  return (
    <div className="flex min-h-0 flex-1">
      <Panel title={t('map.crossSection')} note={`0 symbols · ${t('overview.noBaseline')}`} className="min-w-0 flex-1 border-r border-rule-2">
        <div className="flex h-[38px] shrink-0 items-center gap-2.5 border-b border-rule bg-[#0D1015] px-3"><Label>{t('map.colourBy')}</Label><span className="f">{t('map.emaState')}</span><span className="f">{t('common.sector')}</span><div className="h-4 w-px bg-rule-2" /><Label>{t('common.sector')}</Label>{SECTORS.map((sector) => <span className="f" key={sector}>{tr(sector)}</span>)}<div className="flex-1" /><Badge variant="b-none">{t('map.noBaseline')}</Badge></div>
        <div className="relative min-h-0 flex-1 p-5">
          <svg width="100%" height="100%" viewBox="0 0 1140 820" preserveAspectRatio="none"><rect x="70" y="30" width="1030" height="720" fill="#0A0D11" stroke="#1B212A" />{[150,270,510,630].map((y) => <line key={y} x1="70" y1={y} x2="1100" y2={y} stroke="#12171D" />)}{[276,482,688,894].map((x) => <line key={x} x1={x} y1="30" x2={x} y2="750" stroke="#12171D" />)}<line x1="585" y1="30" x2="585" y2="750" stroke="#232B35" strokeDasharray="3 3" /><line x1="70" y1="390" x2="1100" y2="390" stroke="#232B35" strokeDasharray="3 3" /><text x="585" y="800" textAnchor="middle" fill="#565E6A" fontSize="10.5">{t('map.axisRecovery')}</text><text x="18" y="390" textAnchor="middle" fill="#565E6A" fontSize="10.5" transform="rotate(-90 18 390)">{t('map.axisAlpha')}</text></svg>
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center"><div className="max-w-[560px] border border-rule-2 bg-[rgb(10_13_17_/_92%)] px-[30px] py-[22px] text-center"><div className="text-[13px] font-semibold tracking-[.05em] text-ink-hi">{t('map.noActiveTitle')}</div><div className="mt-[11px] text-[11px] leading-[1.65] text-ink-3">{t('map.noActiveBody')}</div><div className="mt-4 flex justify-center gap-[26px] border-t border-rule pt-[14px]">{[[t('common.monitoring'),t('shell.active'),INK.up],[t('common.universe'),String(app.health?.universe.discovered ?? 0),INK.hi],[t('common.latestCandidate'),candidate,INK.base]].map(([label,value,color]) => <div key={label}><Label>{label}</Label><div className="n mt-2 text-[11.5px]" style={{ color }}>{value}</div></div>)}</div></div></div>
        </div>
      </Panel>
      <div className="flex w-[340px] shrink-0 flex-col bg-panel"><div className="ph"><span className="pt">{t('map.quadrants')}</span><span className="n text-[9.5px] text-ink-3">{t('common.inactive')}</span></div>{QUADRANT_GRID.map((key) => { const meta = quadrantMeta(key); return <div key={key} className="border-b border-rule px-[14px] py-[13px]"><div className="flex items-center gap-2"><span className="h-[7px] w-[7px] border" style={{ borderColor: meta.color }} /><span className="n text-[10.5px] tracking-[.09em]" style={{ color: meta.color }}>{tr(meta.label)}</span><span className="dash ml-auto">—</span></div><div className="mt-2 text-[10px] leading-[1.55] text-ink-3">{tr(meta.blurb)}</div></div> })}<div className="border-b border-rule p-[14px]"><Label>{t('map.axisDefinitions')}</Label><div className="inact mt-2.5">{t('map.recoveryPercentileDefinition')}</div><div className="inact mt-2">{t('map.alphaDefinition')}</div></div><div className="mt-auto border-t border-rule p-[14px]"><div className="inact">{t('map.axesUnavailable')}</div></div></div>
    </div>
  )
}

export default function MarketMapPage() {
  const navigate = useNavigate()
  const { t, tr, locale } = useI18n()
  const [params, setParams] = useSearchParams()
  const { data: activeEvent } = useActiveEvent()
  const repo = useRepository()
  const requestedEventId = params.get('event')
  const archive = usePollingSnapshot(repo.listEventArchive ? () => repo.listEventArchive!(100) : undefined, 'map-events', 60_000, Boolean(requestedEventId))
  const event = requestedEventId ? archive.data?.find((item) => item.id === requestedEventId) ?? null : activeEvent
  const { symbols: watchlist, toggle: toggleWatch } = useWatchlist()
  const [colorBy, setColorBy] = useState<'EMA State' | 'Sector'>('EMA State')
  const mode = params.get('mode') === 'market-structure' ? 'market-structure' : 'recovery'
  const structure = usePollingSnapshot(repo.getMarketStructure ? () => repo.getMarketStructure!() : undefined, 'map-structure', 60_000, mode === 'market-structure')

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
      module={t('shell.marketMap')}
      watchCount={watchlist.length}
      navFooter={
        <div className="border-t border-rule px-3 py-[10px]">
          <Label className="mb-2 block">{t('map.bubbleSize')}</Label>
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
          <Label className="mt-[10px] block">{t('map.notional')}</Label>
        </div>
      }
      status={[
        { key: t('shell.event'), value: mode === 'market-structure' ? (locale === 'zh-TW' ? '不適用' : 'N/A') : event?.id ?? t('shell.none') },
        { key: locale === 'zh-TW' ? '已繪製' : 'Plotted', value: mode === 'market-structure' ? `${structure.data?.coverage.computed ?? 0} / ${structure.data?.coverage.requested ?? 0}` : `${points.length} / ${event?.universeSize ?? 0}` },
        { key: locale === 'zh-TW' ? '篩選' : 'Filter', value: `${t('rotation.liquidity')} ≥ $40M` },
        { key: t('common.lastCalc'), value: snapshot ? `${utcTime(snapshot.computedAt)}:00 UTC` : DASH },
      ]}
      keys={[
        { key: 'Click', action: locale === 'zh-TW' ? '檢視' : 'Inspect' },
        { key: '↵', action: t('symbol.detail') },
        { key: 'C', action: locale === 'zh-TW' ? '顏色模式' : 'Colour mode' },
      ]}
    >
      <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{locale === 'zh-TW' ? '地圖模式' : 'Map mode'}</Label><Chip active={mode === 'recovery'} onClick={() => patch({ mode: null })}>{locale === 'zh-TW' ? '事件恢復' : 'Event Recovery'}</Chip><Chip active={mode === 'market-structure'} onClick={() => patch({ mode: 'market-structure', event: null })}>{locale === 'zh-TW' ? '市場結構' : 'Market Structure'}</Chip></div>
      <SectionBand title={mode === 'market-structure' ? (locale === 'zh-TW' ? '模式 · 市場結構' : 'Mode · Market Structure') : (locale === 'zh-TW' ? '模式 · 事件恢復' : 'Mode · Recovery')} rail={mode === 'market-structure' ? '#A98BE8' : '#C99A3A'} note={mode === 'market-structure' ? (locale === 'zh-TW' ? '價格 × 未平倉量；不需要事件' : 'price × open interest; no event required') : (locale === 'zh-TW' ? '恢復百分位 × 去槓桿 Alpha' : 'recovery percentile × deleveraging alpha')} />
      <SectionRegion rail={mode === 'market-structure' ? '#A98BE8' : '#C99A3A'} className="flex min-h-0 flex-1 flex-col">
      {mode === 'market-structure' ? <>{structure.error ? <ErrorBanner title={locale === 'zh-TW' ? '市場結構地圖無法使用' : 'Market structure map unavailable'} detail={structure.error.message} /> : null}<StructureMap rows={structure.data?.rows ?? []} selected={selected} locale={locale} onSelect={(symbol) => navigate(`/market-structure?symbol=${encodeURIComponent(symbol)}`)} /></> : !event ? <InactiveMarketMap /> : <>
      {error ? <ErrorBanner title={locale === 'zh-TW' ? '市場地圖無法計算' : 'Market map could not be computed'} detail={error.message} /> : null}

      <div className="flex min-h-0 flex-1">
        <Panel
          title={t('map.crossSection')}
          note={`${points.length} ${locale === 'zh-TW' ? '標的' : 'symbols'} · ${locale === 'zh-TW' ? '流動性' : 'liquidity'} ≥ $40M`}
          className="min-w-0 flex-1 border-r border-rule-2"
        >
          <div className="flex h-[38px] shrink-0 items-center gap-[10px] border-b border-rule bg-[#0D1015] px-3">
            <Label>{t('map.colourBy')}</Label>
            <div className="flex gap-1">
              {(['EMA State', 'Sector'] as const).map((m) => (
                <Chip key={m} active={colorBy === m} onClick={() => setColorBy(m)}>
                  {tr(m)}
                </Chip>
              ))}
            </div>
            <div className="h-4 w-px bg-rule-2" />
            <Label>{t('common.sector')}</Label>
            <div className="flex gap-1">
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
            <div className="flex-1" />
            <span className="n text-[10px] text-ink-3">
              {locale === 'zh-TW' ? 'X 恢復百分位 · Y 去槓桿 Alpha · 大小為 24h 名目金額' : 'X recovery percentile · Y deleveraging alpha · size 24h notional'}
            </span>
          </div>
          <div className="min-h-0 flex-1 px-3 pb-2">
            {loading ? (
              <div className="flex h-full items-center justify-center">
                <span className="n text-[10.5px] text-ink-3">{locale === 'zh-TW' ? '正在繪製橫斷面…' : 'Plotting cross-section…'}</span>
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
            <span className="pt">{locale === 'zh-TW' ? '象限分布' : 'Quadrant Breakdown'}</span>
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
            <span className="pt">{locale === 'zh-TW' ? 'EMA 狀態圖例' : 'EMA State Legend'}</span>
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
