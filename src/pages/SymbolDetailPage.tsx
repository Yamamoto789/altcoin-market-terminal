import { zhText } from '@/i18n/labels'
/**
 * Symbol Detail — the deep dive, reached from a row, a bubble or the
 * watchlist. Esc returns to where you came from.
 *
 * Every analytical state on this page (levels, markers, EMA state) is
 * SUPPLIED by the repository. The chart draws them; it does not decide them.
 */

import { useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import {
  Badge,
  EmptyState,
  Label,
  MetricGroup,
  Panel,
  SectionBand,
  SectionRegion,
  StatCell,
} from '@/components/primitives'
import { Icon } from '@/components/primitives/Icon'
import { EventScopeFallback, HistoricalEventRibbon } from '@/components/EventScopeNotice'
import { SnapshotNotice } from '@/components/SnapshotNotice'
import { MarkerLegend, PriceChart, type CrosshairBar } from '@/components/charts/PriceChart'
import {
  RS_COLORS,
  RecoveryPathChart,
  RelativeStrengthChart,
} from '@/components/charts/Statistical'
import { useEventScope, useEventStructure, usePollingSnapshot, useSymbolDetail, type AsyncResult } from '@/data/hooks'
import { isNotFound } from '@/data/errors'
import { useDataSource, useRepository } from '@/data/repository'
import { useEventVerdict } from '@/data/app-state'
import { useWatchlist } from '@/data/watchlist'
import { useHotkeys } from '@/lib/hotkeys'
import { useBack } from '@/lib/navigation'
import { useI18n } from '@/i18n'
import { metricGroups } from '@/design/metricGroups'
import {
  INK,
  STRUCTURE_BADGE,
  crashClass,
  emaClass,
  emaDefinition,
  emaShort,
  recoveryClass,
  recoveryColor,
  recoveryLabel,
  tone,
} from '@/design/state'
import {
  DASH,
  hours,
  imbalance,
  notional,
  pct,
  percentile,
  price as fmtPrice,
  signedPct,
  sigma,
  snapshotStamp,
} from '@/design/format'
import type { RecoveryLevel, SymbolDetail } from '@contracts/types'
import type { AlwaysOnSymbol, Opportunity, RelativeValueSnapshot, StructureDetail } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

const LEVEL_META: Record<string, { label: string; color: string; order: number }> = {
  FOMO_HIGH: { label: 'FOMO high', color: '#E4EAF2', order: 0 },
  R100: { label: 'Recovery 100%', color: '#3E4A56', order: 1 },
  R80: { label: 'Recovery 80%', color: '#3EB88C', order: 2 },
  R50: { label: 'Recovery 50%', color: '#C99A3A', order: 3 },
  R25: { label: 'Recovery 25%', color: '#CE7A45', order: 4 },
  STRUCTURAL_LOW: { label: 'Structural low', color: '#B84F49', order: 5 },
  WICK_LOW: { label: 'Wick low', color: '#7A3733', order: 6 },
}

function levelKey(l: RecoveryLevel) {
  if (l.kind === 'RECOVERY') return `R${l.pct}`
  if (l.kind === 'FOMO_HIGH') return 'FOMO_HIGH'
  return l.kind
}

function StructureLevels({ detail }: { detail: SymbolDetail }) {
  const { t } = useI18n()
  const { asset, series } = detail
  const rows = useMemo(() => {
    const fromLevels = series.levels.map((l) => {
      const key = levelKey(l)
      const meta = LEVEL_META[key] ?? { label: key, color: INK.faint, order: 9 }
      return { label: meta.label, color: meta.color, price: l.price, order: meta.order }
    })
    // The FOMO high and R100 are the same price by definition; the canvas
    // lists both so the reader can see that they coincide.
    if (!fromLevels.some((r) => r.order === 1)) {
      fromLevels.push({
        label: 'Recovery 100%',
        color: LEVEL_META.R100.color,
        price: asset.crash.fomoHigh,
        order: 1,
      })
    }
    fromLevels.push(
      { label: 'EMA20', color: INK.ema20, price: asset.trend.ema20, order: 7 },
      { label: 'EMA200', color: INK.ema200, price: asset.trend.ema200, order: 8 },
    )
    return fromLevels.sort((a, b) => a.order - b.order)
  }, [series.levels, asset])

  return (
    <>
      <div className="ph">
        <span className="pt">{t('symbol.structureLevels')}</span>
        <span className="n text-[9.5px] text-ink-3">{t('symbol.distanceFromLast')}</span>
      </div>
      {rows.map((r) => {
        const d = ((asset.lastPrice - r.price) / r.price) * 100
        return (
          <div
            key={r.label}
            className="flex h-[23px] items-center gap-2 border-b border-[#0F1318] px-3 compact:h-9"
          >
            <span className="block h-[2px] w-[11px] shrink-0" style={{ background: r.color }} />
            <span className="flex-1 font-sans text-[10px] leading-none text-ink-2">{r.label}</span>
            <span className="n w-[82px] text-right text-[10.5px] text-ink-hi">
              {fmtPrice(r.price)}
            </span>
            <span
              className="n w-14 text-right text-[10px]"
              style={{ color: d > 0 ? INK.up : INK.down }}
            >
              {signedPct(d)}
            </span>
          </div>
        )
      })}
    </>
  )
}

type SectionState = 'PRESENT' | 'STALE' | 'ABSENT' | 'LOADING' | 'ERROR'
const SECTION_BADGE: Record<SectionState, string> = {
  PRESENT: 'q-fresh', STALE: 'q-stale', ABSENT: 'b-none', LOADING: 'b-load', ERROR: 'b-err',
}

/** ABSENT is an answer from the backend; no answer at all is LOADING or ERROR. */
function sectionState(result: AsyncResult<unknown>, present: boolean): SectionState {
  if (present) return result.error || result.snapshot?.stale ? 'STALE' : 'PRESENT'
  if (result.error && !isNotFound(result.error)) return 'ERROR'
  return result.loading ? 'LOADING' : 'ABSENT'
}

function UnifiedSections({ symbol, current, structure, relative, opportunity, eventDetail, eventState, historical, onWatch, watched, watchLocked }: {
  symbol: string
  current: AsyncResult<AlwaysOnSymbol>
  structure: AsyncResult<StructureDetail>
  relative: AsyncResult<RelativeValueSnapshot>
  opportunity: Opportunity | null
  eventDetail: SymbolDetail | null
  eventState: SectionState
  historical: boolean
  onWatch: () => void
  watched: boolean
  watchLocked: boolean
}) {
  const { locale, t } = useI18n()
  const navigate = useNavigate()
  const zh = locale !== 'en'
  const market = current.data
  const state = structure.data?.state ?? null
  const comparison = relative.data?.comparisons[0] ?? null
  const marketState = sectionState(current, market !== null)
  const structureState = sectionState(structure, state !== null)
  const relativeState = sectionState(relative, Boolean(relative.data && relative.data.coverage.perpetualFeeds >= 2 && comparison))
  const eventLabel = historical ? 'HISTORICAL_EVENT' : 'ACTIVE_EVENT'
  const note = (value: SectionState, present: string) => (value === 'PRESENT' ? present : enumLabel(value, locale))
  const missing: Record<Exclude<SectionState, 'PRESENT' | 'STALE'>, string> = {
    ABSENT: zh ? zhText(locale, '目前沒有此標的的資料。') : 'The backend has no data for this symbol.',
    LOADING: zh ? zhText(locale, '載入中…') : 'Loading…',
    ERROR: zh ? zhText(locale, '無法讀取資料，請稍後重試。') : 'The read failed, so whether data exists is unknown.',
  }
  const explain = (value: SectionState, absent = missing.ABSENT) =>
    value === 'ABSENT' ? absent : value === 'LOADING' || value === 'ERROR' ? missing[value] : ''
  const sections: { key: string; state: SectionState }[] = [
    { key: zh ? zhText(locale, '價格與收復率') : 'PRICE / RECOVERY', state: marketState },
    { key: zh ? zhText(locale, '市場結構') : 'MARKET STRUCTURE', state: structureState },
    { key: zh ? zhText(locale, '部位狀況') : 'POSITIONING', state: structureState },
    { key: zh ? zhText(locale, '事件概況') : 'EVENT CONTEXT', state: eventState },
    { key: zh ? zhText(locale, '相對價值') : 'RELATIVE VALUE', state: relativeState },
  ]
  return <>
    <div className="m-strip flex h-[30px] shrink-0 border-b border-rule-2 bg-panel-2">{sections.map((section) => <div className="flex flex-1 items-center gap-2 border-r border-rule px-3 last:border-r-0 compact:py-2" key={section.key}><span className="n text-[9.5px] text-ink-2">{section.key}</span><Badge variant={SECTION_BADGE[section.state]}>{enumLabel(section.state, locale)}</Badge></div>)}</div>
    <SectionBand title={zh ? zhText(locale, '價格與收復率') : 'Price / Recovery'} rail="#C99A3A" note={note(marketState, t('symbol.currentMarket'))} />
    <SectionRegion rail="#C99A3A" className="shrink-0 bg-panel p-3"><div className="flex items-center gap-6 compact:flex-wrap compact:gap-y-2"><div><Label>{t('symbol.currentMarket')}</Label><div className="mt-2 n text-[18px] text-ink-hi">{fmtPrice(market?.lastClose)}</div></div><div className="n text-[10px] text-ink-2">24H {signedPct(market?.returnsPct.h24)} · 6H {signedPct(market?.returnsPct.h6)}</div><div className="text-[9.5px] text-ink-3">{eventDetail ? `${zh ? zhText(locale, '事件後反彈') : 'Event recovery'} ${pct(eventDetail.asset.recovery.recoveryPct)}` : (zh ? zhText(locale, '尚無可用的反彈基準') : 'No event-recovery baseline')}</div><button type="button" className="btn ml-auto" disabled={watchLocked} onClick={onWatch}>{watched ? t('symbol.watching') : t('symbol.watch')}</button></div></SectionRegion>
    <SectionBand title={zh ? zhText(locale, '市場結構') : 'Market Structure'} rail="#A98BE8" note={state ? enumLabel(state.state, locale) : enumLabel(structureState, locale)} />
    <SectionRegion rail="#A98BE8" className="shrink-0 bg-panel p-3"><div className="flex items-center gap-4 compact:flex-wrap">{state ? <Badge variant={STRUCTURE_BADGE[state.state]}>{enumLabel(state.state, locale)}</Badge> : <Badge variant={SECTION_BADGE[structureState]}>{enumLabel(structureState, locale)}</Badge>}<span className="n text-[9.5px] text-ink-3">{state ? state.reasonCodes.join(' · ') || DASH : explain(structureState)}</span><button type="button" className="btn ml-auto" onClick={() => navigate(`/market-structure?symbol=${encodeURIComponent(symbol)}`)}>{zh ? zhText(locale, '判定依據') : 'Evidence'}</button></div></SectionRegion>
    <SectionBand title={zh ? zhText(locale, '部位狀況') : 'Positioning'} rail="#5B93C4" note={note(structureState, t('symbol.backendFields'))} />
    <SectionRegion rail="#5B93C4" className="grid shrink-0 grid-cols-4 bg-panel compact:grid-cols-2">{[['OI Δ', signedPct(state?.openInterest.changePct)], [t('symbol.funding'), state?.funding.rate == null ? DASH : pct(state.funding.rate * 100, 4)], [t('symbol.taker'), imbalance(state?.takerFlow.imbalance)], [t('symbol.liquidationCoverage'), state?.liquidations.coverage ?? DASH]].map(([key, value]) => <div className="border-r border-rule p-3 last:border-r-0" key={key}><Label>{key}</Label><div className="n mt-2">{value}</div></div>)}</SectionRegion>
    <SectionBand title={zh ? zhText(locale, '事件概況') : 'Event Context'} rail="#C99A3A" note={eventDetail ? enumLabel(eventLabel, locale) : enumLabel(eventState, locale)} />
    <SectionRegion rail="#C99A3A" className="shrink-0 bg-panel p-3">{eventDetail ? <div className="grid grid-cols-4 gap-px compact:grid-cols-2 compact:gap-y-4">{[['Drawdown', signedPct(eventDetail.asset.crash.drawdownPct)], ['Recovery', pct(eventDetail.asset.recovery.recoveryPct)], ['Alpha', signedPct(eventDetail.asset.relative.deleveragingAlphaPct)], ['Rank', `#${eventDetail.asset.recovery.recoveryRank}`]].map(([key, value]) => <div className="border-r border-rule px-3" key={key}><Label>{key}</Label><div className="n mt-2">{value}</div></div>)}</div> : <div className="inact">{explain(eventState, zh ? zhText(locale, '目前沒有進行中的事件，或此標的未納入事件樣本。') : 'No active event, or this symbol is outside the event sample.')}</div>}</SectionRegion>
    <SectionBand title={zh ? zhText(locale, '相對價值') : 'Relative Value'} rail="#74ADDA" note={comparison ? `${comparison.venueA} ↔ ${comparison.venueB}` : enumLabel(relativeState, locale)} />
    <SectionRegion rail="#74ADDA" className="shrink-0 bg-panel p-3">{comparison ? <div className="flex items-center gap-5 text-[10px] compact:flex-wrap"><span className="n text-ink-hi">{comparison.venueA} ↔ {comparison.venueB}</span><span className="n text-ink-2">Raw {pct(comparison.rawMidSpreadPct, 3)}</span><span className="n text-ink-2">Exec {pct(comparison.bestDirection?.executableSpreadPct, 3)}</span><Badge variant={comparison.quality.status === 'GOOD' ? 'q-fresh' : 'q-partial'}>{enumLabel(comparison.quality.status, locale)}</Badge>{opportunity ? <button type="button" className="btn ml-auto" onClick={() => navigate(`/arbitrage/cross-exchange/${encodeURIComponent(opportunity.id)}`)}><Badge variant={opportunity.classification === 'ACTIONABLE' ? 'cls-act' : 'cls-theo'}>{enumLabel(opportunity.classification, locale)}</Badge></button> : null}</div> : <div className="inact">{explain(relativeState, zh ? zhText(locale, '此資產在追蹤範圍內不足兩家交易所可供比較。') : 'Fewer than two venues list this asset.')}</div>}</SectionRegion>
  </>
}

/** Keyed by symbol: no crosshair, scroll or view state carries over to another one. */
export default function SymbolDetailPage() {
  const symbol = (useParams().symbol ?? '').toUpperCase()
  const [params] = useSearchParams()
  return <SymbolDetailView key={JSON.stringify([symbol, params.get('event')])} symbol={symbol} />
}

const ORIGINS: Record<string, string> = { map: '/map', watchlist: '/watchlist', overview: '/overview', rotation: '/rotation' }

function SymbolDetailView({ symbol }: { symbol: string }) {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const { t, locale } = useI18n()
  const zh = locale !== 'en'
  const repo = useRepository()
  const scope = useEventScope(params.get('event'))
  const { event, historical } = scope
  const archive = useEventStructure(scope)
  const detailResult = useSymbolDetail(event?.id, symbol, scope.revision, historical)
  const { data: detail, loading, error } = detailResult
  const archivedState = archive.data && archive.data.barCloseAt === detailResult.snapshot?.computedAt
    ? archive.data.rows.find(row => row.symbol === symbol) : undefined
  const currentResult = usePollingSnapshot(repo.getMarketSymbol ? () => repo.getMarketSymbol!(symbol) : undefined, `symbol-current:${symbol}`, 60_000, !historical && Boolean(repo.getMarketSymbol))
  const structureResult = usePollingSnapshot(repo.getMarketStructureSymbol ? () => repo.getMarketStructureSymbol!(symbol) : undefined, `symbol-structure:${symbol}`, 30_000, !historical && Boolean(repo.getMarketStructureSymbol))
  const assetKey = currentResult.data?.base ?? symbol.replace(/(?:USDT|USDC|USD)$/i, '')
  const relativeResult = usePollingSnapshot(repo.getRelativeValueAsset ? () => repo.getRelativeValueAsset!(assetKey) : undefined, `symbol-relative:${assetKey}`, 30_000, !historical && Boolean(repo.getRelativeValueAsset))
  // Only the classification badge is shown here; the scanner page has its own cadence.
  const opportunities = usePollingSnapshot(repo.getOpportunities ? () => repo.getOpportunities!('CROSS_EXCHANGE') : undefined, 'symbol-opportunities', 10_000, !historical && Boolean(repo.getOpportunities))
  const opportunity = opportunities.data?.find((row) => row.asset === assetKey) ?? null
  const watchlist = useWatchlist()
  const verdict = useEventVerdict()
  const eventText = event?.id ?? t(historical || verdict === 'UNKNOWN' ? 'shell.unknown' : verdict === 'PENDING' ? 'shell.pending' : 'shell.none')
  const [bar, setBar] = useState<CrosshairBar | null>(null)

  const origin = ORIGINS[params.get('from') ?? ''] ?? '/rotation'
  const back = useBack(`${origin}?${new URLSearchParams({ symbol, ...(historical && event ? { event: event.id } : {}) })}`)
  const returnToCurrent = () => setParams((prev) => {
    const next = new URLSearchParams(prev)
    next.delete('event')
    return next
  }, { replace: true })
  const toggleWatch = () => watchlist.toggle(symbol)
  const live = useDataSource() === 'live'
  const openAlert = () => navigate(`/alerts?symbol=${encodeURIComponent(symbol)}`)
  useHotkeys({ Escape: back, w: toggleWatch })

  // A symbol outside the event sample is a valid answer; a failed read is not.
  const outsideEvent = isNotFound(error)
  const sections = (eventDetail: SymbolDetail | null) => (
    <UnifiedSections
      symbol={symbol}
      current={currentResult}
      structure={structureResult}
      relative={relativeResult}
      opportunity={opportunity}
      eventDetail={eventDetail}
      eventState={event ? sectionState(detailResult, eventDetail !== null) : scope.error ? 'ERROR' : scope.loading ? 'LOADING' : 'ABSENT'}
      historical={historical}
      onWatch={toggleWatch}
      watched={watchlist.has(symbol)}
      watchLocked={watchlist.locked(symbol)}
    />
  )

  const asset = detail?.asset
  const groups = useMemo(() => (asset ? metricGroups(asset) : []), [asset])
  const recInk = asset ? recoveryColor(asset.recovery.recoveryPct) : INK.base

  const readout = useMemo(() => {
    const i = (detail?.series.candles.length ?? 0) - 1
    if (!detail || i < 0) return null
    const last = detail.series.candles[i]
    return (
      bar ?? {
        o: last.o,
        h: last.h,
        l: last.l,
        c: last.c,
        ema20: detail.series.ema20[i],
        ema200: detail.series.ema200[i],
      }
    )
  }, [detail, bar])

  return (
    <AppShell
      module={t('symbol.detail')}
      navFooter={
        detail ? (
          <div className="border-t border-rule px-3 py-[11px]">
            <Label className="mb-2 block">{t('symbol.chartLayers')}</Label>
            {[
              { k: 'EMA20', c: INK.ema20, v: fmtPrice(detail.asset.trend.ema20) },
              { k: 'EMA200', c: INK.ema200, v: fmtPrice(detail.asset.trend.ema200) },
              { k: t('symbol.fomoHigh'), c: '#3E4A56', v: fmtPrice(detail.asset.crash.fomoHigh) },
              { k: t('symbol.recoveryLevels'), c: INK.amber, v: '25/50/80' },
              { k: t('symbol.structuralLow'), c: '#B84F49', v: fmtPrice(detail.asset.crash.structuralLow) },
              { k: t('symbol.wickLow'), c: '#7A3733', v: fmtPrice(detail.asset.crash.wickLow) },
            ].map((l) => (
              <div key={l.k} className="flex items-center gap-[7px] py-[3.5px]">
                <span className="block h-[2px] w-3 shrink-0" style={{ background: l.c }} />
                <span className="n flex-1 text-[9.5px] text-ink-2">{l.k}</span>
                <span className="n text-[9.5px] text-ink-3">{l.v}</span>
              </div>
            ))}
          </div>
        ) : undefined
      }
      status={[
        { key: t('common.symbol'), value: symbol },
        { key: t('common.interval'), value: detail?.series.interval ?? '15m' },
        { key: t('symbol.bars'), value: detail ? String(detail.series.candles.length) : currentResult.data ? t('symbol.current') : DASH },
        { key: t('shell.event'), value: eventText },
        { key: t('common.lastCalc'), value: snapshotStamp((detailResult.snapshot ?? currentResult.snapshot)?.computedAt) },
      ]}
      keys={[
        { key: 'Esc', action: t('common.back') },
        { key: 'W', action: t('shell.watchlist') },
      ]}
    >
      <HistoricalEventRibbon scope={scope} onReturn={returnToCurrent} />
      <SnapshotNotice
        title={zh ? (locale === 'zh-CN' ? `${symbol} 部分数据无法更新` : `${symbol} 部分資料無法更新`) : `Some ${symbol} data could not be refreshed`}
        results={(historical ? [detailResult, archive] : [detailResult, currentResult, structureResult, relativeResult, opportunities]).filter((result) => !isNotFound(result.error))}
      />

      {historical && !event ? (
        <EventScopeFallback scope={scope} onReturn={returnToCurrent} />
      ) : historical && error && !detail ? (
        <EmptyState
          title={zh ? zhText(locale, '沒有可顯示的事件資料') : 'EVENT DATA UNAVAILABLE'}
          body={outsideEvent
            ? (zh ? (locale === 'zh-CN' ? `这个事件没有 ${symbol} 的存档。` : `這個事件沒有 ${symbol} 的存檔。`) : `No archived record for ${symbol} in this event.`)
            : (zh ? zhText(locale, '暫時無法讀取事件存檔。') : 'Could not load this event archive.')}
          actions={<button type="button" className="btn" onClick={back}>{t('common.back')}</button>}
        />
      ) : !event || (error && !detail) ? (
        currentResult.data ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="m-wrap flex h-[92px] shrink-0 items-center border-b border-rule-2 bg-panel px-[18px]">
              <button type="button" onClick={back} className="mr-4 cursor-pointer" aria-label={t('common.back')}><Icon name="arrowLeft" size={12} color={INK.dim} /></button>
              <div><div className="n text-[23px] text-ink-hi">{symbol}</div><div className="mt-2 n text-[10px] text-ink-3">{currentResult.data.base} · USDT-M PERP · {eventText}</div></div>
              {live && <button type="button" className="btn ml-auto" onClick={openAlert}>{t('symbol.alert')}</button>}
              <div className="ml-5 n text-[21px] text-ink-hi">{fmtPrice(currentResult.data.lastClose)}</div>
            </div>
            {sections(null)}
            <div className="flex flex-1 items-center justify-center bg-[#090C10] text-[10px] text-ink-3">
              {event
                ? outsideEvent
                  ? (zh ? zhText(locale, '此標的不在這個事件的樣本中；當前市場資料仍可使用。') : 'This symbol is outside the event sample; current-market data remains available.')
                  : (zh ? zhText(locale, '無法讀取此標的的事件詳情；當前市場資料仍可使用。') : 'Event detail for this symbol could not be read; current-market data remains available.')
                : t(verdict === 'PENDING' ? 'overview.pendingBody' : verdict === 'UNKNOWN' ? 'overview.unknownBody' : 'symbol.noEventBody')}
            </div>
          </div>
        ) : currentResult.loading ? (
          <div className="flex flex-1 items-center justify-center"><Badge variant="b-load">{t('shell.initializing')}</Badge></div>
        ) : isNotFound(currentResult.error) ? (
          <EmptyState
            title={zh ? zhText(locale, '標的不存在或不在追蹤範圍') : 'SYMBOL NOT FOUND'}
            body={zh ? (locale === 'zh-CN' ? `目前未跟踪 ${symbol}。` : `目前未追蹤 ${symbol}。`) : `${symbol} is not in the backend's current market universe.`}
            actions={<button type="button" className="btn" onClick={back}>{t('common.back')}</button>}
          />
        ) : (
          <EmptyState
            title={zh ? zhText(locale, '無法讀取標的資料') : 'SYMBOL DATA UNAVAILABLE'}
            body={zh ? (locale === 'zh-CN' ? `读取失败，无法判定 ${symbol} 是否存在。` : `讀取失敗，無法判定 ${symbol} 是否存在。`) : `The read failed, so whether ${symbol} exists is unknown.`}
            actions={<button type="button" className="btn" onClick={back}>{t('common.back')}</button>}
          />
        )
      ) : loading || !detail || !asset || !readout ? (
        <div className="flex flex-1 items-center justify-center">
          <span className="n text-[10.5px] text-ink-3">{t('symbol.loading')}</span>
        </div>
      ) : (
        <>
          {/* ── symbol header ─────────────────────────────────────── */}
          <div className="flex h-[92px] shrink-0 items-stretch border-b border-rule-2 bg-panel compact:h-auto compact:flex-col">
            <div className="flex w-[330px] compact:w-auto shrink-0 flex-col justify-center gap-[9px] px-[18px] py-3">
              <div className="flex items-baseline gap-[10px] compact:flex-wrap compact:items-center">
                <button
                  type="button"
                  onClick={back}
                  className="mr-1 cursor-pointer compact:-ml-3 compact:flex compact:h-11 compact:w-11 compact:items-center compact:justify-center"
                  aria-label="Back"
                >
                  <Icon name="arrowLeft" size={12} color={INK.dim} />
                </button>
                <span className="n text-[23px] font-semibold tracking-[0.01em] text-ink-hi">
                  {asset.symbol}
                </span>
                <span className="n text-[10px] text-ink-3">{asset.sector} · USDT-M PERP</span>
              </div>
              <div className="flex items-baseline gap-[10px] compact:flex-wrap">
                <span className="n text-[19px] text-ink-hi">{fmtPrice(asset.lastPrice)}</span>
                <span className={`n text-[13px] ${tone(asset.change24hPct)}`}>
                  {signedPct(asset.change24hPct)}
                </span>
                <span className="n text-[10px] text-ink-3">24h</span>
                <span className="n text-[10px] text-ink-3">
                  · vol {notional(asset.quoteVolume24h)}
                </span>
              </div>
            </div>
            <div className="m-stats flex flex-1 items-stretch">
              <StatCell
                label={t('symbol.recovery')}
                value={pct(asset.recovery.recoveryPct)}
                sub={`max ${pct(asset.recovery.maxRecoveryPct)}`}
                color={recInk}
                size={17}
              />
              <StatCell
                label={t('symbol.recoveryRank')}
                value={`#${asset.recovery.recoveryRank}`}
                sub={`of ${event?.universeSize ?? DASH} · P${percentile(
                  asset.recovery.recoveryPercentile,
                )}`}
                size={17}
              />
              <StatCell
                label={t('symbol.sectorRank')}
                value={`#${asset.relative.sectorRank}`}
                sub={`${asset.sector} · of ${asset.relative.sectorSize}`}
                size={17}
              />
              <StatCell
                label={t('symbol.drawdown')}
                value={signedPct(asset.crash.drawdownPct)}
                sub={`wick ${signedPct(asset.crash.wickDrawdownPct)}`}
                color={INK.down}
                size={17}
              />
              <StatCell
                label={t('symbol.alpha')}
                value={signedPct(asset.relative.deleveragingAlphaPct)}
                sub={`${sigma(asset.relative.alphaZ)} cross-section`}
                color={asset.relative.deleveragingAlphaPct > 0 ? INK.up : INK.down}
                size={17}
              />
              <StatCell
                label="T80"
                value={hours(asset.recovery.t80Hours)}
                sub={asset.recovery.t80Hours === null ? 'never reached' : 'to 80% recovery'}
                color={asset.recovery.t80Hours === null ? INK.faint : INK.hi}
                size={17}
              />
            </div>
            <div className="flex w-[214px] shrink-0 flex-col justify-center gap-2 border-l border-rule px-[14px] py-3 compact:w-auto compact:border-t compact:border-l-0">
              <div className="flex flex-wrap gap-[5px]">
                <Badge
                  variant={emaClass(asset.trend.state)}
                  style={{ fontSize: 10, padding: '4px 6px' }}
                  title={emaDefinition(asset.trend.state)}
                >
                  {emaShort(asset.trend.state)}
                </Badge>
                <Badge
                  variant={recoveryClass(asset.recovery.state)}
                  style={{ fontSize: 10, padding: '4px 6px' }}
                >
                  {recoveryLabel(asset.recovery.state)}
                </Badge>
                <Badge
                  variant={crashClass(asset.crash.severity)}
                  style={{ fontSize: 10, padding: '4px 6px' }}
                >
                  {asset.crash.severity}
                </Badge>
              </div>
              <div className="mt-[2px] flex gap-[7px]">
                <button
                  type="button"
                  className="btn pri flex-1"
                  disabled={watchlist.locked(symbol)}
                  onClick={toggleWatch}
                >
                  {watchlist.has(symbol) ? t('symbol.watching') : t('symbol.watchlistAction')}
                </button>
                {live && <button type="button" className="btn" onClick={openAlert}>
                  {t('symbol.alert')}
                </button>}
              </div>
            </div>
          </div>

          {historical ? (
            <section className="shrink-0 border-b border-rule bg-panel px-4 py-3 text-xs">
              <div className="flex flex-wrap items-center gap-4">
                <Label>{zh ? zhText(locale, '事件當時的市場結構') : 'Archived market structure'}</Label>
                {archivedState ? <>
                  <Badge variant={STRUCTURE_BADGE[archivedState.state]}>{enumLabel(archivedState.state, locale)}</Badge>
                  <span>OI Δ {signedPct(archivedState.openInterest.changePct)}</span>
                  <span>{t('symbol.funding')} {archivedState.funding.rate == null ? DASH : pct(archivedState.funding.rate * 100, 4)}</span>
                  <span>{t('symbol.taker')} {imbalance(archivedState.takerFlow.imbalance)}</span>
                  <span>{t('symbol.liquidationCoverage')} {archivedState.liquidations.coverage}</span>
                  <span>{zh ? zhText(locale, '觀測時間') : 'Observed'} {snapshotStamp(archivedState.evaluatedAt)}</span>
                </> : <span>{archive.loading ? t('scope.loading') : archive.error ? DASH :
                  (zh ? zhText(locale, '這份快照未記錄該幣種當時的市場結構。') : 'No matching structure was recorded for this symbol.')}</span>}
              </div>
            </section>
          ) : live && sections(detail)}

          <div className="flex min-h-0 flex-1 m-stack">
            {/* ── chart column ────────────────────────────────────── */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-rule-2 bg-panel">
              <div className="ph h-[30px]">
                <div className="flex items-center gap-[14px] compact:flex-wrap compact:gap-y-1">
                  <span className="n text-[11px] font-medium text-ink-hi">{asset.symbol}</span>
                  <span className="iv on cursor-default">{detail.series.interval}</span>
                  <span className="n text-[10px] text-ink-2">
                    O {fmtPrice(readout.o)} H {fmtPrice(readout.h)} L {fmtPrice(readout.l)} C{' '}
                    {fmtPrice(readout.c)}
                  </span>
                  <span className="n text-[10px]" style={{ color: INK.ema20 }}>
                    EMA20 {fmtPrice(readout.ema20)}
                  </span>
                  <span className="n text-[10px]" style={{ color: INK.ema200 }}>
                    EMA200 {fmtPrice(readout.ema200)}
                  </span>
                </div>
                <div className="flex items-center gap-3 compact:flex-wrap">
                  <span className="n text-[9.5px] text-ink-3">
                    recovery levels 25 / 50 / 80 / 100
                  </span>
                  <span className="n text-[9.5px] text-ink-3">
                    {detail.series.candles.length} bars
                  </span>
                </div>
              </div>

              <div className="m-chart min-h-0 flex-1">
                <PriceChart series={detail.series} height={640} onCrosshair={setBar} />
              </div>

              <MarkerLegend series={detail.series} />

              <div className="flex h-[192px] shrink-0 border-t border-rule-2 m-stack">
                <Panel
                  title={t('symbol.relativeStrength')}
                  note="normalised at crash low = 100"
                  className="min-w-0 flex-1 basis-0 border-r border-rule-2"
                >
                  <div className="flex-1 px-3 pt-[10px]">
                    <RelativeStrengthChart
                      series={detail.relativeStrength}
                      symbolColor={recInk}
                      height={112}
                    />
                  </div>
                  <div className="flex gap-0 px-3 pt-1 pb-[10px]">
                    {[
                      {
                        k: asset.base,
                        c: recInk,
                        v: detail.relativeStrength.symbol.at(-1),
                      },
                      { k: 'BTC', c: RS_COLORS.btc, v: detail.relativeStrength.btc.at(-1) },
                      { k: 'ETH', c: RS_COLORS.eth, v: detail.relativeStrength.eth.at(-1) },
                      {
                        k: 'Sector median',
                        c: RS_COLORS.sector,
                        v: detail.relativeStrength.sectorMedian.at(-1),
                      },
                    ].map((l) => (
                      <div key={l.k} className="flex flex-1 flex-col gap-1">
                        <div className="flex items-center gap-[6px]">
                          <span
                            className="block h-[2px] w-[11px]"
                            style={{ background: l.c }}
                          />
                          <span className="n text-[9.5px] text-ink-2">{l.k}</span>
                        </div>
                        <span className="n text-[12px]" style={{ color: l.c }}>
                          {l.v?.toFixed(1) ?? DASH}
                        </span>
                      </div>
                    ))}
                  </div>
                </Panel>

                <Panel
                  title={t('symbol.recoveryPath')}
                  note="hours from crash low"
                  className="min-w-0 flex-1 basis-0"
                >
                  <div className="flex min-h-0 flex-1">
                    <div className="w-[196px] shrink-0 border-r border-rule py-2 compact:w-[212px]">
                      {(
                        [
                          { k: 'CRASH LOW', t: 0 as number | null, level: 0 },
                          { k: 'T25', t: asset.recovery.t25Hours, level: 25 },
                          { k: 'T50', t: asset.recovery.t50Hours, level: 50 },
                          { k: 'T80', t: asset.recovery.t80Hours, level: 80 },
                          { k: 'T100', t: asset.recovery.t100Hours, level: 100 },
                        ] as const
                      ).map((s, i, arr) => {
                        const reached = s.t !== null
                        const ink = reached
                          ? s.level === 0
                            ? '#B84F49'
                            : recoveryColor(s.level)
                          : INK.off
                        const prev = arr
                          .slice(0, i)
                          .reverse()
                          .find((p) => p.t !== null)
                        const delta =
                          reached && prev && prev.t !== null && i > 0
                            ? `+${((s.t as number) - (prev.t as number)).toFixed(1)}h`
                            : reached
                              ? ''
                              : 'not hit'
                        return (
                          <div key={s.k} className="flex items-center gap-2 px-3 py-[4.5px]">
                            <span
                              className="block h-[6px] w-[6px] shrink-0 rounded-full"
                              style={{ background: ink }}
                            />
                            <span
                              className="n w-[52px] text-[10px] compact:w-auto compact:whitespace-nowrap"
                              style={{ color: reached ? INK.base : INK.faint }}
                            >
                              {s.k}
                            </span>
                            <span
                              className="n flex-1 text-right text-[11px]"
                              style={{ color: ink }}
                            >
                              {s.level === 0 ? '0.0h' : hours(s.t)}
                            </span>
                            <span className="n w-11 text-right text-[9.5px] text-ink-3 compact:w-auto compact:min-w-11 compact:whitespace-nowrap">
                              {delta}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                    <div className="min-w-0 flex-1 px-3 pt-2">
                      <RecoveryPathChart
                        path={detail.recoveryPath}
                        recoveryPct={asset.recovery.recoveryPct}
                        milestones={[
                          { level: 25, hours: asset.recovery.t25Hours },
                          { level: 50, hours: asset.recovery.t50Hours },
                          { level: 80, hours: asset.recovery.t80Hours },
                          { level: 100, hours: asset.recovery.t100Hours },
                        ]}
                      />
                    </div>
                  </div>
                </Panel>
              </div>
            </div>

            {/* ── metrics column ──────────────────────────────────── */}
            <div className="flex w-[380px] shrink-0 flex-col overflow-auto bg-panel compact:w-auto">
              <StructureLevels detail={detail} />
              {groups.map((g) => (
                <MetricGroup
                  key={g.title}
                  title={g.title}
                  accent={g.accent}
                  note={g.note}
                  rows={g.rows}
                />
              ))}
              <div className="border-t border-rule px-3 py-[10px]">
                <span className="n text-[9.5px] leading-[1.5] text-ink-3">
                  Last computed {snapshotStamp(detail.asset.updatedAt)} · all states supplied by the
                  repository, none derived in the client.
                </span>
              </div>
            </div>
          </div>
        </>
      )}
    </AppShell>
  )
}
