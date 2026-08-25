import { useCallback, useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, ErrorBanner, Label, MiniBar, Panel, SkeletonRow, StaleRibbon } from '@/components/primitives'
import { usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import type { MarketStructureState, StructureResult } from '@/data/terminal-types'
import { DASH, pct, ratio, signedPct, utcStamp } from '@/design/format'
import { useI18n } from '@/i18n'
import { enumLabel } from '@/i18n/display'

const states: MarketStructureState[] = ['RISK_REBUILD', 'SHORT_COVERING', 'LEVERAGED_CHASE', 'FAILED_RECOVERY', 'NEUTRAL', 'INCOMPLETE']
const badgeClass: Record<MarketStructureState, string> = {
  RISK_REBUILD: 'ms-risk', SHORT_COVERING: 'ms-short', LEVERAGED_CHASE: 'ms-chase',
  FAILED_RECOVERY: 'ms-failed', NEUTRAL: 'ms-neutral', INCOMPLETE: 'ms-incomplete',
}

const DETAIL_COLUMN_WIDTHS = [96, 62, 62, 72, 66, 68, 124, 100, 80] as const
const DETAIL_DROP_1280 = new Set([4, 5])

function Evidence({ row, onClose }: { row: StructureResult; onClose: () => void }) {
  const { locale } = useI18n()
  return <aside className="flex w-[492px] shrink-0 flex-col border-l border-rule-2 bg-panel">
    <div className="flex h-11 items-center gap-3 border-b border-rule-2 px-4">
      <span className="n text-[14px] text-ink-hi">{row.symbol}</span><Badge variant={badgeClass[row.state]}>{enumLabel(row.state, locale)}</Badge>
      <button className="btn ml-auto" onClick={onClose}>ESC · {locale === 'zh-TW' ? '關閉' : 'CLOSE'}</button>
    </div>
    <div className="grid grid-cols-2 gap-px bg-rule p-px">
      {[
        [locale === 'zh-TW' ? '價格 Δ' : 'PRICE Δ', signedPct(row.price.changePct, 2)], ['OI Δ', signedPct(row.openInterest.changePct, 2)],
        [locale === 'zh-TW' ? '資金費率' : 'FUNDING', row.funding.rate === null ? DASH : pct(row.funding.rate * 100, 4)], [locale === 'zh-TW' ? '資金 Δ' : 'FUND Δ', row.funding.change === null ? DASH : pct(row.funding.change * 100, 4)],
        [locale === 'zh-TW' ? '主動成交不平衡' : 'TAKER IMB', ratio(row.takerFlow.imbalance, 3)], [locale === 'zh-TW' ? '清算覆蓋' : 'LIQ COV', row.liquidations.coverage],
        [locale === 'zh-TW' ? '多單清算' : 'LONG LIQ', row.liquidations.longNotional === null ? DASH : `$${(row.liquidations.longNotional / 1e6).toFixed(2)}M`],
        [locale === 'zh-TW' ? '空單清算' : 'SHORT LIQ', row.liquidations.shortNotional === null ? DASH : `$${(row.liquidations.shortNotional / 1e6).toFixed(2)}M`],
      ].map(([key, value]) => <div key={key} className="bg-panel-2 px-3 py-4"><Label>{key}</Label><div className="n mt-2 text-[13px] text-ink-hi">{value}</div></div>)}
    </div>
    <Panel title="WHY THIS STATE" note="backend reason codes" className="border-t border-rule-2">
      <div className="p-3">{row.reasonCodes.map((reason) => <div key={reason} className="flex h-8 items-center border-b border-rule"><span className="mr-2 h-1 w-1 bg-[#A98BE8]" /><span className="n text-[10px] text-ink-2">{reason}</span></div>)}</div>
    </Panel>
    <Panel title="DATA COMPLETENESS" note="DATA_COMPLETENESS_ONLY" className="border-t border-rule-2">
      <div className="p-3"><div className="flex items-center gap-3"><MiniBar width={260} value={row.dataQuality.completeness * 100} color="#A98BE8" /><span className="n text-ink-hi">{pct(row.dataQuality.completeness * 100, 0)}</span></div>
      <div className="mt-3 text-[10px] leading-relaxed text-ink-3">{locale === 'zh-TW' ? '缺失' : 'Missing'}: {row.dataQuality.missingFields.join(', ') || '—'}<br/>{locale === 'zh-TW' ? '過時' : 'Stale'}: {row.dataQuality.staleFields.join(', ') || '—'}</div></div>
    </Panel>
  </aside>
}

export default function MarketStructurePage() {
  const { t, tr, locale } = useI18n()
  const repository = useRepository()
  const { symbols: watchlist } = useWatchlist()
  const [params, setParams] = useSearchParams()
  const run = useCallback(() => repository.getMarketStructure!(), [repository])
  const result = usePollingSnapshot(run, 'market-structure', 30_000, Boolean(repository.getMarketStructure))
  const selectedState = params.get('state') as MarketStructureState | null
  const query = params.get('q')?.toUpperCase() ?? ''
  const selectedSymbol = params.get('symbol')
  const rows = useMemo(() => (result.data?.rows ?? []).filter((row) =>
    (!selectedState || row.state === selectedState) && (!query || row.symbol.includes(query))), [result.data, selectedState, query])
  const selected = rows.find((row) => row.symbol === selectedSymbol) ?? result.data?.rows.find((row) => row.symbol === selectedSymbol)
  const headers = locale === 'zh-TW'
    ? ['標的','價格 Δ','OI Δ','資金費率','資金 Δ','主動成交不平衡','多單清算','空單清算','清算不平衡','清算覆蓋','狀態','資料完整度','新鮮度']
    : ['SYMBOL','PRICE Δ','OI Δ','FUNDING','FUND Δ','TAKER IMB','LONG LIQ','SHORT LIQ','LIQ IMB','LIQ COV','STATE','COMPLETENESS','FRESHNESS']
  const detailHeaders = [headers[0], headers[1], headers[2], headers[3], headers[4], locale === 'zh-TW' ? '主動失衡' : headers[5], headers[10], headers[11], headers[12]]
  const update = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next)
  }

  return <AppShell module={t('shell.marketStructure')} watchCount={watchlist.length}
    status={[{ key: locale === 'zh-TW' ? '時間窗' : 'WINDOW', value: '4h' }, { key: locale === 'zh-TW' ? '已追蹤' : 'TRACKED', value: result.data?.coverage.requested ?? DASH }, { key: locale === 'zh-TW' ? '已分類' : 'CLASSIFIED', value: result.data?.coverage.computed ?? DASH }, { key: locale === 'zh-TW' ? '列數' : 'ROWS', value: rows.length }]}
    keys={[{ key: '/', action: locale === 'zh-TW' ? '搜尋' : 'search' }, { key: '↵', action: locale === 'zh-TW' ? '依據' : 'evidence' }, { key: 'Esc', action: locale === 'zh-TW' ? '關閉' : 'close' }]}>
    {result.snapshot?.stale ? <StaleRibbon since={utcStamp(result.snapshot.computedAt)} /> : null}
    {result.error ? <ErrorBanner title={locale === 'zh-TW' ? '市場結構無法使用' : 'MARKET STRUCTURE UNAVAILABLE'} detail={result.error.message} action={<button className="btn" onClick={result.reload}>{t('common.retry')}</button>} /> : null}
    <div className="flex h-[118px] shrink-0 border-b border-rule-2 bg-panel">
      <div className="w-[250px] border-r border-rule-2 p-4"><Label>STATE DISTRIBUTION</Label><div className="mt-3 n text-[24px] text-ink-hi">{result.data?.coverage.computed ?? DASH}</div><div className="mt-2 text-[10px] text-ink-3">{tr('descriptive positioning states · no score')}</div></div>
      {states.map((state) => { const count = result.data?.stateCounts[state] ?? 0; const total = result.data?.coverage.computed ?? 0; return <button key={state} onClick={() => update('state', selectedState === state ? null : state)} className="flex flex-1 flex-col justify-center gap-2 border-r border-rule px-3 text-left"><Badge variant={badgeClass[state]}>{enumLabel(state, locale)}</Badge><div className="n text-[18px] text-ink-hi">{count}</div><MiniBar width={100} value={total ? count / total * 100 : 0} color="#A98BE8" /></button> })}
    </div>
    <div className="flex h-[70px] shrink-0 flex-wrap items-center gap-2 border-b border-rule-2 bg-panel-2 px-3">
      <input className="q" placeholder={locale === 'zh-TW' ? '標的…' : 'Symbol…'} value={params.get('q') ?? ''} onChange={(event) => update('q', event.target.value || null)} />
      {states.map((state) => <button key={state} className={`chip ${selectedState === state ? 'on' : ''}`} onClick={() => update('state', selectedState === state ? null : state)}>{enumLabel(state, locale)} {result.data?.stateCounts[state] ?? 0}</button>)}
      <span className="ml-auto n text-[9px] text-ink-3">{locale === 'zh-TW' ? '資料完整度' : 'Data Completeness'} · DATA_COMPLETENESS_ONLY</span>
    </div>
    <div className="flex min-h-0 flex-1">
      <div className="min-w-0 flex-1 overflow-auto">
        {result.loading ? <div className="p-3">{Array.from({ length: 12 }, (_, index) => <SkeletonRow key={index} widths={[92, 58, 58, 70, 70, 74, 90, 90, 70, 74, 120]} />)}</div> :
        selected ? <table className="rt ms-table ms-detail-table w-full"><colgroup>{DETAIL_COLUMN_WIDTHS.map((width, index) => <col key={`${width}-${index}`} className={DETAIL_DROP_1280.has(index) ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{detailHeaders.map((head, index) => <th key={head} title={index === 5 && locale === 'zh-TW' ? headers[5] : undefined} className={`${index === 0 || index === 6 ? 'l' : ''} ${index === 6 ? 'fence' : ''} ${DETAIL_DROP_1280.has(index) ? 'drop-1280' : ''}`}>{head}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.symbol} className={selectedSymbol === row.symbol ? 'sel' : ''} onClick={() => update('symbol', row.symbol)}>
          <td className="l text-ink-hi">{row.symbol}</td><td>{signedPct(row.price.changePct,2)}</td><td>{signedPct(row.openInterest.changePct,2)}</td>
          <td>{row.funding.rate === null ? <span className="dash">—</span> : pct(row.funding.rate * 100,4)}</td><td className="drop-1280">{row.funding.change === null ? <span className="dash">—</span> : pct(row.funding.change * 100,4)}</td><td className="drop-1280">{ratio(row.takerFlow.imbalance, 3)}</td>
          <td className="l fence"><Badge variant={badgeClass[row.state]}>{enumLabel(row.state, locale)}</Badge></td><td>{pct(row.dataQuality.completeness*100,0)}</td><td><Badge variant={row.dataQuality.stale ? 'q-stale' : row.dataQuality.criticalInputsComplete ? 'q-fresh' : 'q-partial'}>{enumLabel(row.dataQuality.stale ? 'STALE' : row.dataQuality.criticalInputsComplete ? 'FRESH' : 'PARTIAL', locale)}</Badge></td>
        </tr>)}</tbody></table> :
        <table className="rt ms-table w-full"><colgroup>{[112,74,74,84,76,80].map((width, index) => <col key={`base-${index}`} style={{ width }} />)}<col className="only-1280" style={{ width: 132 }} />{[92,92,74,82].map((width, index) => <col key={`liq-${index}`} className="drop-1280" style={{ width }} />)}{[130,118,96].map((width, index) => <col key={`tail-${index}`} style={{ width }} />)}</colgroup><thead><tr>{headers.slice(0, 6).map((head, index) => <th key={head} className={index === 0 ? 'l' : ''}>{head}</th>)}<th className="only-1280">{locale === 'zh-TW' ? '清算' : 'LIQUIDATIONS'}</th>{headers.slice(6, 10).map((head) => <th key={head} className="drop-1280">{head}</th>)}{headers.slice(10).map((head, index) => <th key={head} className={`${index === 0 ? 'l fence' : ''}`}>{head}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.symbol} className={selectedSymbol === row.symbol ? 'sel' : ''} onClick={() => update('symbol', row.symbol)}>
          <td className="l text-ink-hi">{row.symbol}</td><td>{signedPct(row.price.changePct,2)}</td><td>{signedPct(row.openInterest.changePct,2)}</td>
          <td>{row.funding.rate === null ? <span className="dash">—</span> : pct(row.funding.rate * 100,4)}</td><td>{row.funding.change === null ? <span className="dash">—</span> : pct(row.funding.change * 100,4)}</td><td>{ratio(row.takerFlow.imbalance, 3)}</td>
          <td className="only-1280"><span className="n text-[9px]">{row.liquidations.imbalance?.toFixed(2) ?? DASH} · {row.liquidations.shortNotional === null ? DASH : `$${(row.liquidations.shortNotional/1e6).toFixed(1)}M`}</span></td><td className="drop-1280">{row.liquidations.longNotional === null ? DASH : `$${(row.liquidations.longNotional/1e6).toFixed(2)}M`}</td><td className="drop-1280">{row.liquidations.shortNotional === null ? DASH : `$${(row.liquidations.shortNotional/1e6).toFixed(2)}M`}</td><td className="drop-1280">{row.liquidations.imbalance?.toFixed(2) ?? DASH}</td><td className="drop-1280">{row.liquidations.coverage}</td>
          <td className="l fence"><Badge variant={badgeClass[row.state]}>{enumLabel(row.state, locale)}</Badge></td><td>{pct(row.dataQuality.completeness*100,0)}</td><td><Badge variant={row.dataQuality.stale ? 'q-stale' : row.dataQuality.criticalInputsComplete ? 'q-fresh' : 'q-partial'}>{enumLabel(row.dataQuality.stale ? 'STALE' : row.dataQuality.criticalInputsComplete ? 'FRESH' : 'PARTIAL', locale)}</Badge><span className="only-1280 ml-1 n text-[8px] text-ink-3">{row.liquidations.coverage}</span></td>
        </tr>)}</tbody></table>}
      </div>
      {selected ? <Evidence row={selected} onClose={() => update('symbol', null)} /> : null}
    </div>
  </AppShell>
}
