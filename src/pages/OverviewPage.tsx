/**
 * Overview — universe level. Answers "which market are we in, and how broad
 * is the recovery" before any symbol is named.
 */

import { useCallback, useMemo, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import {
  Badge,
  ErrorBanner,
  Label,
  Panel,
  PanelHeader,
  MiniBar,
  SkeletonRow,
  SectionBand,
  SectionRegion,
  StatCell,
  StaleRibbon,
} from '@/components/primitives'
import { BreadthTimeline, DistributionHistogram } from '@/components/charts/Statistical'
import { useActiveEvent, useOverview, usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useClock, useRepository } from '@/data/repository'
import { useAppData } from '@/data/app-state'
import { useI18n } from '@/i18n'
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
  pct,
  price,
  signedPct,
  utcDate,
  utcStamp,
  utcTime,
} from '@/design/format'
import type { BreadthMetric, MarketEvent, RecoveryAsset, SectorAggregate } from '@contracts/types'
import type { AlwaysOnSymbol } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

function CurrentExtremes({ weakest, strongest, locale }: { weakest: AlwaysOnSymbol[]; strongest: AlwaysOnSymbol[]; locale: 'en' | 'zh-TW' }) {
  const zh = locale === 'zh-TW'
  const headers = zh ? ['標的','價格','6h','6h 回撤','距 EMA20','距 EMA200','主動買入','品質'] : ['Symbol','Price','6h','DD 6h','vs EMA20','vs EMA200','Taker','Quality']
  return <Panel title={zh ? '當前市場極值' : 'CURRENT MARKET EXTREMES'} note={zh ? '非事件相對值' : 'not event-relative'} className="min-w-0 flex-1"><div className="flex min-h-0 flex-1">{[
    { title: zh ? '最弱 · 6H 回撤' : 'WEAKEST · 6H DRAWDOWN', rows: weakest },
    { title: zh ? '最強 · 6H 報酬' : 'STRONGEST · 6H RETURN', rows: strongest },
  ].map((group) => <div key={group.title} className="flex min-w-0 w-1/2 flex-col border-r border-rule last:border-r-0"><div className="px-3 py-2"><Label>{group.title}</Label></div><table className="rt overview-extremes-table w-full"><colgroup>{[94,76,60,66,70,74,60,80].map((width, index) => <col key={index} className={index === 4 ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{headers.map((header, index) => <th key={header} className={`${index === 0 ? 'l' : ''} ${index === 4 ? 'drop-1280' : ''}`}>{header}</th>)}</tr></thead><tbody>{group.rows.map((row) => <tr key={row.symbol}><td className="l n text-ink-hi">{row.symbol}</td><td className="n">{price(row.lastClose)}</td><td className="n">{signedPct(row.returnsPct.h6, 2)}</td><td className="n">{signedPct(row.drawdown6hPct, 2)}</td><td className="drop-1280 n">{signedPct(row.distanceFromEma20Pct, 2)}</td><td className="n">{signedPct(row.distanceFromEma200Pct, 2)}</td><td className="n">{row.takerBuyRatio24h === null ? DASH : pct(row.takerBuyRatio24h * 100, 1)}</td><td><Badge variant={row.dataQuality.missing.length ? 'q-partial' : 'q-fresh'}>{enumLabel(row.dataQuality.missing.length ? 'PARTIAL' : 'FRESH', locale)}</Badge></td></tr>)}</tbody></table></div>)}</div></Panel>
}

function NoActiveOverview({ header, monitor, eventContent }: { header?: ReactNode; monitor?: ReactNode; eventContent?: ReactNode }) {
  const { health, lastPolledAt } = useAppData()
  const { t, locale } = useI18n()
  const repository = useRepository()
  const statusRun = useCallback(() => repository.getMarketStatus!(), [repository])
  const breadthRun = useCallback(() => repository.getMarketBreadth!(), [repository])
  const symbolsRun = useCallback(() => repository.getMarketSymbols!(), [repository])
  const stressRun = useCallback(() => repository.getMarketStress!(), [repository])
  const statusQuery = usePollingSnapshot(statusRun, 'overview:market-status', 60_000, Boolean(repository.getMarketStatus))
  const breadthQuery = usePollingSnapshot(breadthRun, 'overview:market-breadth', 60_000, Boolean(repository.getMarketBreadth))
  const symbolsQuery = usePollingSnapshot(symbolsRun, 'overview:market-symbols', 60_000, Boolean(repository.getMarketSymbols))
  const stressQuery = usePollingSnapshot(stressRun, 'overview:market-stress', 60_000, Boolean(repository.getMarketStress))
  const marketStatus = statusQuery.data
  const marketBreadth = breadthQuery.data
  const currentSymbols = symbolsQuery.data?.rows ?? []
  const candidate = marketStatus?.stress.candidate ?? stressQuery.data?.current ?? health?.noEventCandidate
  const candidateText = signedPct(candidate?.medianDrawdownPct, 2)
  const observedAt = candidate && 'knownAt' in candidate ? candidate.knownAt
    : candidate && 'at' in candidate ? candidate.at
      : statusQuery.snapshot?.computedAt ?? health?.computedAt ?? lastPolledAt
  const nextClose = observedAt ? Math.ceil(observedAt / 900_000) * 900_000 : null
  const discovered = marketStatus?.universeSize ?? health?.universe.discovered ?? 0
  const loaded = marketStatus?.computedSymbols ?? health?.universe.loaded ?? 0
  const failed = health?.universe.failed ?? 0
  const breadthRows = [
    { label: t('overview.aboveEma200'), pct: marketBreadth?.aboveEma200.pct, count: marketBreadth?.aboveEma200.count },
    { label: t('overview.aboveEma20'), pct: marketBreadth?.aboveEma20.pct, count: marketBreadth?.aboveEma20.count },
    { label: 'EMA20 > EMA200', pct: marketBreadth?.ema20AboveEma200.pct, count: marketBreadth?.ema20AboveEma200.count },
    ...(marketBreadth?.belowReturnThresholds ?? []).slice(0, 2).map((row) => ({ label: `Return ≤ ${row.thresholdPct}%`, pct: row.pct, count: row.count })),
    ...(marketBreadth?.belowDrawdownThresholds ?? []).slice(0, 1).map((row) => ({ label: `Drawdown ≤ ${row.thresholdPct}%`, pct: row.pct, count: row.count })),
  ]
  const strongest = [...currentSymbols].filter((row) => row.returnsPct.h6 !== null).sort((a, b) => (b.returnsPct.h6 ?? -Infinity) - (a.returnsPct.h6 ?? -Infinity)).slice(0, 5)
  const weakest = [...currentSymbols].filter((row) => row.drawdown6hPct !== null).sort((a, b) => (a.drawdown6hPct ?? Infinity) - (b.drawdown6hPct ?? Infinity)).slice(0, 5)
  const stat = (label: string, value: string | number, sub: string, color?: string) => (
    <StatCell label={label} value={value} sub={sub} color={color} />
  )
  return (
    <>
      {header ?? <div className="flex h-[108px] shrink-0 border-b border-rule-2 bg-panel">
        <div className="flex w-[520px] shrink-0 flex-col justify-center gap-2 px-[18px] py-[13px]">
          <div className="flex items-center gap-[10px]"><Label>{t('overview.marketStatus')}</Label><span className="n text-[9.5px] text-ink-3">{t('overview.noActiveMeta')}</span></div>
          <div className="font-sans text-[21px] leading-none font-semibold tracking-[0.03em] text-ink-hi">{t('overview.noActiveTitle')}</div>
          <div className="flex items-center gap-[11px]">
            <Badge variant="b-monitor" style={{ fontSize: 11, padding: '5px 9px', letterSpacing: '.14em', fontWeight: 600 }}>{t('shell.monitoring')}</Badge>
            <span className="n text-[10.5px] text-ink-2">{t('overview.lastEvaluated')} {observedAt ? `${utcTime(observedAt)}:00 UTC` : DASH}</span>
            <span className="n text-[10.5px] text-ink-3">{t('overview.nextClose')} {nextClose ? `${utcTime(nextClose)} UTC` : DASH}</span>
          </div>
        </div>
        <div className="flex flex-1 items-stretch">
          {stat(t('common.status'), t('shell.monitoring'), t('overview.detectorArmed'))}
          {stat(t('common.feed'), t('shell.live'), t('overview.feedSub'), INK.up)}
          {stat(t('common.universe'), discovered, 'USDT-M perp')}
          {stat(t('common.loaded'), loaded, t('overview.seriesCached'))}
          {stat(t('common.failed'), failed, failed ? `${failed}` : t('overview.noSymbolErrors'))}
          {stat(t('overview.latestStressCandidate'), candidateText, t('overview.median6hDrawdown'), INK.base)}
        </div>
      </div>}

      {monitor ?? <div className="flex h-[62px] shrink-0 border-b border-rule-2 bg-panel-2">
        <div className="flex w-24 shrink-0 items-center border-r border-rule px-[14px]"><Label className="leading-[1.4]">{t('overview.monitorStatus')}</Label></div>
        {[
          { title: t('overview.feedLive'), color: INK.up, a: 'binance-futures', b: `${t('common.lastPoll')} ${lastPolledAt ? `${utcTime(lastPolledAt)} UTC` : DASH}`, dot: true },
          { title: t('overview.eventNone'), color: INK.base, a: t('overview.noQualifyingEpisode'), b: t('overview.criteriaNotSatisfied') },
          { title: t('overview.modelInactive'), color: INK.base, a: t('overview.noBaseline'), b: t('overview.buildsOnDetection') },
          { title: t('overview.detectorArmedLong'), color: INK.blue, a: t('overview.evaluatesBars'), b: `${t('rotation.nextEvaluation')} ${nextClose ? `${utcTime(nextClose)} UTC` : DASH}` },
          { title: t('overview.coverageOk'), color: INK.base, a: `${loaded} ${t('common.loaded')} / ${discovered} ${t('common.discovered')}`, b: `${failed} ${t('common.failed')} · ${t('common.floor')} 80%` },
        ].map((item) => (
          <div key={item.title} className="flex flex-1 flex-col justify-center gap-1.5 border-r border-rule px-[13px] last:border-r-0">
            <div className="flex items-center gap-[7px]">{item.dot ? <span className="h-[5px] w-[5px] rounded-full bg-up-hi" /> : null}<span className="n text-[10px] font-semibold tracking-[.1em]" style={{ color: item.color }}>{item.title}</span></div>
            <span className="n text-[9.5px] text-ink-3">{item.a}</span><span className="n text-[9.5px] text-ink-3">{item.b}</span>
          </div>
        ))}
      </div>}

      <SectionBand title={t('overview.currentMarket')} rail="#74ADDA" note="closed 15m · always present" />
      <SectionRegion rail="#74ADDA">
      <div className="flex h-[300px] shrink-0 border-b border-rule-2">
        <Panel title={t('overview.marketBreadth')} note="CURRENT MARKET · CLOSED 15m" className="w-[456px] shrink-0 border-r border-rule-2">
          <div className="flex flex-col px-3 py-[10px]">{breadthRows.map((row) => <div key={row.label} className="flex h-[34px] items-center gap-2 border-b border-[#10141A]"><span className="w-[126px] shrink-0 font-sans text-[10.5px] text-ink-2">{row.label}</span><span className="n w-[48px] shrink-0 text-right text-[13px] text-ink">{pct(row.pct ?? null, 1)}</span><MiniBar width={126} height={10} value={row.pct ?? 0} color={INK.blue} /><span className="n w-[46px] shrink-0 text-right text-ink-3">{row.count ?? DASH}</span></div>)}</div>
          <div className="inact mt-auto px-3 pb-[11px]">computed {loaded} / {discovered} · percentages use the computed set</div>
        </Panel>
        <Panel title="RETURN DISTRIBUTION" note="median · P25 · P10" className="min-w-0 flex-1 border-r border-rule-2"><div className="px-[14px] pt-3">{Object.entries(marketStatus?.returnsPct ?? {}).map(([key, value]) => <div key={key} className="grid h-11 grid-cols-[54px_1fr_1fr_1fr] items-center gap-1 border-b border-rule"><Label>{key.toUpperCase()}</Label><span className="n text-ink">{signedPct(value.median, 2)}</span><span className="n text-ink-2">P25 {signedPct(value.p25, 2)}</span><span className="n text-ink-3">P10 {signedPct(value.p10, 2)}</span></div>)}</div></Panel>
        <Panel title="EMA STRUCTURE" note={`${marketStatus?.ema.coverage ?? 0} warm`} className="w-[352px] shrink-0"><div className="px-[14px] pt-3">{[
          ['Above EMA20', marketStatus?.ema.aboveEma20Pct], ['Above EMA200', marketStatus?.ema.aboveEma200Pct], ['EMA20 > EMA200', marketStatus?.ema.ema20AboveEma200Pct], ['Median dist. EMA20', marketStatus?.ema.medianDistanceFromEma20Pct], ['Median dist. EMA200', marketStatus?.ema.medianDistanceFromEma200Pct],
        ].map(([label, value]) => <div key={String(label)} className="flex h-10 items-center border-b border-rule"><span className="flex-1 text-[11px] text-ink-2">{label}</span><span className="n text-[13px] text-ink">{pct(value as number | null | undefined, 1)}</span></div>)}</div></Panel>
      </div>

      <div className="flex h-[300px] shrink-0 border-b border-rule-2">
        <Panel title={t('overview.latestStressCandidate')} note={t('overview.productionDetector')} className="w-[754px] shrink-0 border-r border-rule-2 max-[1280px]:w-[428px]">
          <div className="flex items-end gap-4 px-4 pt-4"><div><Label>{t('overview.median6hDrawdown')}</Label><div className="n mt-[9px] text-[30px] leading-none text-ink-hi">{candidateText}</div></div><div className="pb-[3px]"><div className="n text-[10px] text-ink-3">{t('overview.observed')} {observedAt ? `${utcTime(observedAt)}:00 UTC` : DASH}</div><div className="mt-1.5 text-[10px] text-ink-3">{t('overview.worstCandidate')}</div></div><div className="flex-1" /><div className="pb-[3px] text-right"><Badge variant="b-mild">{t('overview.belowTrigger')}</Badge><div className="n mt-2 text-[10px] text-ink-3">{t('overview.trigger')}</div></div></div>
          <div className="px-4 pt-[18px]"><div className="h-[10px] bg-[#101419]"><div className="h-full bg-[#2E3844]" style={{ width: `${Math.min(100, Math.abs(candidate?.medianDrawdownPct ?? 0) / 20 * 100)}%` }} /></div></div>
          <div className="px-4 pt-5"><div className="inact-hd mb-2.5">{t('overview.criteriaTitle')}</div>{[t('overview.criteriaMedian'), t('overview.criteriaBreadth'), t('overview.criteriaBreadth'), t('overview.criteriaBreadth')].map((rule, index) => <div key={index} className="flex h-6 items-center gap-2.5 border-t border-[#10141A]"><span className="h-[7px] w-[7px] border border-[#3A424D]" /><span className="flex-1 text-[10.5px] text-ink-3">{rule}</span><span className="n text-[10.5px] text-ink-3">{index === 0 ? candidateText : `${marketStatus?.stress.conditionCount ?? 0} / ${marketStatus?.stress.minimumConditions ?? 2}`}</span></div>)}</div>
          <div className="inact mt-auto px-4 pb-[11px]">{t('overview.criteriaFooter')}</div>
        </Panel>
        <CurrentExtremes weakest={weakest} strongest={strongest} locale={locale} />
      </div>
      </SectionRegion>

      {eventContent ?? <>
      <SectionBand title={t('overview.eventRecovery')} rail="#2A323C" note={t('common.inactive')} />
      <SectionRegion rail="#2A323C" className="flex min-h-0 flex-1">
      <div className="flex min-h-0 flex-1">
        <Panel title={t('overview.sectorRecovery')} note={t('common.inactive')} className="w-[904px] shrink-0 border-r border-rule-2"><div className="flex px-[14px] py-2"><Label className="w-24">{t('common.sector')}</Label><Label className="ml-auto">{t('common.inactive')}</Label></div>{['L1','L2','Meme','DeFi','AI','Gaming','Other'].map((sector) => <div key={sector} className="flex h-[22px] items-center border-t border-[#10141A] px-[14px]"><span className="w-24 text-ink-3">{sector}</span><span className="dash ml-auto">—</span><Badge variant="b-none" className="ml-8">{t('common.inactive')}</Badge></div>)}</Panel>
        <Panel title={t('overview.phaseLog')} note="0"><div className="p-[14px]"><div className="inact-hd">{t('overview.noPhaseLog')}</div><div className="inact mt-3">FOMO → DELEVERAGING → EARLY RECOVERY → BROAD RECOVERY → ROTATION → RISK OFF</div></div></Panel>
      </div>
      </SectionRegion>
      </>}
    </>
  )
}

/* ── event header ──────────────────────────────────────────────────── */

function EventHeader({ event, now }: { event: MarketEvent; now: number }) {
  const { t } = useI18n()
  return (
    <div className="flex h-[108px] shrink-0 border-b border-rule-2 bg-panel">
      <div className="flex w-[520px] shrink-0 flex-col justify-center gap-2 px-[18px] py-[13px]">
        <div className="flex items-center gap-[10px]">
          <Label>{t('overview.marketEvent')}</Label>
          <span className="n text-[9.5px] text-ink-3">
            {event.id} · {event.interval} · USDT-M PERP
          </span>
        </div>
        <div className="font-sans text-[21px] leading-none font-semibold tracking-[0.03em] text-ink-hi">
          ALTCOIN DELEVERAGING EVENT
        </div>
        <div className="flex items-center gap-[11px]">
          <Badge
            variant={regimeClass(event.regime)}
            style={{ fontSize: 11, padding: '5px 9px', letterSpacing: '0.14em', fontWeight: 600 }}
          >
            {regimeLabel(event.regime)}
          </Badge>
          <span className="n text-[10.5px] text-ink-2">
            regime since {utcStamp(event.regimeSince)} UTC · {duration(now - event.regimeSince)}
          </span>
          <span className="n text-[10.5px] text-ink-3">
            phase {REGIME_ORDER.indexOf(event.regime) + 1} / {REGIME_ORDER.length}
          </span>
        </div>
      </div>
      <div className="flex flex-1 items-stretch">
        <StatCell label={t('overview.started')} value={utcDate(event.startedAt)} sub={`${utcTime(event.startedAt)} UTC`} />
        <StatCell label={t('common.universe')} value={event.universeSize} sub="USDT-M perp" />
        <StatCell
          label={t('overview.medianDrawdown')}
          value={signedPct(event.medianDrawdownPct)}
          sub="peak to structural low"
          color={INK.down}
        />
        <StatCell
          label={t('overview.severeCrash')}
          value={event.severeCrashCount}
          sub={`${((event.severeCrashCount / event.universeSize) * 100).toFixed(1)}% of universe`}
        />
        <StatCell
          label={t('overview.medianRecovery')}
          value={pct(event.medianRecoveryPct, 1)}
          sub={`IQR ${(event.recoveryP75Pct - event.recoveryP25Pct).toFixed(1)}pp`}
        />
        <StatCell
          label={t('overview.newHighs')}
          value={event.newHighCount}
          sub="FOMO high broken"
          color={INK.up}
        />
      </div>
    </div>
  )
}

/* ── regime track ──────────────────────────────────────────────────── */

function RegimeTrack({ event, now }: { event: MarketEvent; now: number }) {
  const byRegime = useMemo(
    () => new Map(event.phases.map((p) => [p.regime, p])),
    [event.phases],
  )
  return (
    <div className="flex h-[62px] shrink-0 border-b border-rule-2 bg-panel-2">
      <div className="flex w-24 shrink-0 items-center border-r border-rule px-[14px]">
        <Label className="leading-[1.4]">
          Regime
          <br />
          Path
        </Label>
      </div>
      {REGIME_ORDER.map((regime) => {
        const phase = byRegime.get(regime)
        const active = event.regime === regime && phase?.endedAt === null
        const [bar, fg] = regimeInk(regime, active)
        const note = !phase
          ? 'not triggered'
          : phase.endedAt === null
            ? `current · ${duration(now - phase.startedAt)}`
            : duration(phase.endedAt - phase.startedAt)
        return (
          <div
            key={regime}
            className="relative flex flex-1 flex-col justify-center gap-[6px] border-r border-rule px-3"
          >
            <div className="absolute inset-x-0 top-0 h-[2px]" style={{ background: bar }} />
            <div className="flex items-center gap-[6px]">
              <span
                className="n text-[10px] leading-none font-semibold tracking-[0.1em]"
                style={{ color: fg }}
              >
                {regimeLabel(regime)}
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

function BreadthPanel({ metrics }: { metrics: BreadthMetric[] }) {
  const { t } = useI18n()
  return (
    <Panel
      title={t('overview.marketBreadth')}
      note={`${metrics[0]?.universeSize ?? 0} symbols · Δ vs 1h`}
      className="w-[604px] shrink-0 border-r border-rule-2"
    >
      <div className="flex flex-col px-3 py-[10px]">
        {metrics.map((b) => {
          // A falling "below crash midpoint" is an improvement, so its delta
          // is coloured by meaning, not by sign.
          const good = b.inverted ? b.delta1hPp < 0 : b.delta1hPp > 0
          return (
            <div
              key={b.key}
              className="flex h-[34px] items-center gap-3 border-b border-[#10141A]"
            >
              <span className="w-[158px] font-sans text-[11px] leading-none text-ink">
                {b.label}
              </span>
              <span className="n w-[52px] text-right text-[13px] text-ink-hi">
                {pct(b.pct, 1)}
              </span>
              <MiniBar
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
                style={{ color: good ? INK.up : INK.down }}
              >
                {deltaPp(b.delta1hPp)}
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
  const { t } = useI18n()
  return (
    <Panel
      title={t('overview.sectorRecoveryMatrix')}
      note="median recovery · breadth · sector alpha"
      className="w-[904px] shrink-0 border-r border-rule-2 max-[1280px]:w-[754px]"
    >
      <div className="flex px-[14px] pt-[6px]">
        <Label className="w-24">{t('common.sector')}</Label>
        <Label className="w-10 text-right">N</Label>
        <Label className="w-[250px] pr-2 text-right">{t('overview.medianRecovery')}</Label>
        <Label className="w-[210px] pr-2 text-right">% &gt; EMA200</Label>
        <Label className="w-[74px] text-right">Alpha</Label>
        <Label className="w-[88px] text-right">Leaders</Label>
        <Label className="flex-1 text-right">Trend</Label>
      </div>
      {sectors.map((s) => {
        const trend = SECTOR_TREND[s.trend]
        return (
          <div
            key={s.sector}
            className="flex h-[26px] items-center border-t border-[#10141A] px-[14px]"
          >
            <span className="w-24 font-sans text-[11px] leading-none font-medium text-ink-hi">
              {s.sector}
            </span>
            <span className="n w-10 text-right text-[10.5px] text-ink-3">{s.count}</span>
            <div className="flex w-[250px] items-center justify-end gap-2 pr-2">
              <MiniBar
                width={150}
                value={s.medianRecoveryPct}
                color={recoveryColor(s.medianRecoveryPct)}
              />
              <span className="n w-11 text-right text-[11px] text-ink">
                {pct(s.medianRecoveryPct, 1)}
              </span>
            </div>
            <div className="flex w-[210px] items-center justify-end gap-2 pr-2">
              <MiniBar width={110} value={s.aboveEma200Pct} color={INK.blue} />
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
              <Badge variant={trend.cls}>{trend.label}</Badge>
            </span>
          </div>
        )
      })}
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
    <div className="flex w-1/2 flex-col border-r border-rule last:border-r-0">
      <div className="flex items-center gap-[7px] px-3 pt-[9px] pb-[6px]">
        <span className="block h-[10px] w-[2px]" style={{ background: ink }} />
        <Label style={{ color: ink }}>{title}</Label>
      </div>
      {rows.map((a) => (
        <button
          key={a.symbol}
          type="button"
          onClick={() => onOpen(a.symbol)}
          className="flex h-[30px] items-center gap-2 border-t border-[#10141A] px-3 text-left hover:bg-[#11161C]"
        >
          <span className="n w-4 text-[9.5px] text-ink-3">{a.rotationRank}</span>
          <span className="n w-[62px] text-[11.5px] font-medium text-ink-hi">{a.symbol}</span>
          <span
            className="n w-[52px] text-right text-[11px]"
            style={{ color: a.relative.deleveragingAlphaPct > 0 ? INK.up : INK.down }}
          >
            {signedPct(a.relative.deleveragingAlphaPct)}
          </span>
          <span className="n w-[46px] text-right text-[11px] text-ink-2">
            {pct(a.recovery.recoveryPct)}
          </span>
          <span className="ml-auto">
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
  const { t } = useI18n()
  const { data: event, snapshot: eventSnap } = useActiveEvent()
  const { data, snapshot, loading, error } = useOverview(event?.id)
  const { symbols: watchlist } = useWatchlist()
  const clock = useClock(eventSnap?.computedAt ?? null)
  const now = clock ?? eventSnap?.computedAt ?? 0

  const openSymbol = (symbol: string) => navigate(`/symbol/${symbol}`)

  return (
    <AppShell
      module={t('shell.overview')}
      watchCount={watchlist.length}
      status={[
        { key: t('shell.event'), value: app.state === 'NO_ACTIVE_EVENT' ? t('shell.none') : event?.id ?? DASH },
        { key: t('common.interval'), value: event?.interval ?? '15m' },
        { key: t('common.universe'), value: `${event?.universeSize ?? app.health?.universe.discovered ?? 0} USDT-M perp` },
        { key: app.state === 'ACTIVE_EVENT' ? t('common.lastCalc') : t('common.lastPoll'), value: snapshot ? `${utcTime(snapshot.computedAt)}:00 UTC` : app.lastPolledAt ? `${utcTime(app.lastPolledAt)} UTC` : DASH },
      ]}
      keys={[
        { key: 'R', action: t('shell.rotation') },
        { key: 'M', action: t('shell.marketMap') },
        { key: '/', action: t('common.search') },
        { key: 'W', action: t('shell.watchlist') },
      ]}
    >
      {app.state === 'ERROR' ? (
        <div className="flex flex-1 flex-col bg-panel">
          <ErrorBanner title={t('overview.errorTitle')} detail={app.error?.message} action={<button type="button" className="btn" onClick={app.reload}>{t('common.retry')}</button>} />
          <div className="flex flex-1 flex-col items-center justify-center gap-3"><Badge variant="b-err">ERROR</Badge><div className="text-[19px] font-semibold tracking-[.03em] text-ink-hi">{t('overview.errorTitle')}</div><div className="inact max-w-[520px] text-center">{t('overview.errorBody')}</div></div>
        </div>
      ) : error && !data ? (
        <ErrorBanner title="Overview could not be computed" detail={error.message} />
      ) : null}
      {snapshot?.stale ? <StaleRibbon since={`${utcTime(snapshot.computedAt)} UTC`} /> : null}

      {app.state === 'ERROR' ? null : app.state === 'INITIALIZING' ? (
        <OverviewSkeleton />
      ) : app.state === 'NO_ACTIVE_EVENT' ? (
        <NoActiveOverview />
      ) : loading || !event || !data ? (
        <OverviewSkeleton />
      ) : (
        <NoActiveOverview
          header={<EventHeader event={event} now={now} />}
          monitor={<RegimeTrack event={event} now={now} />}
          eventContent={<>
          <SectionBand title={t('overview.eventRecovery')} rail="#C99A3A" note={`${event.id} · event-relative`} />
          <SectionRegion rail="#C99A3A">
          <div className="flex h-[300px] shrink-0 border-b border-rule-2">
            <BreadthPanel metrics={data.breadth.metrics} />
            <Panel
              title={t('overview.recoveryDistribution')}
              note={`median ${pct(data.recoveryDistribution.median, 1)}`}
              className="min-w-0 flex-1 border-r border-rule-2"
            >
              <div className="flex-1 px-[14px] pt-[6px]">
                <DistributionHistogram
                  distribution={data.recoveryDistribution}
                  kind="recovery"
                  medianLabel={`MEDIAN ${pct(data.recoveryDistribution.median, 1)}`}
                />
              </div>
              <div className="flex gap-[14px] px-[14px] pb-[10px]">
                <span className="n text-[9.5px] text-ink-3">
                  P25 {pct(data.recoveryDistribution.p25, 1)}
                </span>
                <span className="n text-[9.5px] text-ink-3">
                  P75 {pct(data.recoveryDistribution.p75, 1)}
                </span>
                <span className="n text-[9.5px]" style={{ color: INK.amber }}>
                  IQR {(data.recoveryDistribution.p75 - data.recoveryDistribution.p25).toFixed(1)}pp
                  — wide
                </span>
              </div>
            </Panel>
            <Panel
              title={t('overview.crashDistribution')}
              note={`median ${signedPct(data.crashDistribution.median)}`}
              className="min-w-0 flex-1"
            >
              <div className="flex-1 px-[14px] pt-[6px]">
                <DistributionHistogram
                  distribution={data.crashDistribution}
                  kind="crash"
                  medianLabel={`MEDIAN ${signedPct(data.crashDistribution.median)}`}
                />
              </div>
              <div className="flex gap-[14px] px-[14px] pb-[10px]">
                <span className="n text-[9.5px] text-ink-3">
                  Severe+ {event.severeCrashCount} sym (
                  {((event.severeCrashCount / event.universeSize) * 100).toFixed(1)}%)
                </span>
                <span className="n text-[9.5px] text-ink-3">
                  Worst {signedPct(Math.min(...data.bottomAlpha.map((a) => a.crash.drawdownPct)))}
                </span>
              </div>
            </Panel>
          </div>

          <div className="flex h-[300px] shrink-0 border-b border-rule-2">
            <Panel
              className="w-[754px] shrink-0 border-r border-rule-2 max-[1280px]:w-[604px]"
              title={t('overview.breadthTimeline')}
              right={
                <div className="flex gap-[14px]">
                  {[
                    { k: '> EMA20', c: INK.ema20 },
                    { k: '> EMA200', c: INK.ema200 },
                    { k: 'Recovery > 50%', c: INK.up },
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
              <div className="flex min-h-0 flex-1">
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

          <div className="flex min-h-0 flex-1">
            <SectorMatrix sectors={data.sectors} />
            <Panel
              title={t('overview.phaseLog')}
              note={`${event.phases.length} transitions`}
              className="min-w-0 flex-1"
            >
              <div className="min-h-0 flex-1 overflow-auto">
                {[...event.phases].reverse().map((p) => {
                  const [, ink] = regimeInk(p.regime, true)
                  return (
                    <div
                      key={p.regime + p.startedAt}
                      className="flex gap-[10px] border-b border-[#10141A] px-[14px] py-[7px]"
                    >
                      <span className="n w-[84px] shrink-0 text-[9.5px] text-ink-3">
                        {utcStamp(p.startedAt)}
                      </span>
                      <span className="block w-[3px] shrink-0" style={{ background: ink }} />
                      <div className="min-w-0">
                        <div
                          className="n text-[10.5px] leading-[1.2] font-medium tracking-[0.06em]"
                          style={{ color: ink }}
                        >
                          {p.headline}
                        </div>
                        <div className="mt-[3px] font-sans text-[10.5px] leading-[1.45] text-ink-2">
                          {p.detail}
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
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex h-[108px] shrink-0 items-center gap-6 border-b border-rule-2 bg-panel px-[18px]">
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
      <div className="h-[62px] shrink-0 border-b border-rule-2 bg-panel-2" />
      <div className="flex h-[300px] shrink-0 border-b border-rule-2">
        <div className="w-[604px] border-r border-rule-2 bg-panel">
          <PanelHeader title={t('overview.marketBreadth')} />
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
      <div className="flex flex-1 flex-col items-center justify-center gap-3">
        <Badge variant="b-load">{t('shell.initializing')}</Badge>
        <span className="font-sans text-[13px] font-medium text-ink-hi">{t('overview.initializingTitle')}</span>
        <span className="inact">{t('overview.initializingBody')}</span>
        <div className="h-1.5 w-[360px] bg-[#101419]"><div className="h-full bg-blue" style={{ width: `${progress}%` }} /></div>
        <span className="n text-[10px] text-ink-3">{loaded} / {discovered || DASH}</span>
      </div>
    </div>
  )
}
