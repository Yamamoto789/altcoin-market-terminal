/**
 * Symbol Detail — the deep dive, reached from a row, a bubble or the
 * watchlist. Esc returns to where you came from.
 *
 * Every analytical state on this page (levels, markers, EMA state) is
 * SUPPLIED by the repository. The chart draws them; it does not decide them.
 */

import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import {
  Badge,
  ErrorBanner,
  EmptyState,
  Label,
  MetricGroup,
  Panel,
  SectionBand,
  SectionRegion,
  StatCell,
} from '@/components/primitives'
import { Icon } from '@/components/primitives/Icon'
import { MarkerLegend, PriceChart, type CrosshairBar } from '@/components/charts/PriceChart'
import {
  RS_COLORS,
  RecoveryPathChart,
  RelativeStrengthChart,
} from '@/components/charts/Statistical'
import { useActiveEvent, usePollingSnapshot, useSymbolDetail, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { metricGroups } from '@/design/metricGroups'
import {
  INK,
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
  notional,
  pct,
  percentile,
  price as fmtPrice,
  signedPct,
  sigma,
  utcTime,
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
            className="flex h-[23px] items-center gap-2 border-b border-[#0F1318] px-3"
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

function UnifiedSections({ symbol, current, structure, relative, opportunity, eventDetail, onWatch, watched }: {
  symbol: string
  current: AlwaysOnSymbol | null
  structure: StructureDetail | null
  relative: RelativeValueSnapshot | null
  opportunity: Opportunity | null
  eventDetail: SymbolDetail | null
  onWatch: () => void
  watched: boolean
}) {
  const { locale, t } = useI18n()
  const navigate = useNavigate()
  const zh = locale === 'zh-TW'
  const state = structure?.state
  const comparison = relative?.comparisons[0] ?? null
  const sections = [
    { key: zh ? '價格 / 恢復' : 'PRICE / RECOVERY', present: Boolean(current), color: '#C99A3A' },
    { key: zh ? '市場結構' : 'MARKET STRUCTURE', present: Boolean(state), color: '#A98BE8' },
    { key: zh ? '部位狀況' : 'POSITIONING', present: Boolean(state), color: '#5B93C4' },
    { key: zh ? '事件脈絡' : 'EVENT CONTEXT', present: Boolean(eventDetail), color: '#C99A3A' },
    { key: zh ? '相對價值' : 'RELATIVE VALUE', present: Boolean(relative && relative.coverage.perpetualFeeds >= 2 && comparison), color: '#74ADDA' },
  ]
  return <>
    <div className="flex h-[30px] shrink-0 border-b border-rule-2 bg-panel-2">{sections.map((section) => <div className="flex flex-1 items-center gap-2 border-r border-rule px-3 last:border-r-0" key={section.key}><span className="n text-[9px] text-ink-2">{section.key}</span><Badge variant={section.present ? 'q-fresh' : 'b-none'}>{enumLabel(section.present ? 'PRESENT' : 'ABSENT', locale)}</Badge></div>)}</div>
    <SectionBand title={zh ? '價格 / 恢復' : 'Price / Recovery'} rail="#C99A3A" note={current ? t('symbol.currentMarket') : 'ABSENT'} />
    <SectionRegion rail="#C99A3A" className="shrink-0 bg-panel p-3"><div className="flex items-center gap-6"><div><Label>{t('symbol.currentMarket')}</Label><div className="mt-2 n text-[18px] text-ink-hi">{fmtPrice(current?.lastClose)}</div></div><div className="n text-[10px] text-ink-2">24H {signedPct(current?.returnsPct.h24)} · 6H {signedPct(current?.returnsPct.h6)}</div><div className="text-[9.5px] text-ink-3">{eventDetail ? `${zh ? '事件恢復' : 'Event recovery'} ${pct(eventDetail.asset.recovery.recoveryPct)}` : (zh ? '沒有事件恢復基準' : 'No event-recovery baseline')}</div><button type="button" className="btn ml-auto" onClick={onWatch}>{watched ? t('symbol.watching') : t('symbol.watch')}</button></div></SectionRegion>
    <SectionBand title={zh ? '市場結構' : 'Market Structure'} rail="#A98BE8" note={state ? enumLabel(state.state, locale) : 'ABSENT'} />
    <SectionRegion rail="#A98BE8" className="shrink-0 bg-panel p-3"><div className="flex items-center gap-4">{state ? <Badge variant={`ms-${state.state.toLowerCase().replace('_', '-')}`}>{enumLabel(state.state, locale)}</Badge> : <Badge variant="q-missing">{enumLabel('MISSING', locale)}</Badge>}<span className="n text-[9px] text-ink-3">{state?.reasonCodes.join(' · ') || DASH}</span><button type="button" className="btn ml-auto" onClick={() => navigate(`/market-structure?symbol=${encodeURIComponent(symbol)}`)}>{zh ? '證據' : 'Evidence'}</button></div></SectionRegion>
    <SectionBand title={zh ? '部位狀況' : 'Positioning'} rail="#5B93C4" note={state ? t('symbol.backendFields') : 'ABSENT'} />
    <SectionRegion rail="#5B93C4" className="grid shrink-0 grid-cols-4 bg-panel">{[['OI Δ', signedPct(state?.openInterest.changePct)], [t('symbol.funding'), state?.funding.rate == null ? DASH : pct(state.funding.rate * 100, 4)], [t('symbol.taker'), signedPct(state?.takerFlow.imbalance)], [t('symbol.liquidationCoverage'), state?.liquidations.coverage ?? DASH]].map(([key, value]) => <div className="border-r border-rule p-3 last:border-r-0" key={key}><Label>{key}</Label><div className="n mt-2">{value}</div></div>)}</SectionRegion>
    <SectionBand title={zh ? '事件脈絡' : 'Event Context'} rail="#C99A3A" note={eventDetail ? 'ACTIVE EVENT' : 'ABSENT'} />
    <SectionRegion rail="#C99A3A" className="shrink-0 bg-panel p-3">{eventDetail ? <div className="grid grid-cols-4 gap-px">{[['Drawdown', signedPct(eventDetail.asset.crash.drawdownPct)], ['Recovery', pct(eventDetail.asset.recovery.recoveryPct)], ['Alpha', signedPct(eventDetail.asset.relative.deleveragingAlphaPct)], ['Rank', `#${eventDetail.asset.recovery.recoveryRank}`]].map(([key, value]) => <div className="border-r border-rule px-3" key={key}><Label>{key}</Label><div className="n mt-2">{value}</div></div>)}</div> : <div className="inact">{zh ? '目前沒有活動事件；本區塊按合約省略。' : 'No active event; this section is contractually absent.'}</div>}</SectionRegion>
    <SectionBand title={zh ? '相對價值' : 'Relative Value'} rail="#74ADDA" note={comparison ? `${comparison.venueA} ↔ ${comparison.venueB}` : 'ABSENT'} />
    <SectionRegion rail="#74ADDA" className="shrink-0 bg-panel p-3">{comparison ? <div className="flex items-center gap-5 text-[10px]"><span className="n text-ink-hi">{comparison.venueA} ↔ {comparison.venueB}</span><span className="n text-ink-2">Raw {pct(comparison.rawMidSpreadPct, 3)}</span><span className="n text-ink-2">Exec {pct(comparison.bestDirection?.executableSpreadPct, 3)}</span><Badge variant={comparison.quality.status === 'GOOD' ? 'q-fresh' : 'q-partial'}>{enumLabel(comparison.quality.status, locale)}</Badge>{opportunity ? <button type="button" className="btn ml-auto" onClick={() => navigate(`/arbitrage/cross-exchange/${encodeURIComponent(opportunity.id)}`)}><Badge variant={opportunity.classification === 'ACTIONABLE' ? 'cls-act' : 'cls-theo'}>{enumLabel(opportunity.classification, locale)}</Badge></button> : null}</div> : <div className="inact">{zh ? '少於兩個交易所列出此資產。' : 'Fewer than two venues list this asset.'}</div>}</SectionRegion>
  </>
}

export default function SymbolDetailPage() {
  const { symbol = '' } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { t, locale } = useI18n()
  const repo = useRepository()
  const { data: event } = useActiveEvent()
  const { data: detail, loading, error } = useSymbolDetail(event?.id, symbol)
  const currentResult = usePollingSnapshot(repo.getMarketSymbol ? () => repo.getMarketSymbol!(symbol) : undefined, `symbol-current:${symbol}`, 60_000, Boolean(symbol))
  const structureResult = usePollingSnapshot(repo.getMarketStructureSymbol ? () => repo.getMarketStructureSymbol!(symbol) : undefined, `symbol-structure:${symbol}`, 30_000, Boolean(symbol))
  const assetKey = currentResult.data?.base ?? symbol.replace(/(?:USDT|USDC|USD)$/i, '')
  const relativeResult = usePollingSnapshot(repo.getRelativeValueAsset ? () => repo.getRelativeValueAsset!(assetKey) : undefined, `symbol-relative:${assetKey}`, 30_000, Boolean(assetKey))
  const opportunities = usePollingSnapshot(repo.getOpportunities ? () => repo.getOpportunities!('CROSS_EXCHANGE') : undefined, 'symbol-opportunities', 1_000)
  const opportunity = opportunities.data?.find((row) => row.asset === assetKey) ?? null
  const { symbols: watchlist, toggle: toggleWatch } = useWatchlist()
  const [bar, setBar] = useState<CrosshairBar | null>(null)

  const back = params.get('from') === 'map' ? '/map' : params.get('from') === 'watchlist' ? '/watchlist' : '/rotation'

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.tagName === 'INPUT' || t?.isContentEditable) return
      if (e.key === 'Escape') {
        e.preventDefault()
        navigate(`${back}?symbol=${symbol}`)
      }
      if (e.key === 'w' || e.key === 'W') {
        e.preventDefault()
        toggleWatch(symbol)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate, back, symbol, toggleWatch])

  const asset = detail?.asset
  const groups = useMemo(() => (asset ? metricGroups(asset) : []), [asset])
  const recInk = asset ? recoveryColor(asset.recovery.recoveryPct) : INK.base

  const readout = useMemo(() => {
    if (!detail) return null
    const i = detail.series.candles.length - 1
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
      watchCount={watchlist.length}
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
                <span className="n text-[9px] text-ink-3">{l.v}</span>
              </div>
            ))}
          </div>
        ) : undefined
      }
      status={[
        { key: t('common.symbol'), value: symbol },
        { key: t('common.interval'), value: detail?.series.interval ?? '15m' },
        { key: t('symbol.bars'), value: detail ? String(detail.series.candles.length) : currentResult.data ? t('symbol.current') : DASH },
        { key: t('shell.event'), value: event?.id ?? t('shell.none') },
      ]}
      keys={[
        { key: 'Esc', action: t('common.back') },
        { key: 'W', action: t('shell.watchlist') },
        { key: 'J K', action: t('symbol.nextSymbol') },
      ]}
    >
      {error && event && !currentResult.data ? (
        <ErrorBanner
          title={`Could not load ${symbol}`}
          detail={error.message}
          action={
            <button type="button" className="btn" onClick={() => navigate(back)}>
              Back to Rotation
            </button>
          }
        />
      ) : null}

      {!event || (error && Boolean(currentResult.data)) ? (
        currentResult.loading ? <div className="flex flex-1 items-center justify-center"><Badge variant="b-load">{t('shell.initializing')}</Badge></div> : currentResult.error || !currentResult.data ? <div className="flex flex-1 flex-col"><EmptyState title={locale === 'zh-TW' ? '標的不存在或不可用' : 'SYMBOL NOT FOUND / UNAVAILABLE'} body={locale === 'zh-TW' ? `${symbol} 不在目前追蹤範圍。事件狀態仍為「無」，這不是系統錯誤。` : `${symbol} is outside the tracked universe. Event state remains NONE; this is not a system error.`} icon="search" /></div> : <div className="flex min-h-0 flex-1 flex-col"><div className="flex h-[92px] shrink-0 items-center border-b border-rule-2 bg-panel px-[18px]"><button type="button" onClick={() => navigate(back)} className="mr-4"><Icon name="arrowLeft" size={12} color={INK.dim}/></button><div><div className="n text-[23px] text-ink-hi">{symbol}</div><div className="mt-2 n text-[10px] text-ink-3">{currentResult.data.base} · USDT-M PERP · {event ? event.id : t('shell.none')}</div></div><div className="ml-auto n text-[21px] text-ink-hi">{fmtPrice(currentResult.data.lastClose)}</div></div><UnifiedSections symbol={symbol} current={currentResult.data} structure={structureResult.data} relative={relativeResult.data} opportunity={opportunity} eventDetail={null} onWatch={() => toggleWatch(symbol)} watched={watchlist.includes(symbol)}/><div className="flex flex-1 items-center justify-center bg-[#090C10] text-[10px] text-ink-3">{event ? (locale === 'zh-TW' ? '此標的不在目前事件樣本中；當前市場資料仍可使用。' : 'This symbol is outside the active event sample; current-market data remains available.') : t('symbol.noEventBody')}</div></div>
      ) : loading || !detail || !asset || !readout ? (
        <div className="flex flex-1 items-center justify-center">
          <span className="n text-[10.5px] text-ink-3">{t('symbol.loading')}</span>
        </div>
      ) : (
        <>
          {/* ── symbol header ─────────────────────────────────────── */}
          <div className="flex h-[92px] shrink-0 items-stretch border-b border-rule-2 bg-panel">
            <div className="flex w-[330px] shrink-0 flex-col justify-center gap-[9px] px-[18px] py-3">
              <div className="flex items-baseline gap-[10px]">
                <button
                  type="button"
                  onClick={() => navigate(back)}
                  className="mr-1 cursor-pointer"
                  aria-label="Back"
                >
                  <Icon name="arrowLeft" size={12} color={INK.dim} />
                </button>
                <span className="n text-[23px] font-semibold tracking-[0.01em] text-ink-hi">
                  {asset.symbol}
                </span>
                <span className="n text-[10px] text-ink-3">{asset.sector} · USDT-M PERP</span>
              </div>
              <div className="flex items-baseline gap-[10px]">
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
            <div className="flex flex-1 items-stretch">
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
            <div className="flex w-[214px] shrink-0 flex-col justify-center gap-2 border-l border-rule px-[14px] py-3">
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
                  onClick={() => toggleWatch(asset.symbol)}
                >
                  {watchlist.includes(asset.symbol) ? t('symbol.watching') : t('symbol.watchlistAction')}
                </button>
                <button type="button" className="btn">
                  {t('symbol.alert')}
                </button>
              </div>
            </div>
          </div>

          <UnifiedSections symbol={symbol} current={currentResult.data} structure={structureResult.data} relative={relativeResult.data} opportunity={opportunity} eventDetail={detail} onWatch={() => toggleWatch(symbol)} watched={watchlist.includes(symbol)}/>

          <div className="flex min-h-0 flex-1">
            {/* ── chart column ────────────────────────────────────── */}
            <div className="flex min-h-0 min-w-0 flex-1 flex-col border-r border-rule-2 bg-panel">
              <div className="ph" style={{ height: 30 }}>
                <div className="flex items-center gap-[14px]">
                  <span className="n text-[11px] font-medium text-ink-hi">{asset.symbol}</span>
                  <div className="flex gap-px">
                    {(['5m', '15m', '1h', '4h', '1d'] as const).map((iv) => (
                      <span
                        key={iv}
                        className={`iv ${iv === detail.series.interval ? 'on' : ''}`}
                        title={
                          iv === detail.series.interval
                            ? undefined
                            : 'The MVP model runs on 15m; other intervals arrive with the live backend.'
                        }
                      >
                        {iv}
                      </span>
                    ))}
                  </div>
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
                <div className="flex items-center gap-3">
                  <span className="n text-[9.5px] text-ink-3">
                    recovery levels 25 / 50 / 80 / 100
                  </span>
                  <span className="n text-[9.5px] text-ink-3">
                    {detail.series.candles.length} bars
                  </span>
                </div>
              </div>

              <div className="min-h-0 flex-1">
                <PriceChart series={detail.series} height={640} onCrosshair={setBar} />
              </div>

              <MarkerLegend series={detail.series} />

              <div className="flex h-[192px] shrink-0 border-t border-rule-2">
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
                    <div className="w-[196px] shrink-0 border-r border-rule py-2">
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
                              className="n w-[52px] text-[10px]"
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
                            <span className="n w-11 text-right text-[9px] text-ink-3">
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
            <div className="flex w-[380px] shrink-0 flex-col overflow-auto bg-panel">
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
                <span className="n text-[9px] leading-[1.5] text-ink-3">
                  Last computed {utcTime(detail.asset.updatedAt)} UTC · all states supplied by the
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
