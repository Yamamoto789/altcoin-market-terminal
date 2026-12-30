import { zhText } from '@/i18n/labels'
/**
 * Overview — universe level. Answers "which market are we in, and how broad
 * is the recovery" before any symbol is named.
 */

import { useMemo, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import {
  Badge,
  Label,
  Panel,
  PanelHeader,
  MiniBar,
  SkeletonRow,
  SectionBand,
  SectionRegion,
  StatCell,
} from '@/components/primitives'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { BreadthTimeline, DistributionHistogram } from '@/components/charts/Statistical'
import { useEventScope, useOverview, usePollingSnapshot, type AsyncResult } from '@/data/hooks'
import { useClock, useNow, useRepository } from '@/data/repository'
import { useAppData, useEventVerdict, useFeedHealth } from '@/data/app-state'
import { DEFAULT_COVERAGE_FLOOR_PCT, coverageState, nextBarClose, type EventVerdict, type FeedHealth } from '@/data/freshness'
import { rowProps, scrollRegion } from '@/lib/focus'
import { useHotkeys } from '@/lib/hotkeys'
import { symbolPath } from '@/lib/navigation'
import { useI18n, type TranslationKey } from '@/i18n'
import {
  INK,
  REGIME_ORDER,
  emaClass,
  emaShort,
  recoveryColor,
  regimeClass,
  regimeInk,
  regimeLabel,
} from '@/design/state'
import {
  DASH,
  deltaPp,
  duration,
  imbalance,
  notional,
  pct,
  price,
  signedPct,
  snapshotStamp,
  utcDate,
  utcStamp,
  utcTime,
} from '@/design/format'
import type { BreadthMetric, MarketEvent, OverviewSnapshot, RecoveryAsset, SectorAggregate, Snapshot } from '@contracts/types'
import type { AlwaysOnSymbol } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

const FEED_CELL: Record<FeedHealth, { short: TranslationKey; long: TranslationKey; ink: string }> = {
  DEMO: { short: 'shell.demo', long: 'overview.feedDemo', ink: INK.purple },
  CONNECTING: { short: 'shell.connecting', long: 'overview.feedConnecting', ink: INK.blue },
  LIVE: { short: 'shell.live', long: 'overview.feedLive', ink: INK.up },
  STALE: { short: 'shell.stale', long: 'overview.feedStale', ink: INK.amber },
  DEGRADED: { short: 'shell.degraded', long: 'overview.feedDegraded', ink: INK.orange },
  DISCONNECTED: { short: 'shell.disconnected', long: 'overview.feedDisconnected', ink: INK.down },
}
const QUALITY_BADGE = { FRESH: 'q-fresh', STALE: 'q-stale', PARTIAL: 'q-partial' } as const
/** What the no-baseline Overview says, per verdict. ACTIVE only reaches it behind its own header. */
const NONE_FACE = {
  title: 'overview.noActiveTitle', meta: 'overview.noActiveMeta', status: 'shell.monitoring', badge: 'b-monitor', ink: INK.base,
  cell: 'overview.eventNone', a: 'overview.noQualifyingEpisode', b: 'overview.criteriaNotSatisfied',
} as const
const VERDICT_FACE = {
  ACTIVE: NONE_FACE,
  NONE: NONE_FACE,
  PENDING: {
    title: 'overview.pendingTitle', meta: 'overview.pendingMeta', status: 'shell.pending', badge: 'b-delev', ink: INK.down,
    cell: 'overview.eventPending', a: 'overview.pendingMeta', b: 'overview.pendingDetail',
  },
  UNKNOWN: {
    title: 'overview.unknownTitle', meta: 'overview.unknownMeta', status: 'shell.unknown', badge: 'b-warn', ink: INK.amber,
    cell: 'overview.eventUnknown', a: 'overview.noVerdict', b: 'overview.verdictNeeds',
  },
} as const
const COVERAGE_CELL = {
  OK: { label: 'overview.coverageOk', ink: INK.base },
  LOW: { label: 'overview.coverageLow', ink: INK.amber },
  UNKNOWN: { label: 'overview.coverageUnknown', ink: INK.faint },
} as const

function CurrentExtremes({ weakest, strongest, result, locale }: { weakest: AlwaysOnSymbol[]; strongest: AlwaysOnSymbol[]; result: AsyncResult<unknown>; locale: 'en' | 'zh-TW' | 'zh-CN' }) {
  const { t } = useI18n()
  const navigate = useNavigate()
  const stale = Boolean(result.error || result.snapshot?.stale)
  const quality = (row: AlwaysOnSymbol) => (stale ? 'STALE' : row.dataQuality.missing.length ? 'PARTIAL' : 'FRESH')
  const zh = locale !== 'en'
  const headers = zh ? [zhText(locale, '標的'),zhText(locale, '價格'),'6h','6h 跌幅',zhText(locale, '相對 EMA20'),zhText(locale, '相對 EMA200'),zhText(locale, '主動買入占比'),zhText(locale, '資料品質')] : ['Symbol','Price','6h','DD 6h','vs EMA20','vs EMA200','Taker','Quality']
  return <div className="overview-extremes-region flex h-[186px] min-h-0 shrink-0 m-stack">{[
    { title: t('overview.weakest6h'), rows: weakest },
    { title: t('overview.strongest6h'), rows: strongest },
  ].map((group) => <Panel key={group.title} title={group.title} note={t('overview.currentNotEventRelative')} className="w-1/2 min-w-0 border-r border-rule-2 last:border-r-0"><div className="min-h-0 flex-1 overflow-hidden compact:overflow-x-auto"><table className="rt overview-extremes-table table-fixed w-full m-pin compact:min-w-[700px]"><colgroup>{[94,76,60,66,70,74,60,80].map((width, index) => <col key={index} style={{ width: `${width / 580 * 100}%` }} />)}</colgroup><thead><tr>{headers.map((header, index) => <th key={header} className={index === 0 ? 'l' : ''}>{header}</th>)}</tr></thead><tbody>{group.rows.map((row, index) => <tr key={row.symbol} {...rowProps({ tabbable: index === 0, activate: () => navigate(symbolPath(row.symbol, 'overview')) })}><td className="l n text-ink-hi">{row.symbol}</td><td className="n">{price(row.lastClose)}</td><td className="n">{signedPct(row.returnsPct.h6, 2)}</td><td className="n">{signedPct(row.drawdown6hPct, 2)}</td><td className="n">{signedPct(row.distanceFromEma20Pct, 2)}</td><td className="n">{signedPct(row.distanceFromEma200Pct, 2)}</td><td className="n">{row.takerBuyRatio24h === null ? DASH : pct(row.takerBuyRatio24h * 100, 1)}</td><td><Badge variant={QUALITY_BADGE[quality(row)]}>{enumLabel(quality(row), locale)}</Badge></td></tr>)}{group.rows.length ? null : <EmptyRow colSpan={8} result={result} empty={DASH} />}</tbody></table></div></Panel>)}</div>
}

function NoActiveOverview({ header, monitor, eventContent }: { header?: ReactNode; monitor?: ReactNode; eventContent?: (market: CurrentMarketCounts) => ReactNode }) {
  const app = useAppData()
  const { health, lastPolledAt } = app
  const { t, tr, locale } = useI18n()
  const repository = useRepository()
  const feed = useFeedHealth()
  const now = useNow(15_000)
  const statusQuery = usePollingSnapshot(repository.getMarketStatus ? () => repository.getMarketStatus!() : undefined, 'overview:market-status', 60_000, Boolean(repository.getMarketStatus))
  const breadthQuery = usePollingSnapshot(repository.getMarketBreadth ? () => repository.getMarketBreadth!() : undefined, 'overview:market-breadth', 60_000, Boolean(repository.getMarketBreadth))
  const symbolsQuery = usePollingSnapshot(repository.getMarketSymbols ? () => repository.getMarketSymbols!() : undefined, 'overview:market-symbols', 60_000, Boolean(repository.getMarketSymbols))
  const stressQuery = usePollingSnapshot(repository.getMarketStress ? () => repository.getMarketStress!() : undefined, 'overview:market-stress', 60_000, Boolean(repository.getMarketStress))
  const marketStatus = statusQuery.data
  const marketBreadth = breadthQuery.data
  const currentSymbols = symbolsQuery.data?.rows ?? []
  const candidate = marketStatus?.stress.candidate ?? stressQuery.data?.current ?? health?.noEventCandidate
  const candidateText = signedPct(candidate?.medianDrawdownPct, 2)
  const observedAt = candidate && 'knownAt' in candidate ? candidate.knownAt
    : candidate && 'at' in candidate ? candidate.at
      : statusQuery.snapshot?.computedAt ?? health?.computedAt ?? null
  const nextClose = `${utcTime(nextBarClose(now))} UTC`
  const discovered = marketStatus?.universeSize ?? health?.universe.discovered ?? null
  const loaded = marketStatus?.computedSymbols ?? health?.universe.loaded ?? null
  const failed = health?.universe.failed ?? null
  const coverageFloor = stressQuery.data?.minimumCoveragePct ?? DEFAULT_COVERAGE_FLOOR_PCT
  const coverage = coverageState(loaded, discovered, coverageFloor)
  const appVerdict = useEventVerdict()
  // The detector's own inputs can be insufficient even while the feed is live.
  const verdict: EventVerdict = appVerdict === 'NONE'
    && (coverage === 'LOW' || statusQuery.error || marketStatus?.stress.status === 'UNAVAILABLE') ? 'UNKNOWN' : appVerdict
  const face = VERDICT_FACE[verdict]
  const armed = verdict !== 'UNKNOWN'
  const medianTrigger = stressQuery.data?.thresholds.medianDrawdownPct
  const triggerText = typeof medianTrigger === 'number'
    ? `${locale !== 'en' ? zhText(locale, '門檻') : 'trigger'} ≤ ${pct(medianTrigger, 2)}`
    : t('overview.trigger')
  const breadthRows = [
    { label: t('overview.aboveEma200'), pct: marketBreadth?.aboveEma200.pct, count: marketBreadth?.aboveEma200.count },
    { label: t('overview.aboveEma20'), pct: marketBreadth?.aboveEma20.pct, count: marketBreadth?.aboveEma20.count },
    { label: 'EMA20 > EMA200', pct: marketBreadth?.ema20AboveEma200.pct, count: marketBreadth?.ema20AboveEma200.count },
    ...(marketBreadth?.belowReturnThresholds ?? []).slice(0, 2).map((row) => ({ label: `${locale !== 'en' ? zhText(locale, '漲跌幅') : 'Return'} ≤ ${row.thresholdPct}%`, pct: row.pct, count: row.count })),
    ...(marketBreadth?.belowDrawdownThresholds ?? []).slice(0, 1).map((row) => ({ label: `${locale !== 'en' ? '跌幅' : 'Drawdown'} ≤ ${row.thresholdPct}%`, pct: row.pct, count: row.count })),
  ]
  const distributionRows = [
    ['15m', marketStatus?.returnsPct.m15], ['1h', marketStatus?.returnsPct.h1],
    ['6h', marketStatus?.returnsPct.h6], ['24h', marketStatus?.returnsPct.h24],
    [locale !== 'en' ? '6h 跌幅' : 'DD 6h', marketStatus?.drawdown6hPct],
  ] as const
  const emaRows = [
    [t('overview.aboveEma20'), marketStatus?.ema.aboveEma20Pct], [t('overview.aboveEma200'), marketStatus?.ema.aboveEma200Pct],
    ['EMA20 > EMA200', marketStatus?.ema.ema20AboveEma200Pct],
    [locale !== 'en' ? zhText(locale, '距 EMA20 中位數') : 'Median dist. EMA20', marketStatus?.ema.medianDistanceFromEma20Pct],
    [locale !== 'en' ? zhText(locale, '距 EMA200 中位數') : 'Median dist. EMA200', marketStatus?.ema.medianDistanceFromEma200Pct],
  ] as const
  const volumeRows = [
    [t('overview.aggregateQuoteVolume24h'), notional(marketStatus?.volume.aggregateQuoteVolume24h)],
    [t('overview.closedCandleQuoteVolume24h'), notional(marketStatus?.volume.aggregateClosedCandleQuoteVolume24h)],
    [t('overview.medianQuoteVolume24h'), notional(marketStatus?.volume.medianQuoteVolume24h)],
    [t('overview.tickerCoverage'), marketStatus?.volume.tickerCoverage ?? DASH],
  ] as const
  const takerRows = [
    [t('overview.aggregateTakerBuyRatio'), marketStatus?.takerFlow.aggregateTakerBuyRatio24h == null ? DASH : pct(marketStatus.takerFlow.aggregateTakerBuyRatio24h * 100, 1)],
    [t('overview.aggregateTakerImbalance'), imbalance(marketStatus?.takerFlow.aggregateTakerImbalance24h, 4)],
    [t('overview.takerCoverage'), marketStatus?.takerFlow.coverage ?? DASH],
  ] as const
  const strongest = [...currentSymbols].filter((row) => row.returnsPct.h6 !== null).sort((a, b) => (b.returnsPct.h6 ?? -Infinity) - (a.returnsPct.h6 ?? -Infinity)).slice(0, 5)
  const weakest = [...currentSymbols].filter((row) => row.drawdown6hPct !== null).sort((a, b) => (a.drawdown6hPct ?? Infinity) - (b.drawdown6hPct ?? Infinity)).slice(0, 5)
  const stat = (label: string, value: string | number, sub: string, color?: string) => (
    <StatCell label={label} value={value} sub={sub} color={color} />
  )
  return (
    <>
      {header ?? <div className="flex h-[108px] shrink-0 border-b border-rule-2 bg-panel compact:h-auto compact:flex-col">
        <div className="flex w-[520px] shrink-0 flex-col justify-center gap-2 px-[18px] py-[13px] compact:w-auto compact:gap-3 compact:px-3">
          <div className="flex items-center gap-[10px] compact:flex-wrap compact:gap-y-1"><Label>{t('overview.marketStatus')}</Label><span className="n text-[9.5px] text-ink-3">{t(face.meta)}{verdict === 'PENDING' ? ` · ${health?.pendingEventId}` : ''}</span></div>
          <div className="font-sans text-[21px] leading-none font-semibold tracking-[0.03em] text-ink-hi">{t(face.title)}</div>
          <div className="flex items-center gap-[11px] compact:flex-wrap compact:gap-y-1.5">
            <Badge variant={face.badge} style={{ fontSize: 11, padding: '5px 9px', letterSpacing: '.14em', fontWeight: 600 }}>{t(face.status)}</Badge>
            <span className="n text-[10.5px] text-ink-2">{t('overview.lastEvaluated')} {snapshotStamp(observedAt)}</span>
            <span className="n text-[10.5px] text-ink-3">{t('overview.nextClose')} {nextClose}</span>
          </div>
        </div>
        <div className="m-stats flex flex-1 items-stretch">
          {stat(t('common.status'), t(face.status), t(armed ? 'overview.detectorArmed' : 'overview.detectorSuspended'))}
          {stat(t('common.feed'), t(FEED_CELL[feed].short), t('overview.feedSub'), FEED_CELL[feed].ink)}
          {stat(t('common.universe'), discovered ?? DASH, 'USDT-M perp')}
          {stat(t('common.loaded'), loaded ?? DASH, t('overview.seriesCached'))}
          {stat(t('common.failed'), failed ?? DASH, failed === null ? t('common.unverified') : failed ? t('overview.symbolsFailed') : t('overview.noSymbolErrors'))}
          {stat(t('overview.latestStressCandidate'), candidateText, t('overview.median6hDrawdown'), INK.base)}
        </div>
      </div>}

      {monitor ?? <div className="m-strip flex h-[62px] shrink-0 border-b border-rule-2 bg-panel-2">
        <div className="m-hide flex w-24 shrink-0 items-center border-r border-rule px-[14px]"><Label className="leading-[1.4]">{t('overview.monitorStatus')}</Label></div>
        {[
          { title: t(FEED_CELL[feed].long), color: FEED_CELL[feed].ink, a: `${t('common.lastCalc')} ${snapshotStamp(statusQuery.snapshot?.computedAt ?? health?.computedAt)}`, b: `${t('common.lastPoll')} ${snapshotStamp(lastPolledAt)}`, dot: true },
          { title: t(face.cell), color: face.ink, a: t(face.a), b: t(face.b) },
          { title: t('overview.modelInactive'), color: INK.base, a: t('overview.noBaseline'), b: t('overview.buildsOnDetection') },
          { title: t(armed ? 'overview.detectorArmedLong' : 'overview.detectorSuspendedLong'), color: armed ? INK.blue : INK.amber, a: t('overview.evaluatesBars'), b: `${t('rotation.nextEvaluation')} ${nextClose}` },
          { title: t(COVERAGE_CELL[coverage].label), color: COVERAGE_CELL[coverage].ink, a: `${loaded ?? DASH} ${t('common.loaded')} / ${discovered ?? DASH} ${t('common.discovered')}`, b: `${failed ?? DASH} ${t('common.failed')} · ${t('common.floor')} ${coverageFloor}%` },
        ].map((item) => (
          <div key={item.title} className="flex flex-1 flex-col justify-center gap-1.5 border-r border-rule px-[13px] last:border-r-0 compact:py-3">
            <div className="flex items-center gap-[7px]">{item.dot ? <span className="h-[5px] w-[5px] rounded-full" style={{ background: item.color }} /> : null}<span className="n text-[10px] font-semibold tracking-[.1em]" style={{ color: item.color }}>{item.title}</span></div>
            <span className="n text-[9.5px] text-ink-3">{item.a}</span><span className="n text-[9.5px] text-ink-3">{item.b}</span>
          </div>
        ))}
      </div>}

      {repository.getMarketStatus && <>
      <SnapshotNotice title={t('overview.currentMarketError')} results={[statusQuery, breadthQuery, symbolsQuery, stressQuery]} />
      <SectionBand title={t('overview.currentMarket')} rail="#74ADDA" note="closed 15m · always present" />
      <SectionRegion rail="#74ADDA">
      <div className="flex h-[232px] shrink-0 border-b border-rule-2 m-stack">
        <Panel title={t('overview.crossSectionalDistribution')} note={`${t('overview.computed')} ${loaded ?? DASH} / ${discovered ?? DASH}`} className="w-[456px] shrink-0 border-r border-rule-2"><div className="px-3 pt-1.5">{distributionRows.map(([window, value]) => <div key={window} className="grid h-[34px] grid-cols-[96px_1fr_1fr_1fr] items-center border-b border-[#10141A] compact:h-10 compact:grid-cols-[72px_1fr_1.2fr_1.2fr]"><span className="text-[10.5px] text-ink-2">{locale !== 'en' && window !== '6h 跌幅' ? `${window} ${zhText(locale, '漲跌幅')}` : window}</span><span className="n text-right text-ink">{signedPct(value?.median, 2)}</span><span className="n text-right text-ink-2">P25 {signedPct(value?.p25, 2)}</span><span className="n text-right text-ink-3">P10 {signedPct(value?.p10, 2)}</span></div>)}</div></Panel>
        <Panel title={t('overview.stressBreadth')} note={t('overview.shareComputed')} className="min-w-0 flex-1 border-r border-rule-2"><div className="flex flex-col px-3 pt-1.5">{breadthRows.map((row) => <div key={row.label} className="flex h-[31px] items-center gap-2 border-b border-[#10141A] compact:h-10"><span className="min-w-0 flex-1 text-[10px] text-ink-2">{row.label}</span><span className="n w-[48px] shrink-0 text-right text-[11.5px] text-ink">{pct(row.pct ?? null, 1)}</span><MiniBar width={92} height={9} value={row.pct ?? 0} color={INK.blue} /><span className="n w-[42px] shrink-0 text-right text-[9.5px] text-ink-3">{row.count ?? DASH}</span></div>)}</div></Panel>
        <Panel title={t('overview.stressConditions')} note={enumLabel(marketStatus?.stress.status ?? 'UNAVAILABLE', locale)} className="w-[352px] shrink-0"><div className="border-b border-rule px-3 py-3"><div className="flex items-baseline gap-2"><span className="n text-[26px] text-ink-hi">{marketStatus?.stress.conditionCount ?? DASH}</span><span className="text-[10.5px] text-ink-3">/ 4 {t('overview.conditionsSatisfied')}</span><span className="n ml-auto text-[9.5px] text-ink-3">{t('overview.minOpen')} {marketStatus?.stress.minimumConditions ?? DASH}</span></div></div><div className="px-3 py-2"><Label>{t('overview.latestStressCandidate')}</Label><div className="mt-2 flex items-baseline gap-3"><span className="n text-[20px] text-ink">{candidateText}</span><span className="text-[10px] text-ink-3">{t('overview.median6hDrawdown')}</span></div><div className="n mt-2 text-[9.5px] text-ink-3">{t('overview.observed')} {snapshotStamp(observedAt)} · {triggerText}</div></div></Panel>
      </div>

      <div className="flex h-[200px] shrink-0 border-b border-rule-2 m-stack">
        <Panel title={t('overview.emaStructure')} note={`${marketStatus?.ema.coverage ?? DASH} ${t('overview.emaWarm')}`} className="w-[456px] shrink-0 border-r border-rule-2"><div className="px-3 pt-1.5">{emaRows.map(([label, value], index) => <div key={label} className="flex h-[31px] items-center border-b border-[#10141A] compact:h-10"><span className="mr-2 h-[2px] w-3 shrink-0" style={{ background: index === 0 || index === 3 ? INK.ema20 : index === 1 || index === 4 ? INK.ema200 : INK.blue }} /><span className="flex-1 text-[10.5px] text-ink-2">{label}</span><span className="n text-[11.5px] text-ink">{pct(value, 1)}</span></div>)}</div></Panel>
        <Panel title={t('overview.volume')} note="closed 15m aggregate · 24h" className="min-w-0 flex-1 border-r border-rule-2"><div className="px-3 pt-1.5">{volumeRows.map(([label, value]) => <div key={label} className="flex h-[31px] items-center border-b border-[#10141A] compact:h-10"><span className="flex-1 text-[10.5px] text-ink-2">{label}</span><span className="n text-[11.5px] text-ink">{value}</span></div>)}<div className="hidden max-[1280px]:block compact:hidden">{takerRows.slice(0, 2).map(([label, value]) => <div key={label} className="flex h-[26px] items-center border-b border-[#10141A]"><span className="flex-1 text-[9.5px] text-ink-3">{label}</span><span className="n text-[10.5px] text-ink">{value}</span></div>)}</div></div></Panel>
        <Panel title={t('overview.takerFlow')} note="closed 15m aggregate · 24h" className="w-[352px] shrink-0 max-[1280px]:hidden compact:flex"><div className="px-3 pt-2">{takerRows.map(([label, value]) => <div key={label} className="flex h-[42px] items-center border-b border-[#10141A]"><span className="flex-1 text-[10.5px] text-ink-2">{label}</span><span className="n text-[12px] text-ink">{value}</span></div>)}</div></Panel>
      </div>
      <div className="border-b border-rule-2"><CurrentExtremes weakest={weakest} strongest={strongest} result={symbolsQuery} locale={locale} /></div>
      </SectionRegion>

      </>}
      {eventContent?.({ tracked: marketStatus?.universeSize ?? null, computed: marketStatus?.computedSymbols ?? null, at: statusQuery.snapshot?.computedAt ?? null }) ?? <>
      <SectionBand title={t('overview.eventRecovery')} rail="#2A323C" note={t('common.inactive')} />
      <SectionRegion rail="#2A323C" className="flex min-h-0 flex-1 m-stack">
      <div className="flex min-h-0 flex-1 m-stack">
        <Panel title={t('overview.sectorRecovery')} note={t('common.inactive')} className="w-[904px] shrink-0 border-r border-rule-2"><div className="flex px-[14px] py-2"><Label className="w-24">{t('common.sector')}</Label><Label className="ml-auto">{t('common.inactive')}</Label></div>{['L1','L2','Meme','DeFi','AI','Gaming','Other'].map((sector) => <div key={sector} className="flex h-[22px] items-center border-t border-[#10141A] px-[14px]"><span className="w-24 text-ink-3">{tr(sector)}</span><span className="dash ml-auto">—</span><Badge variant="b-none" className="ml-8">{t('common.inactive')}</Badge></div>)}</Panel>
        <Panel title={t('overview.phaseLog')} note="0"><div className="p-[14px]"><div className="inact-hd">{t('overview.noPhaseLog')}</div><div className="inact mt-3">{REGIME_ORDER.map((regime) => tr(regimeLabel(regime))).join(' → ')}</div></div></Panel>
      </div>
      </SectionRegion>
      </>}
    </>
  )
}

/* ── event header ──────────────────────────────────────────────────── */

function EventHeader({ event, now }: { event: MarketEvent; now: number }) {
  const { t, tr, locale } = useI18n()
  return (
    <div className="flex h-[108px] shrink-0 border-b border-rule-2 bg-panel compact:h-auto compact:flex-col">
      <div className="flex w-[520px] shrink-0 flex-col justify-center gap-2 px-[18px] py-[13px] compact:w-auto compact:gap-3 compact:px-3">
        <div className="flex items-center gap-[10px] compact:flex-wrap compact:gap-y-1">
          <Label>{t('overview.marketEvent')}</Label>
          <span className="n text-[9.5px] text-ink-3">
            {event.id} · {event.interval} · USDT-M PERP
          </span>
        </div>
        <div className="font-sans text-[21px] leading-none font-semibold tracking-[0.03em] text-ink-hi">
          {tr('ALTCOIN DELEVERAGING EVENT')}
        </div>
        <div className="flex items-center gap-[11px] compact:flex-wrap compact:gap-y-1.5">
          <Badge
            variant={regimeClass(event.regime)}
            style={{ fontSize: 11, padding: '5px 9px', letterSpacing: '0.14em', fontWeight: 600 }}
          >
            {tr(regimeLabel(event.regime))}
          </Badge>
          <span className="n text-[10.5px] text-ink-2">
            {locale !== 'en' ? zhText(locale, '本階段始於') : 'regime since'} {utcStamp(event.regimeSince)} UTC · {duration(now - event.regimeSince)}
          </span>
          <span className="n text-[10.5px] text-ink-3">
            {locale !== 'en' ? zhText(locale, '階段') : 'phase'} {REGIME_ORDER.indexOf(event.regime) + 1} / {REGIME_ORDER.length}
          </span>
        </div>
      </div>
      <div className="m-stats flex flex-1 items-stretch">
        <StatCell label={t('overview.started')} value={utcDate(event.startedAt)} sub={`${utcTime(event.startedAt)} UTC`} />
        <StatCell label={t('overview.eventSample')} value={event.universeSize} sub="USDT-M perp" />
        <StatCell
          label={t('overview.medianDrawdown')}
          value={signedPct(event.medianDrawdownPct)}
          sub={tr('peak to structural low')}
          color={INK.down}
        />
        <StatCell
          label={t('overview.severeCrash')}
          value={event.severeCrashCount}
          sub={`${pct((event.severeCrashCount / event.universeSize) * 100, 1)} ${t('overview.ofEventSample')}`}
        />
        <StatCell
          label={t('overview.medianRecovery')}
          value={pct(event.medianRecoveryPct, 1)}
          sub={`IQR ${(event.recoveryP75Pct - event.recoveryP25Pct).toFixed(1)}pp`}
        />
        <StatCell
          label={t('overview.newHighs')}
          value={event.newHighCount}
          sub={tr('FOMO high broken')}
          color={INK.up}
        />
      </div>
    </div>
  )
}

/* ── regime track ──────────────────────────────────────────────────── */

function RegimeTrack({ event, now }: { event: MarketEvent; now: number }) {
  const { tr } = useI18n()
  const byRegime = useMemo(
    () => new Map(event.phases.map((p) => [p.regime, p])),
    [event.phases],
  )
  return (
    <div className="m-strip flex h-[62px] shrink-0 border-b border-rule-2 bg-panel-2">
      <div className="m-hide flex w-24 shrink-0 items-center border-r border-rule px-[14px]">
        <Label className="leading-[1.4]">
          {tr('Regime')}
          <br />
          {tr('Path')}
        </Label>
      </div>
      {REGIME_ORDER.map((regime) => {
        const phase = byRegime.get(regime)
        const active = event.regime === regime && phase?.endedAt === null
        const [bar, fg] = regimeInk(regime, active)
        const note = !phase
          ? tr('not triggered')
          : phase.endedAt === null
            ? `${tr('current')} · ${duration(now - phase.startedAt)}`
            : duration(phase.endedAt - phase.startedAt)
        return (
          <div
            key={regime}
            className="relative flex flex-1 flex-col justify-center gap-[6px] border-r border-rule px-3 compact:min-w-[136px] compact:py-3"
          >
            <div className="absolute inset-x-0 top-0 h-[2px]" style={{ background: bar }} />
            <div className="flex items-center gap-[6px]">
              <span
                className="n text-[10px] leading-none font-semibold tracking-[0.1em]"
                style={{ color: fg }}
              >
                {tr(regimeLabel(regime))}
              </span>
              {active ? (
                <span className="block h-1 w-1 rounded-full" style={{ background: fg }} />
              ) : null}
            </div>
            <span className="n text-[9.5px] text-ink-3">
              {phase ? utcStamp(phase.startedAt) : DASH}
            </span>
            <span className="n text-[9.5px] text-ink-3">{note}</span>
          </div>
        )
      })}
    </div>
  )
}

/* ── breadth ───────────────────────────────────────────────────────── */

const BREADTH_INK: Record<BreadthMetric['key'], string> = {
  ABOVE_EMA200: INK.blue,
  ABOVE_EMA20: INK.ema20,
  RECOVERY_GT_50: INK.up,
  RECOVERY_GT_80: '#2E9E77',
  NEW_HIGH: '#5FE2B0',
  BELOW_CRASH_MIDPOINT: INK.orange,
}

const BREADTH_LABEL: Record<BreadthMetric['key'], 'overview.aboveEma200' | 'overview.aboveEma20' | 'overview.recoveryGt50' | 'overview.recoveryGt80' | 'overview.newHigh' | 'overview.belowMidpoint'> = {
  ABOVE_EMA200: 'overview.aboveEma200',
  ABOVE_EMA20: 'overview.aboveEma20',
  RECOVERY_GT_50: 'overview.recoveryGt50',
  RECOVERY_GT_80: 'overview.recoveryGt80',
  NEW_HIGH: 'overview.newHigh',
  BELOW_CRASH_MIDPOINT: 'overview.belowMidpoint',
}

interface CurrentMarketCounts { tracked: number | null; computed: number | null; at: number | null }

/** Reasons the recovery model publishes. An unlisted one is shown as received. */
const EXCLUSION_LABEL: Record<string, TranslationKey> = {
  'drawdown below event threshold': 'overview.excludedShallow',
  'no confirmed structural low': 'overview.excludedUnconfirmed',
  'insufficient pre-crash history': 'overview.excludedPreEvent',
  'insufficient history': 'overview.excludedHistory',
  'kline gap': 'overview.excludedGap',
  'invalid candle data': 'overview.excludedInvalid',
  // The model reports a failed request and an outdated series the same way.
  'request failed': 'overview.excludedMissing',
}

/** States the event denominator next to the market it was drawn from. */
function EventSampleNote({ snapshot, market }: { snapshot: Snapshot<OverviewSnapshot>; market: CurrentMarketCounts }) {
  const { t, tr } = useI18n()
  const { breadth, event } = snapshot.data
  const eligible = breadth.metrics[0]?.universeSize ?? event.universeSize
  const { coverage } = snapshot
  // An old archive can lack coverage. Anything smaller than the sample describes something else.
  const tracked = coverage && coverage.requested >= eligible ? coverage.requested : null
  const excluded = tracked === null ? null : tracked - eligible
  // Coverage counted for another calculation, such as the current market, does not explain this sample.
  const listed = coverage?.computed === eligible && Array.isArray(coverage.excluded) ? coverage.excluded.filter((row) => row.count > 0).sort((a, b) => b.count - a.count) : []
  const unlisted = (excluded ?? 0) - listed.reduce((sum, row) => sum + row.count, 0)
  const reasons = listed.length && unlisted >= 0 ? [
    ...listed.map((row) => ({ label: EXCLUSION_LABEL[row.reason] ? t(EXCLUSION_LABEL[row.reason]) : tr(row.reason), count: row.count })),
    ...(unlisted ? [{ label: t('overview.excludedOther'), count: unlisted }] : []),
  ] : []
  const groups = [
    { title: t('overview.sampleAt'), at: snapshot.computedAt, items: [
      [t('overview.tracked'), tracked ?? DASH],
      [t('overview.eligible'), tracked ? `${eligible} · ${pct(eligible / tracked * 100, 1)}` : eligible],
      [t('overview.excluded'), excluded ?? DASH],
    ] },
    { title: t('overview.currentMarket'), at: market.at, items: [
      [t('overview.tracked'), market.tracked ?? DASH], [t('overview.computed'), market.computed ?? DASH],
    ] },
  ] as const
  return (
    <div role="note" aria-label={t('overview.eventSample')} className="flex shrink-0 flex-col gap-2 border-b border-rule-2 bg-panel px-3 py-[10px]">
      <div className="flex flex-wrap gap-x-8 gap-y-2">
        {groups.map((group) => (
          <div key={group.title} className="flex flex-wrap items-baseline gap-x-4 gap-y-1.5">
            <Label>{group.title}</Label>
            <span className="n text-[9.5px] text-ink-3">{snapshotStamp(group.at)}</span>
            {group.items.map(([label, value]) => (
              <span key={label} className="text-[10.5px] whitespace-nowrap text-ink-2">{label} <span className="n text-[11.5px] text-ink-hi">{value}</span></span>
            ))}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[10.5px] text-ink-2">
        {reasons.length
          ? <><Label className="self-center">{t('overview.excludedReasons')}</Label>{reasons.map((row) => <span key={row.label}><span className="n text-ink">{row.count}</span> {row.label}</span>)}</>
          : <span>{t(excluded === null ? 'overview.sampleNoTracked' : excluded ? 'overview.sampleNoReasons' : 'overview.sampleNoneExcluded')}</span>}
      </div>
      <span className="text-[10.5px] text-ink-3">{t('overview.sampleNote')}</span>
    </div>
  )
}

function BreadthPanel({ metrics }: { metrics: BreadthMetric[] }) {
  const { t, locale } = useI18n()
  return (
    <Panel
      title={t('overview.eventBreadth')}
      note={`${t('overview.eligible')} ${metrics[0]?.universeSize ?? DASH} · Δ ${locale !== 'en' ? zhText(locale, '相對') : 'vs'} 1h`}
      className="w-[604px] shrink-0 border-r border-rule-2"
    >
      <div className="flex flex-col px-3 py-[10px]">
        {metrics.map((b) => {
          // A falling "below crash midpoint" is an improvement, so its delta
          // is coloured by meaning, not by sign.
          const delta = b.delta1hPp
          const ink = delta === null ? INK.faint : delta === 0 ? INK.dim : delta > 0 !== b.inverted ? INK.up : INK.down
          return (
            <div
              key={b.key}
              className="flex h-[34px] items-center gap-3 border-b border-[#10141A] compact:h-auto compact:flex-wrap compact:gap-x-2 compact:gap-y-1.5 compact:py-2.5"
            >
              <span className="w-[158px] compact:w-auto compact:flex-1 font-sans text-[11px] leading-none text-ink">
                {t(BREADTH_LABEL[b.key])}
              </span>
              <span className="n w-[52px] text-right text-[13px] text-ink-hi">
                {pct(b.pct, 1)}
              </span>
              <MiniBar
                className="compact:order-1 compact:h-1.5 compact:w-full"
                width={228}
                height={10}
                value={b.pct}
                color={BREADTH_INK[b.key] ?? INK.dim}
                midpoint
              />
              <span className="n w-[52px] text-right text-[10.5px] text-ink-3">
                {b.count} / {b.universeSize}
              </span>
              <span
                className="n w-12 text-right text-[10.5px]"
                style={{ color: ink }}
              >
                {deltaPp(delta)}
              </span>
            </div>
          )
        })}
      </div>
    </Panel>
  )
}

/* ── sector matrix ─────────────────────────────────────────────────── */

const SECTOR_TREND: Record<SectorAggregate['trend'], { label: string; cls: string }> = {
  ROTATING_IN: { label: 'ROTATING IN', cls: 'b-leader' },
  IN_LINE: { label: 'IN LINE', cls: 'b-mild' },
  LAGGING: { label: 'LAGGING', cls: 'b-rejected' },
  ROTATING_OUT: { label: 'ROTATING OUT', cls: 'b-broken' },
}

function SectorMatrix({ sectors }: { sectors: SectorAggregate[] }) {
  const { t, tr } = useI18n()
  return (
    <Panel
      title={t('overview.sectorRecoveryMatrix')}
      note={tr('median recovery · breadth · sector alpha')}
      className="w-[904px] shrink-0 border-r border-rule-2 max-[1280px]:w-[754px]"
    >
      <div className="compact:overflow-x-auto"><div className="compact:min-w-[640px]">
      <div className="flex px-[14px] pt-[6px]">
        <Label className="w-24">{t('common.sector')}</Label>
        <Label className="w-10 text-right">N</Label>
        <Label className="w-[250px] pr-2 text-right compact:w-[130px]">{t('overview.medianRecovery')}</Label>
        <Label className="w-[210px] pr-2 text-right compact:w-[120px]">% &gt; EMA200</Label>
        <Label className="w-[74px] text-right">Alpha</Label>
        <Label className="w-[88px] text-right">{tr('Leaders')}</Label>
        <Label className="flex-1 text-right">{tr('Trend')}</Label>
      </div>
      {sectors.map((s) => {
        const trend = SECTOR_TREND[s.trend]
        return (
          <div
            key={s.sector}
            className="flex h-[26px] items-center border-t border-[#10141A] px-[14px] compact:h-10"
          >
            <span className="w-24 font-sans text-[11px] leading-none font-medium text-ink-hi">
              {tr(s.sector)}
            </span>
            <span className="n w-10 text-right text-[10.5px] text-ink-3">{s.count}</span>
            <div className="flex w-[250px] items-center justify-end gap-2 pr-2 compact:w-[130px]">
              <MiniBar
                className="compact:w-[60px]"
                width={150}
                value={s.medianRecoveryPct}
                color={recoveryColor(s.medianRecoveryPct)}
              />
              <span className="n w-11 text-right text-[11px] text-ink">
                {pct(s.medianRecoveryPct, 1)}
              </span>
            </div>
            <div className="flex w-[210px] items-center justify-end gap-2 pr-2 compact:w-[120px]">
              <MiniBar className="compact:w-[50px]" width={110} value={s.aboveEma200Pct} color={INK.blue} />
              <span className="n w-11 text-right text-[11px] text-ink-2">
                {pct(s.aboveEma200Pct, 1)}
              </span>
            </div>
            <span
              className="n w-[74px] text-right text-[11px]"
              style={{ color: s.medianAlphaPct > 0 ? INK.up : INK.down }}
            >
              {signedPct(s.medianAlphaPct)}
            </span>
            <span className="n w-[88px] text-right text-[10.5px] text-ink-2">
              {s.leaderCount} / {s.count}
            </span>
            <span className="flex-1 text-right">
              <Badge variant={trend.cls}>{tr(trend.label)}</Badge>
            </span>
          </div>
        )
      })}
      </div></div>
    </Panel>
  )
}

/* ── rotation extremes ─────────────────────────────────────────────── */

function ExtremeList({
  title,
  ink,
  rows,
  onOpen,
}: {
  title: string
  ink: string
  rows: RecoveryAsset[]
  onOpen: (symbol: string) => void
}) {
  return (
    <div className="flex w-1/2 flex-col border-r border-rule last:border-r-0 compact:w-auto">
      <div className="flex items-center gap-[7px] px-3 pt-[9px] pb-[6px]">
        <span className="block h-[10px] w-[2px]" style={{ background: ink }} />
        <Label style={{ color: ink }}>{title}</Label>
      </div>
      {rows.map((a) => (
        <button
          key={a.symbol}
          type="button"
          onClick={() => onOpen(a.symbol)}
          className="flex h-[30px] items-center gap-2 border-t border-[#10141A] px-3 text-left hover:bg-[#11161C] compact:h-11 compact:gap-3"
        >
          <span className="n w-4 text-[9.5px] text-ink-3">{a.rotationRank}</span>
          <span className="n w-[62px] text-[11.5px] font-medium text-ink-hi compact:w-auto compact:min-w-0 compact:flex-1 compact:truncate">{a.symbol}</span>
          <span
            className="n w-[52px] text-right text-[11px]"
            style={{ color: a.relative.deleveragingAlphaPct > 0 ? INK.up : INK.down }}
          >
            {signedPct(a.relative.deleveragingAlphaPct)}
          </span>
          <span className="n w-[46px] text-right text-[11px] text-ink-2">
            {pct(a.recovery.recoveryPct)}
          </span>
          <span className="ml-auto compact:ml-0">
            <Badge variant={emaClass(a.trend.state)}>{emaShort(a.trend.state)}</Badge>
          </span>
        </button>
      ))}
    </div>
  )
}

/* ── page ──────────────────────────────────────────────────────────── */

export default function OverviewPage() {
  const navigate = useNavigate()
  const app = useAppData()
  const { t, tr, locale } = useI18n()
  const { event, revision } = useEventScope(null)
  const overview = useOverview(event?.id, revision)
  const { data, snapshot } = overview
  const clock = useClock(revision, 15_000)
  const now = clock ?? revision ?? 0
  const verdict = useEventVerdict()

  const openSymbol = (symbol: string) => navigate(symbolPath(symbol, 'overview'))
  useHotkeys({
    r: () => navigate('/rotation'),
    m: () => navigate('/map'),
    w: () => navigate('/watchlist'),
  })

  return (
    <AppShell
      module={t('shell.overview')}
      status={[
        { key: t('shell.event'), value: event?.id ?? (verdict === 'NONE' ? t('shell.none') : verdict === 'PENDING' ? t('shell.pending') : t('shell.unknown')) },
        { key: t('common.interval'), value: event?.interval ?? '15m' },
        { key: event ? t('overview.eventSample') : t('common.universe'), value: `${event?.universeSize ?? app.health?.universe.discovered ?? DASH} USDT-M perp` },
        { key: event ? t('common.lastCalc') : t('common.lastPoll'), value: snapshotStamp(event ? snapshot?.computedAt : app.lastPolledAt) },
      ]}
      keys={[
        { key: 'R', action: t('shell.rotation') },
        { key: 'M', action: t('shell.marketMap') },
        { key: 'W', action: t('shell.watchlist') },
      ]}
    >
      {event ? <SnapshotNotice title={t('overview.eventSnapshotError')} results={[overview]} /> : null}

      {!event && app.state === 'INITIALIZING' ? (
        <OverviewSkeleton />
      ) : !event && app.health === null ? (
        // Never reached the backend. The shell carries the error and its retry.
        <div className="flex flex-1 flex-col items-center justify-center gap-3 compact:px-6 compact:py-10 compact:text-center"><Badge variant="b-err">ERROR</Badge><div className="text-[19px] font-semibold tracking-[.03em] text-ink-hi">{t('overview.errorTitle')}</div><div className="inact max-w-[520px] text-center">{t('overview.errorBody')}</div></div>
      ) : !event ? (
        <NoActiveOverview />
      ) : !data && overview.loading ? (
        <OverviewSkeleton />
      ) : !data || !snapshot ? (
        <NoActiveOverview
          header={<EventHeader event={event} now={now} />}
          monitor={<RegimeTrack event={event} now={now} />}
          eventContent={() => (
            <div className="flex flex-1 items-center justify-center p-8">
              <span className="inact">{t('overview.eventSnapshotError')}</span>
            </div>
          )}
        />
      ) : (
        <NoActiveOverview
          header={<EventHeader event={event} now={now} />}
          monitor={<RegimeTrack event={event} now={now} />}
          eventContent={(market) => <>
          <SectionBand title={t('overview.eventRecovery')} rail="#C99A3A" note={`${event.id} · ${tr('event-relative')}`} />
          <SectionRegion rail="#C99A3A">
          <EventSampleNote snapshot={snapshot} market={market} />
          <div className="flex h-[300px] shrink-0 border-b border-rule-2 m-stack">
            <BreadthPanel metrics={data.breadth.metrics} />
            <Panel
              title={t('overview.recoveryDistribution')}
              note={`${tr('median')} ${pct(data.recoveryDistribution.median, 1)}`}
              className="min-w-0 flex-1 border-r border-rule-2"
            >
              <div className="flex-1 px-[14px] pt-[6px]">
                <DistributionHistogram
                  distribution={data.recoveryDistribution}
                  kind="recovery"
                  medianLabel={`${locale !== 'en' ? zhText(locale, '中位數') : 'MEDIAN'} ${pct(data.recoveryDistribution.median, 1)}`}
                />
              </div>
              <div className="flex gap-[14px] px-[14px] pb-[10px] compact:flex-wrap compact:gap-y-1">
                <span className="n text-[9.5px] text-ink-3">
                  P25 {pct(data.recoveryDistribution.p25, 1)}
                </span>
                <span className="n text-[9.5px] text-ink-3">
                  P75 {pct(data.recoveryDistribution.p75, 1)}
                </span>
                <span className="n text-[9.5px]" style={{ color: INK.amber }}>
                  IQR {(data.recoveryDistribution.p75 - data.recoveryDistribution.p25).toFixed(1)}pp
                  — {tr('wide')}
                </span>
              </div>
            </Panel>
            <Panel
              title={t('overview.crashDistribution')}
              note={`${tr('median')} ${signedPct(data.crashDistribution.median)}`}
              className="min-w-0 flex-1"
            >
              <div className="flex-1 px-[14px] pt-[6px]">
                <DistributionHistogram
                  distribution={data.crashDistribution}
                  kind="crash"
                  medianLabel={`${locale !== 'en' ? zhText(locale, '中位數') : 'MEDIAN'} ${signedPct(data.crashDistribution.median)}`}
                />
              </div>
              <div className="flex gap-[14px] px-[14px] pb-[10px] compact:flex-wrap compact:gap-y-1">
                <span className="n text-[9.5px] text-ink-3">
                  {locale !== 'en' ? '重挫以上' : 'Severe+'} {event.severeCrashCount} {locale !== 'en' ? zhText(locale, '標的') : 'sym'} (
                  {pct((event.severeCrashCount / event.universeSize) * 100, 1)})
                </span>
                <span className="n text-[9.5px] text-ink-3">
                  {tr('Worst')} {signedPct(Math.min(...data.bottomAlpha.map((a) => a.crash.drawdownPct)))}
                </span>
              </div>
            </Panel>
          </div>

          <div className="flex h-[300px] shrink-0 border-b border-rule-2 m-stack">
            <Panel
              className="w-[754px] shrink-0 border-r border-rule-2 max-[1280px]:w-[604px]"
              title={t('overview.breadthTimeline')}
              right={
                <div className="flex gap-[14px] compact:flex-wrap compact:gap-y-1">
                  {[
                    { k: '> EMA20', c: INK.ema20 },
                    { k: '> EMA200', c: INK.ema200 },
                    { k: t('overview.recoveryGt50'), c: INK.up },
                  ].map((l) => (
                    <div key={l.k} className="flex items-center gap-[6px]">
                      <span className="block h-[2px] w-3" style={{ background: l.c }} />
                      <span className="n text-[9.5px] text-ink-2">{l.k}</span>
                    </div>
                  ))}
                </div>
              }
            >
              <div className="flex-1 px-2 py-2">
                <BreadthTimeline points={data.breadth.timeline} phases={event.phases} />
              </div>
            </Panel>
            <Panel
              title={t('overview.rotationExtremes')}
              note={t('overview.rankedAlpha')}
              className="min-w-0 flex-1"
            >
              <div className="flex min-h-0 flex-1 m-stack">
                <ExtremeList
                  title={t('overview.absorbingBid')}
                  ink={INK.up}
                  rows={data.topAlpha}
                  onOpen={openSymbol}
                />
                <ExtremeList
                  title={t('overview.losingBid')}
                  ink={INK.down}
                  rows={data.bottomAlpha}
                  onOpen={openSymbol}
                />
              </div>
            </Panel>
          </div>

          <div className="flex min-h-0 flex-1 m-stack">
            <SectorMatrix sectors={data.sectors} />
            <Panel
              title={t('overview.phaseLog')}
              note={`${event.phases.length} ${tr('transitions')}`}
              className="min-w-0 flex-1"
            >
              <div className="min-h-0 flex-1 overflow-auto" {...scrollRegion(t('overview.phaseLog'))}>
                {[...event.phases].reverse().map((p) => {
                  const [, ink] = regimeInk(p.regime, true)
                  return (
                    <div
                      key={p.regime + p.startedAt}
                      className="flex gap-[10px] border-b border-[#10141A] px-[14px] py-[7px]"
                    >
                      <span className="n w-[84px] shrink-0 text-[9.5px] text-ink-3 compact:w-[96px]">
                        {utcStamp(p.startedAt)}
                      </span>
                      <span className="block w-[3px] shrink-0" style={{ background: ink }} />
                      <div className="min-w-0">
                        <div
                          className="n text-[10.5px] leading-[1.2] font-medium tracking-[0.06em]"
                          style={{ color: ink }}
                        >
                          {tr(p.headline)}
                        </div>
                        <div className="mt-[3px] font-sans text-[10.5px] leading-[1.45] text-ink-2">
                          {tr(p.detail)}
                        </div>
                      </div>
                    </div>
                  )
                })}
              </div>
            </Panel>
          </div>
          </SectionRegion>
          </>}
        />
      )}
    </AppShell>
  )
}

function OverviewSkeleton() {
  const { health } = useAppData()
  const { t } = useI18n()
  const discovered = health?.universe.discovered ?? 0
  const loaded = health?.universe.loaded ?? 0
  const progress = discovered ? Math.min(100, loaded / discovered * 100) : 0
  return (
    <div className="flex min-h-0 flex-1 flex-col compact:flex-none">
      <div className="m-hide flex h-[108px] shrink-0 items-center gap-6 border-b border-rule-2 bg-panel px-[18px]">
        <div className="sk h-[21px] w-[300px]" />
        <div className="ml-auto flex gap-8">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex flex-col gap-2">
              <div className="sk h-[8px] w-[64px]" />
              <div className="sk2 h-[18px] w-[52px]" />
            </div>
          ))}
        </div>
      </div>
      <div className="m-hide h-[62px] shrink-0 border-b border-rule-2 bg-panel-2" />
      <div className="m-hide flex h-[300px] shrink-0 border-b border-rule-2">
        <div className="w-[604px] border-r border-rule-2 bg-panel">
          <PanelHeader title={t('overview.eventBreadth')} />
          <div className="px-3 py-[10px]">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <SkeletonRow key={i} widths={[150, 44, 220, 40]} alt={i % 2 === 1} />
            ))}
          </div>
        </div>
        <div className="flex-1 border-r border-rule-2 bg-panel">
          <PanelHeader title={t('overview.recoveryDistribution')} />
        </div>
        <div className="flex-1 bg-panel">
          <PanelHeader title={t('overview.crashDistribution')} />
        </div>
      </div>
      <div role="status" className="flex flex-1 flex-col items-center justify-center gap-3 compact:px-6 compact:py-20 compact:text-center">
        <Badge variant="b-load">{t('shell.initializing')}</Badge>
        <span className="font-sans text-[13px] font-medium text-ink-hi">{t('overview.initializingTitle')}</span>
        <span className="inact">{t('overview.initializingBody')}</span>
        <div className="h-1.5 w-[360px] bg-[#101419] compact:w-full compact:max-w-[360px]"><div className="h-full bg-blue" style={{ width: `${progress}%` }} /></div>
        <span className="n text-[10px] text-ink-3">{loaded} / {discovered || DASH}</span>
      </div>
    </div>
  )
}
