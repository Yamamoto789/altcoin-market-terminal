import { zhText } from '@/i18n/labels'
import { useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, Label, Panel } from '@/components/primitives'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { presentationState, usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { scrollRegion } from '@/lib/focus'
import { DASH, pct, price, snapshotStamp, utcTime } from '@/design/format'
import type { RelativeComparison } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

type PairType = 'perp-perp' | 'spot-perp' | 'future-perp'

function age(ms: number | null) { return ms === null ? DASH : ms < 1_000 ? `${Math.round(ms)}ms` : `${(ms / 1_000).toFixed(1)}s` }
function direction(row: RelativeComparison) {
  if (!row.bestDirection) return { buy: null, sell: null, spread: DASH }
  return { buy: row.bestDirection.buyVenue, sell: row.bestDirection.sellVenue, spread: pct(row.bestDirection.executableSpreadPct, 3) }
}
function legQuotes(row: RelativeComparison, venue: RelativeComparison['venueA']) {
  return {
    bid: row.directions.find((item) => item.sellVenue === venue)?.sellBid ?? null,
    ask: row.directions.find((item) => item.buyVenue === venue)?.buyAsk ?? null,
  }
}

export default function BasisPage() {
  const repo = useRepository()
  const { locale } = useI18n()
  const [params, setParams] = useSearchParams()
  const requested = params.get('pair')
  const pair: PairType = requested === 'spot-perp' || requested === 'future-perp' ? requested : 'perp-perp'
  const result = usePollingSnapshot(repo.getRelativeValue ? () => repo.getRelativeValue!() : undefined, 'relative-value', 30_000)
  const rows = pair === 'perp-perp' ? result.data?.comparisons ?? [] : []
  const viewState = pair === 'perp-perp' ? presentationState(result, rows.length === 0) : 'UNSUPPORTED'
  const coverage = result.data?.coverage
  const zh = locale !== 'en'
  const tabs: { key: PairType; en: string; zh: string }[] = [
    { key: 'perp-perp', en: 'Perp ↔ Perp', zh: zhText(locale, '永續 ↔ 永續') },
    { key: 'spot-perp', en: 'Spot ↔ Perp', zh: zhText(locale, '現貨 ↔ 永續') },
    { key: 'future-perp', en: 'Dated Future ↔ Perp', zh: zhText(locale, '交割合約 ↔ 永續') },
  ]

  return <AppShell module={zh ? '基差' : 'Basis'} keys={[]} status={[
    { key: zh ? zhText(locale, '配對類型') : 'Pair type', value: tabs.find((tab) => tab.key === pair)?.[zh ? 'zh' : 'en'] ?? pair },
    { key: zh ? zhText(locale, '已計算配對') : 'Computed pairs', value: pair === 'perp-perp' && result.data ? String(rows.length) : DASH },
    { key: zh ? zhText(locale, '有效報價') : 'Executable inputs', value: String(coverage?.executablePairs ?? DASH) },
    { key: zh ? zhText(locale, '上次計算') : 'Last calc', value: snapshotStamp(result.snapshot?.computedAt) },
  ]}>
    <SnapshotNotice title={zh ? zhText(locale, '相對價值資料無法更新') : 'Relative-value data could not be refreshed'} results={[result]} />
    <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{zh ? zhText(locale, '配對類型') : 'Pair type'}</Label>{tabs.map((tab) => <Chip key={tab.key} active={pair === tab.key} onClick={() => setParams((prev) => { const next = new URLSearchParams(prev); if (tab.key === 'perp-perp') next.delete('pair'); else next.set('pair', tab.key); return next }, { replace: true })}>{zh ? tab.zh : tab.en}</Chip>)}</div>
    <div className="grid h-[92px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">
      {[
        [zh ? zhText(locale, '永續資料流') : 'Perpetual feeds', coverage?.perpetualFeeds],
        [zh ? zhText(locale, '資產') : 'Assets', coverage?.assets],
        [zh ? zhText(locale, '可能配對') : 'Possible pairs', coverage?.possiblePairs],
        [zh ? zhText(locale, '已計算') : 'Computed', coverage?.computedPairs],
        [zh ? zhText(locale, '有效報價') : 'Executable inputs', coverage?.executablePairs],
        [zh ? zhText(locale, '資料狀態') : 'Data state', enumLabel(viewState, locale)],
      ].map(([label, value]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={String(label)}><Label>{label}</Label><div className="n mt-2 text-[17px] text-ink-hi">{value ?? DASH}</div></div>)}
    </div>
    <div className="border-b border-amber-900/50 bg-amber-950/20 px-[14px] py-2 text-[10px] text-amber-300">{zh ? zhText(locale, '有效報價須在時限內、時間對齊、買賣價未交叉且單位一致。符合這些條件仍可能無法套利。') : 'Executable inputs only means fresh, aligned, non-crossed bid/ask inputs with common units. It is not an actionable opportunity.'}</div>
    {pair !== 'perp-perp' ? <Panel title={zh ? zhText(locale, '尚未支援的功能') : 'Unsupported Capability Ledger'} note={zh ? zhText(locale, '目前僅支援同一資產的永續合約配對') : 'The completed backend currently returns same-asset perpetual pairs only'}><div className="p-4"><div className="grid grid-cols-[150px_180px_1fr_80px] border border-rule-2 bg-[#0D1015] px-3 py-2 text-[10px] text-ink-3"><span>{zh ? '交易所' : 'Venue'}</span><span>{zh ? '功能' : 'Capability'}</span><span>{zh ? '原因' : 'Reason'}</span><span>{zh ? zhText(locale, '筆數') : 'Count'}</span></div><div className="grid grid-cols-[150px_180px_1fr_80px] border-x border-b border-rule px-3 py-3 text-[10.5px]"><span>ALL</span><Badge variant="q-unsup">UNSUPPORTED</Badge><span className="text-ink-3">{zh ? zhText(locale, '目前無此類配對資料。') : 'This pair type is absent from the completed /api/relative-value contract; no placeholder data is fabricated.'}</span><span className="n">0</span></div></div></Panel> : <Panel title={zh ? zhText(locale, '永續合約相對價值配對') : 'Perpetual Relative-Value Pairs'} note={`${rows.length} ${zh ? zhText(locale, '筆比較') : 'backend comparisons'}`}><div className="basis-groups grid h-[26px] shrink-0 grid-cols-[72px_306px_306px_1fr] items-center border-b border-rule-2 bg-[#0D1015]"><span/><Label className="text-center text-blue">{zh ? zhText(locale, '合約 A') : 'LEG A'}</Label><Label className="border-l border-rule-2 text-center text-blue">{zh ? zhText(locale, '合約 B') : 'LEG B'}</Label><Label className="border-l border-rule-2 pl-3">{zh ? zhText(locale, '比較') : 'COMPARISON'}</Label></div><div className="min-h-0 flex-1 overflow-auto" {...scrollRegion(zh ? zhText(locale, '永續合約相對價值配對') : 'Perpetual Relative-Value Pairs')}><table className="rt basis-table w-full"><colgroup>{[72,88,70,74,74,88,70,74,74,72,102,62,112,78,152].map((width, index) => <col key={index} className={[2,6,12].includes(index) ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{(zh ? [zhText(locale, '資產'),'交易所 A',zhText(locale, '市場'),'Bid','Ask','交易所 B',zhText(locale, '市場'),'Bid','Ask','原始基差',zhText(locale, '可執行方向'),zhText(locale, '距上次報價'),zhText(locale, '費率時間'),zhText(locale, '品質'),zhText(locale, '風險標記')] : ['Asset','Venue A','Market','Bid','Ask','Venue B','Market','Bid','Ask','Raw Basis','Exec. Directional','Quote Age','Funding Timing','Quality','Risk Flags']).map((label, index) => <th className={`${[2,6,12].includes(index) ? 'drop-1280' : ''} ${[0,1,5,10,14].includes(index) ? 'l' : ''} ${index === 5 || index === 9 ? 'fence' : ''}`} key={`${index}-${label}`}>{label}</th>)}</tr></thead><tbody>{rows.map((row) => { const best = direction(row); const a = legQuotes(row, row.venueA); const b = legQuotes(row, row.venueB); const fundingTiming = row.funding.nextFundingAtA === null && row.funding.nextFundingAtB === null ? DASH : `${row.funding.nextFundingAtA ? utcTime(row.funding.nextFundingAtA) : DASH} / ${row.funding.nextFundingAtB ? utcTime(row.funding.nextFundingAtB) : DASH}`; const quoteAge = row.quoteAgeMs.venueA === null || row.quoteAgeMs.venueB === null ? null : Math.max(row.quoteAgeMs.venueA, row.quoteAgeMs.venueB); const legA = best.buy === row.venueA ? 'BUY' : best.sell === row.venueA ? 'SELL' : null; const legB = best.buy === row.venueB ? 'BUY' : best.sell === row.venueB ? 'SELL' : null; return <tr key={`${row.asset}-${row.venueA}-${row.venueB}`}><td className="l n text-ink-hi">{row.asset}</td><td className="l n" title={legA ? `${row.venueA} · ${legA}` : row.venueA}>{row.venueA}{legA ? <span className="ml-1 text-[9.5px] text-ink-3">{legA === 'BUY' ? 'B' : 'S'}</span> : null}</td><td className="drop-1280">PERP</td><td className="n">{price(a.bid)}</td><td className="n">{price(a.ask)}</td><td className="l n fence" title={legB ? `${row.venueB} · ${legB}` : row.venueB}>{row.venueB}{legB ? <span className="ml-1 text-[9.5px] text-ink-3">{legB === 'BUY' ? 'B' : 'S'}</span> : null}</td><td className="drop-1280">PERP</td><td className="n">{price(b.bid)}</td><td className="n">{price(b.ask)}</td><td className="n fence">{pct(row.rawMidSpreadPct, 3)}</td><td className="n" title={best.buy && best.sell ? `${best.buy} → ${best.sell}` : undefined}>{best.spread}</td><td className="n">{age(quoteAge)}</td><td className="drop-1280 n">{fundingTiming}</td><td><Badge variant={row.quality.status === 'GOOD' ? 'q-fresh' : row.quality.status === 'UNUSABLE' ? 'q-missing' : 'q-partial'}>{row.quality.status}</Badge></td><td className="l n">{row.quality.issues.join(' · ') || DASH}{row.funding.windowMismatch ? ' · FUNDING_WINDOW_MISMATCH' : ''}<Badge variant={row.funding.windowMismatch ? 'b-warn' : 'b-none'} className="only-1280 ml-1" title={fundingTiming}>{row.funding.windowMismatch ? 'FUNDING MISMATCH' : fundingTiming === DASH ? 'FUNDING —' : 'FUNDING TIMED'}</Badge></td></tr> })}{rows.length === 0 ? <EmptyRow colSpan={15} result={result} empty={zh ? zhText(locale, '目前沒有可比較的報價。') : 'No backend comparisons are currently available.'} /> : null}</tbody></table></div></Panel>}
  </AppShell>
}
