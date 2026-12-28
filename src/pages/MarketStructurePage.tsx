import { zhText } from '@/i18n/labels'
import { useMemo, useRef, type Ref } from 'react'
import { useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, Label, MiniBar, Panel, SkeletonRow } from '@/components/primitives'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import type { MarketStructureState, StructureResult } from '@/data/terminal-types'
import { DASH, imbalance, pct, signedPct, snapshotStamp } from '@/design/format'
import { rowProps, tabStop } from '@/lib/focus'
import { useHotkeys } from '@/lib/hotkeys'
import { useI18n } from '@/i18n'
import { enumLabel } from '@/i18n/display'

const states: MarketStructureState[] = ['RISK_REBUILD', 'SHORT_COVERING', 'LEVERAGED_CHASE', 'FAILED_RECOVERY', 'NEUTRAL', 'INCOMPLETE']
const badgeClass: Record<MarketStructureState, string> = {
  RISK_REBUILD: 'ms-risk', SHORT_COVERING: 'ms-short', LEVERAGED_CHASE: 'ms-chase',
  FAILED_RECOVERY: 'ms-failed', NEUTRAL: 'ms-neutral', INCOMPLETE: 'ms-incomplete',
}

const DETAIL_COLUMN_WIDTHS = [96, 62, 62, 72, 66, 68, 124, 100, 80] as const
const DETAIL_DROP_1280 = new Set([4, 5])

function Evidence({ row, onClose, ref }: { row: StructureResult; onClose: () => void; ref: Ref<HTMLElement> }) {
  const { locale } = useI18n()
  return <aside ref={ref} aria-label={`${row.symbol} ${locale !== 'en' ? zhText(locale, '結構判定依據') : 'structure evidence'}`} className="flex w-[492px] shrink-0 flex-col border-l border-rule-2 bg-panel">
    <div className="flex h-11 items-center gap-3 border-b border-rule-2 px-4">
      <span className="n text-[14px] text-ink-hi">{row.symbol}</span><Badge variant={badgeClass[row.state]}>{enumLabel(row.state, locale)}</Badge>
      <button type="button" className="btn ml-auto" onClick={onClose}>ESC · {locale !== 'en' ? zhText(locale, '關閉') : 'CLOSE'}</button>
    </div>
    <div className="grid grid-cols-2 gap-px bg-rule p-px">
      {[
        [locale !== 'en' ? zhText(locale, '價格 Δ') : 'PRICE Δ', signedPct(row.price.changePct, 2)], ['OI Δ', signedPct(row.openInterest.changePct, 2)],
        [locale !== 'en' ? zhText(locale, '資金費率') : 'FUNDING', row.funding.rate === null ? DASH : pct(row.funding.rate * 100, 4)], [locale !== 'en' ? zhText(locale, '資金 Δ') : 'FUND Δ', row.funding.change === null ? DASH : pct(row.funding.change * 100, 4)],
        [locale !== 'en' ? zhText(locale, '主動買賣差') : 'TAKER IMB', imbalance(row.takerFlow.imbalance)], [locale !== 'en' ? zhText(locale, '清算覆蓋') : 'LIQ COV', row.liquidations.coverage],
        [locale !== 'en' ? zhText(locale, '多單清算') : 'LONG LIQ', row.liquidations.longNotional === null ? DASH : `$${(row.liquidations.longNotional / 1e6).toFixed(2)}M`],
        [locale !== 'en' ? zhText(locale, '空單清算') : 'SHORT LIQ', row.liquidations.shortNotional === null ? DASH : `$${(row.liquidations.shortNotional / 1e6).toFixed(2)}M`],
      ].map(([key, value]) => <div key={key} className="bg-panel-2 px-3 py-4"><Label>{key}</Label><div className="n mt-2 text-[13px] text-ink-hi">{value}</div></div>)}
    </div>
    <Panel title="WHY THIS STATE" note="backend reason codes" className="border-t border-rule-2">
      <div className="p-3">{row.reasonCodes.map((reason) => <div key={reason} className="flex h-8 items-center border-b border-rule"><span className="mr-2 h-1 w-1 bg-[#A98BE8]" /><span className="n text-[10px] text-ink-2">{reason}</span></div>)}</div>
    </Panel>
    <Panel title="DATA COMPLETENESS" note="DATA_COMPLETENESS_ONLY" className="border-t border-rule-2">
      <div className="p-3"><div className="flex items-center gap-3"><MiniBar width={260} value={row.dataQuality.completeness * 100} color="#A98BE8" /><span className="n text-ink-hi">{pct(row.dataQuality.completeness * 100, 0)}</span></div>
      <div className="mt-3 text-[10px] leading-relaxed text-ink-3">{locale !== 'en' ? zhText(locale, '缺少資料') : 'Missing'}: {row.dataQuality.missingFields.join(', ') || '—'}<br/>{locale !== 'en' ? zhText(locale, '過期') : 'Stale'}: {row.dataQuality.staleFields.join(', ') || '—'}</div></div>
    </Panel>
  </aside>
}

export default function MarketStructurePage() {
  const { t, tr, locale } = useI18n()
  const repository = useRepository()
  const [params, setParams] = useSearchParams()
  const result = usePollingSnapshot(repository.getMarketStructure ? () => repository.getMarketStructure!() : undefined, 'market-structure', 30_000)
  const searchRef = useRef<HTMLInputElement>(null)
  const tableRef = useRef<HTMLDivElement>(null)
  const evidenceRef = useRef<HTMLElement>(null)
  const selectedState = states.find((state) => state === params.get('state')) ?? null
  const query = params.get('q')?.toUpperCase() ?? ''
  const selectedSymbol = params.get('symbol')
  const rows = useMemo(() => (result.data?.rows ?? []).filter((row) =>
    (!selectedState || row.state === selectedState) && (!query || row.symbol.includes(query))), [result.data, selectedState, query])
  const selected = rows.find((row) => row.symbol === selectedSymbol) ?? result.data?.rows.find((row) => row.symbol === selectedSymbol)
  const headers = locale !== 'en'
    ? [zhText(locale, '標的'),zhText(locale, '價格 Δ'),'OI Δ',zhText(locale, '資金費率'),zhText(locale, '資金 Δ'),zhText(locale, '主動買賣差'),zhText(locale, '多單清算'),zhText(locale, '空單清算'),zhText(locale, '多空清算差'),zhText(locale, '清算覆蓋'),zhText(locale, '狀態'),zhText(locale, '資料完整度'),zhText(locale, '時效')]
    : ['SYMBOL','PRICE Δ','OI Δ','FUNDING','FUND Δ','TAKER IMB','LONG LIQ','SHORT LIQ','LIQ IMB','LIQ COV','STATE','COMPLETENESS','FRESHNESS']
  const detailHeaders = [headers[0], headers[1], headers[2], headers[3], headers[4], locale !== 'en' ? zhText(locale, '主動買賣差') : headers[5], headers[10], headers[11], headers[12]]
  // Filters refine this page; they are not places to go Back to.
  const update = (key: string, value: string | null) => setParams((prev) => {
    const next = new URLSearchParams(prev)
    if (value) next.set(key, value)
    else next.delete(key)
    return next
  }, { replace: true })
  const closeEvidence = () => {
    // The panel takes its focus with it; hand that back to the row it came from.
    if (evidenceRef.current?.contains(document.activeElement)) {
      tableRef.current?.querySelector<HTMLElement>('tr[tabindex="0"]')?.focus()
    }
    update('symbol', null)
  }
  useHotkeys({
    '/': () => searchRef.current?.focus(),
    Escape: selectedSymbol ? closeEvidence : undefined,
  })
  const tabbable = tabStop(rows.map((row) => row.symbol), selectedSymbol)
  const structureRow = (row: StructureResult) => ({
    className: selectedSymbol === row.symbol ? 'sel' : '',
    ...rowProps({
      tabbable: row.symbol === tabbable,
      selected: selectedSymbol === row.symbol,
      activate: () => update('symbol', row.symbol),
    }),
  })
  const emptyRow = (colSpan: number) => rows.length === 0
    ? <EmptyRow colSpan={colSpan} result={result} empty={locale !== 'en' ? zhText(locale, '沒有標的符合目前的篩選。') : 'No symbols match the current filters.'} />
    : null

  return <AppShell module={t('shell.marketStructure')}
    status={[{ key: locale !== 'en' ? zhText(locale, '統計區間') : 'WINDOW', value: '4h' }, { key: locale !== 'en' ? zhText(locale, '已追蹤') : 'TRACKED', value: result.data?.coverage.requested ?? DASH }, { key: locale !== 'en' ? zhText(locale, '已分類') : 'CLASSIFIED', value: result.data?.coverage.computed ?? DASH }, { key: locale !== 'en' ? zhText(locale, '列數') : 'ROWS', value: result.data ? rows.length : DASH }, { key: t('common.lastCalc'), value: snapshotStamp(result.snapshot?.computedAt) }]}
    keys={[{ key: '/', action: locale !== 'en' ? zhText(locale, '搜尋') : 'search' }, { key: '↑ ↓', action: t('common.move') }, { key: '↵', action: locale !== 'en' ? zhText(locale, '判定依據') : 'evidence' }, { key: 'Esc', action: locale !== 'en' ? zhText(locale, '關閉') : 'close' }]}>
    <SnapshotNotice title={locale !== 'en' ? zhText(locale, '市場結構無法更新') : 'Market structure could not be refreshed'} results={[result]} />
    <div className="flex h-[118px] shrink-0 border-b border-rule-2 bg-panel">
      <div className="w-[250px] border-r border-rule-2 p-4"><Label>STATE DISTRIBUTION</Label><div className="mt-3 n text-[24px] text-ink-hi">{result.data?.coverage.computed ?? DASH}</div><div className="mt-2 text-[10px] text-ink-3">{tr('descriptive positioning states · no score')}</div></div>
      {states.map((state) => { const count = result.data ? result.data.stateCounts[state] ?? 0 : null; const total = result.data?.coverage.computed ?? 0; return <button type="button" key={state} aria-pressed={selectedState === state} onClick={() => update('state', selectedState === state ? null : state)} className="flex flex-1 cursor-pointer flex-col justify-center gap-2 border-r border-rule px-3 text-left"><Badge variant={badgeClass[state]}>{enumLabel(state, locale)}</Badge><div className="n text-[18px] text-ink-hi">{count ?? DASH}</div><MiniBar width={100} value={total && count ? count / total * 100 : 0} color="#A98BE8" /></button> })}
    </div>
    <div className="flex h-[70px] shrink-0 flex-wrap items-center gap-2 border-b border-rule-2 bg-panel-2 px-3">
      <input ref={searchRef} className="q !pl-2" aria-label={locale !== 'en' ? zhText(locale, '搜尋標的') : 'Search symbol'} placeholder={locale !== 'en' ? zhText(locale, '標的…') : 'Symbol…'} value={params.get('q') ?? ''} onChange={(event) => update('q', event.target.value || null)} />
      {states.map((state) => <Chip key={state} quiet active={selectedState === state} count={result.data ? result.data.stateCounts[state] ?? 0 : DASH} onClick={() => update('state', selectedState === state ? null : state)}>{enumLabel(state, locale)}</Chip>)}
      <span className="ml-auto n text-[9.5px] text-ink-3">{locale !== 'en' ? zhText(locale, '資料完整度') : 'Data Completeness'} · DATA_COMPLETENESS_ONLY</span>
    </div>
    <div className="flex min-h-0 flex-1">
      <div ref={tableRef} className="min-w-0 flex-1 overflow-auto">
        {result.loading ? <div className="p-3" role="status" aria-label={t('common.loading')}>{Array.from({ length: 12 }, (_, index) => <SkeletonRow key={index} widths={[92, 58, 58, 70, 70, 74, 90, 90, 70, 74, 120]} />)}</div> :
        selected ? <table className="rt ms-table ms-detail-table w-full"><colgroup>{DETAIL_COLUMN_WIDTHS.map((width, index) => <col key={`${width}-${index}`} className={DETAIL_DROP_1280.has(index) ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{detailHeaders.map((head, index) => <th key={head} title={index === 5 && locale !== 'en' ? headers[5] : undefined} className={`${index === 0 || index === 6 ? 'l' : ''} ${index === 6 ? 'fence' : ''} ${DETAIL_DROP_1280.has(index) ? 'drop-1280' : ''}`}>{head}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.symbol} {...structureRow(row)}>
          <td className="l text-ink-hi">{row.symbol}</td><td>{signedPct(row.price.changePct,2)}</td><td>{signedPct(row.openInterest.changePct,2)}</td>
          <td>{row.funding.rate === null ? <span className="dash">—</span> : pct(row.funding.rate * 100,4)}</td><td className="drop-1280">{row.funding.change === null ? <span className="dash">—</span> : pct(row.funding.change * 100,4)}</td><td className="drop-1280">{imbalance(row.takerFlow.imbalance)}</td>
          <td className="l fence"><Badge variant={badgeClass[row.state]}>{enumLabel(row.state, locale)}</Badge></td><td>{pct(row.dataQuality.completeness*100,0)}</td><td><Badge variant={row.dataQuality.stale ? 'q-stale' : row.dataQuality.criticalInputsComplete ? 'q-fresh' : 'q-partial'}>{enumLabel(row.dataQuality.stale ? 'STALE' : row.dataQuality.criticalInputsComplete ? 'FRESH' : 'PARTIAL', locale)}</Badge></td>
        </tr>)}{emptyRow(9)}</tbody></table> :
        <table className="rt ms-table w-full"><colgroup>{[112,74,74,84,76,80].map((width, index) => <col key={`base-${index}`} style={{ width }} />)}<col className="only-1280" style={{ width: 132 }} />{[92,92,74,82].map((width, index) => <col key={`liq-${index}`} className="drop-1280" style={{ width }} />)}{[130,118,96].map((width, index) => <col key={`tail-${index}`} style={{ width }} />)}</colgroup><thead><tr>{headers.slice(0, 6).map((head, index) => <th key={head} className={index === 0 ? 'l' : ''}>{head}</th>)}<th className="only-1280">{locale !== 'en' ? '清算' : 'LIQUIDATIONS'}</th>{headers.slice(6, 10).map((head) => <th key={head} className="drop-1280">{head}</th>)}{headers.slice(10).map((head, index) => <th key={head} className={`${index === 0 ? 'l fence' : ''}`}>{head}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.symbol} {...structureRow(row)}>
          <td className="l text-ink-hi">{row.symbol}</td><td>{signedPct(row.price.changePct,2)}</td><td>{signedPct(row.openInterest.changePct,2)}</td>
          <td>{row.funding.rate === null ? <span className="dash">—</span> : pct(row.funding.rate * 100,4)}</td><td>{row.funding.change === null ? <span className="dash">—</span> : pct(row.funding.change * 100,4)}</td><td>{imbalance(row.takerFlow.imbalance)}</td>
          <td className="only-1280"><span className="n text-[9.5px]">{row.liquidations.imbalance?.toFixed(2) ?? DASH} · {row.liquidations.shortNotional === null ? DASH : `$${(row.liquidations.shortNotional/1e6).toFixed(1)}M`}</span></td><td className="drop-1280">{row.liquidations.longNotional === null ? DASH : `$${(row.liquidations.longNotional/1e6).toFixed(2)}M`}</td><td className="drop-1280">{row.liquidations.shortNotional === null ? DASH : `$${(row.liquidations.shortNotional/1e6).toFixed(2)}M`}</td><td className="drop-1280">{row.liquidations.imbalance?.toFixed(2) ?? DASH}</td><td className="drop-1280">{row.liquidations.coverage}</td>
          <td className="l fence"><Badge variant={badgeClass[row.state]}>{enumLabel(row.state, locale)}</Badge></td><td>{pct(row.dataQuality.completeness*100,0)}</td><td><Badge variant={row.dataQuality.stale ? 'q-stale' : row.dataQuality.criticalInputsComplete ? 'q-fresh' : 'q-partial'}>{enumLabel(row.dataQuality.stale ? 'STALE' : row.dataQuality.criticalInputsComplete ? 'FRESH' : 'PARTIAL', locale)}</Badge><span className="only-1280 ml-px n text-[9.5px] text-ink-3">{row.liquidations.coverage}</span></td>
        </tr>)}{emptyRow(14)}</tbody></table>}
      </div>
      {selected ? <Evidence ref={evidenceRef} row={selected} onClose={closeEvidence} /> : null}
    </div>
  </AppShell>
}
