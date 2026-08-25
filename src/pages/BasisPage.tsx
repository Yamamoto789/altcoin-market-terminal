import { useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, ErrorBanner, Label, Panel, StaleRibbon } from '@/components/primitives'
import { presentationState, usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, pct, price, utcTime } from '@/design/format'
import type { RelativeComparison } from '@/data/terminal-types'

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
  const { symbols: watchlist } = useWatchlist()
  const requested = params.get('pair')
  const pair: PairType = requested === 'spot-perp' || requested === 'future-perp' ? requested : 'perp-perp'
  const result = usePollingSnapshot(repo.getRelativeValue ? () => repo.getRelativeValue!() : undefined, 'relative-value', 30_000)
  const rows = pair === 'perp-perp' ? result.data?.comparisons ?? [] : []
  const viewState = pair === 'perp-perp' ? presentationState(result, !result.loading && rows.length === 0) : 'UNSUPPORTED'
  const coverage = result.data?.coverage
  const zh = locale === 'zh-TW'
  const tabs: { key: PairType; en: string; zh: string }[] = [
    { key: 'perp-perp', en: 'Perp ↔ Perp', zh: '永續 ↔ 永續' },
    { key: 'spot-perp', en: 'Spot ↔ Perp', zh: '現貨 ↔ 永續' },
    { key: 'future-perp', en: 'Dated Future ↔ Perp', zh: '到期合約 ↔ 永續' },
  ]

  return <AppShell module={zh ? '基差' : 'Basis'} watchCount={watchlist.length} keys={[]} status={[
    { key: zh ? '配對類型' : 'Pair type', value: tabs.find((tab) => tab.key === pair)?.[zh ? 'zh' : 'en'] ?? pair },
    { key: zh ? '已計算配對' : 'Computed pairs', value: String(rows.length) },
    { key: zh ? '可執行輸入' : 'Executable inputs', value: String(coverage?.executablePairs ?? 0) },
    { key: zh ? '最近計算' : 'Last calc', value: result.snapshot ? `${utcTime(result.snapshot.computedAt)} UTC` : DASH },
  ]}>
    {result.snapshot?.stale ? <StaleRibbon since={`${utcTime(result.snapshot.computedAt)} UTC`} /> : null}
    {result.error ? <ErrorBanner title={zh ? '相對價值資料無法使用' : 'Relative-value data unavailable'} detail={result.error.message} /> : null}
    <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{zh ? '配對類型' : 'Pair type'}</Label>{tabs.map((tab) => <Chip key={tab.key} active={pair === tab.key} onClick={() => setParams((prev) => { const next = new URLSearchParams(prev); if (tab.key === 'perp-perp') next.delete('pair'); else next.set('pair', tab.key); return next }, { replace: true })}>{zh ? tab.zh : tab.en}</Chip>)}</div>
    <div className="grid h-[92px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">
      {[
        [zh ? '永續資料流' : 'Perpetual feeds', coverage?.perpetualFeeds],
        [zh ? '資產' : 'Assets', coverage?.assets],
        [zh ? '可能配對' : 'Possible pairs', coverage?.possiblePairs],
        [zh ? '已計算' : 'Computed', coverage?.computedPairs],
        [zh ? '可執行輸入' : 'Executable inputs', coverage?.executablePairs],
        [zh ? '資料狀態' : 'Data state', viewState],
      ].map(([label, value]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={String(label)}><Label>{label}</Label><div className="n mt-2 text-[17px] text-ink-hi">{value ?? DASH}</div></div>)}
    </div>
    <div className="border-b border-amber-900/50 bg-amber-950/20 px-[14px] py-2 text-[10px] text-amber-300">{zh ? '「可執行輸入」只表示即時 bid/ask 新鮮、時間對齊、未交叉且單位一致；不代表可操作套利。' : 'Executable inputs only means fresh, aligned, non-crossed bid/ask inputs with common units. It is not an actionable opportunity.'}</div>
    {pair !== 'perp-perp' ? <Panel title={zh ? '不支援能力清冊' : 'Unsupported Capability Ledger'} note={zh ? '後端目前僅回傳同資產永續合約配對' : 'The completed backend currently returns same-asset perpetual pairs only'}><div className="p-4"><div className="grid grid-cols-[150px_180px_1fr_80px] border border-rule-2 bg-[#0D1015] px-3 py-2 text-[10px] text-ink-3"><span>{zh ? '交易所' : 'Venue'}</span><span>{zh ? '能力' : 'Capability'}</span><span>{zh ? '原因' : 'Reason'}</span><span>{zh ? '筆數' : 'Count'}</span></div><div className="grid grid-cols-[150px_180px_1fr_80px] border-x border-b border-rule px-3 py-3 text-[10.5px]"><span>ALL</span><Badge variant="q-unsup">UNSUPPORTED</Badge><span className="text-ink-3">{zh ? '完成的 /api/relative-value 合約沒有回傳此配對類型；沒有以假資料補齊。' : 'This pair type is absent from the completed /api/relative-value contract; no placeholder data is fabricated.'}</span><span className="n">0</span></div></div></Panel> : <Panel title={zh ? '永續合約相對價值配對' : 'Perpetual Relative-Value Pairs'} note={`${rows.length} ${zh ? '筆後端比較' : 'backend comparisons'}`}><div className="basis-groups grid h-[26px] shrink-0 grid-cols-[72px_306px_306px_1fr] items-center border-b border-rule-2 bg-[#0D1015]"><span/><Label className="text-center text-blue">{zh ? '交易腿 A' : 'LEG A'}</Label><Label className="border-l border-rule-2 text-center text-blue">{zh ? '交易腿 B' : 'LEG B'}</Label><Label className="border-l border-rule-2 pl-3">{zh ? '比較' : 'COMPARISON'}</Label></div><div className="min-h-0 flex-1 overflow-auto"><table className="rt basis-table w-full"><colgroup>{[72,88,70,74,74,88,70,74,74,72,102,62,112,78,152].map((width, index) => <col key={index} className={[2,6,12].includes(index) ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{(zh ? ['資產','交易所 A','市場','Bid','Ask','交易所 B','市場','Bid','Ask','原始基差','可執行方向','報價年齡','資金時間','品質','風險標記'] : ['Asset','Venue A','Market','Bid','Ask','Venue B','Market','Bid','Ask','Raw Basis','Exec. Directional','Quote Age','Funding Timing','Quality','Risk Flags']).map((label, index) => <th className={`${[2,6,12].includes(index) ? 'drop-1280' : ''} ${[0,1,5,10,14].includes(index) ? 'l' : ''} ${index === 5 || index === 9 ? 'fence' : ''}`} key={`${index}-${label}`}>{label}</th>)}</tr></thead><tbody>{rows.map((row) => { const best = direction(row); const a = legQuotes(row, row.venueA); const b = legQuotes(row, row.venueB); const fundingTiming = row.funding.nextFundingAtA === null && row.funding.nextFundingAtB === null ? DASH : `${row.funding.nextFundingAtA ? utcTime(row.funding.nextFundingAtA) : DASH} / ${row.funding.nextFundingAtB ? utcTime(row.funding.nextFundingAtB) : DASH}`; const quoteAge = row.quoteAgeMs.venueA === null && row.quoteAgeMs.venueB === null ? null : Math.max(row.quoteAgeMs.venueA ?? 0, row.quoteAgeMs.venueB ?? 0); const legA = best.buy === row.venueA ? 'BUY' : best.sell === row.venueA ? 'SELL' : null; const legB = best.buy === row.venueB ? 'BUY' : best.sell === row.venueB ? 'SELL' : null; return <tr key={`${row.asset}-${row.venueA}-${row.venueB}`}><td className="l n text-ink-hi">{row.asset}</td><td className="l n" title={legA ? `${row.venueA} · ${legA}` : row.venueA}>{row.venueA}{legA ? <span className="ml-1 text-[8px] text-ink-3">{legA === 'BUY' ? 'B' : 'S'}</span> : null}</td><td className="drop-1280">PERP</td><td className="n">{price(a.bid)}</td><td className="n">{price(a.ask)}</td><td className="l n fence" title={legB ? `${row.venueB} · ${legB}` : row.venueB}>{row.venueB}{legB ? <span className="ml-1 text-[8px] text-ink-3">{legB === 'BUY' ? 'B' : 'S'}</span> : null}</td><td className="drop-1280">PERP</td><td className="n">{price(b.bid)}</td><td className="n">{price(b.ask)}</td><td className="n fence">{pct(row.rawMidSpreadPct, 3)}</td><td className="n" title={best.buy && best.sell ? `${best.buy} → ${best.sell}` : undefined}>{best.spread}</td><td className="n">{age(quoteAge)}</td><td className="drop-1280 n">{fundingTiming}</td><td><Badge variant={row.quality.status === 'GOOD' ? 'q-fresh' : row.quality.status === 'UNUSABLE' ? 'q-missing' : 'q-partial'}>{row.quality.status}</Badge></td><td className="l n">{row.quality.issues.join(' · ') || DASH}{row.funding.windowMismatch ? ' · FUNDING_WINDOW_MISMATCH' : ''}<Badge variant={row.funding.windowMismatch ? 'b-warn' : 'b-none'} className="only-1280 ml-1" title={fundingTiming}>{row.funding.windowMismatch ? 'FUNDING MISMATCH' : fundingTiming === DASH ? 'FUNDING —' : 'FUNDING TIMED'}</Badge></td></tr> })}{!result.loading && rows.length === 0 ? <tr><td colSpan={15} className="p-8 text-center text-ink-3">{zh ? '目前沒有後端比較資料。' : 'No backend comparisons are currently available.'}</td></tr> : null}</tbody></table></div></Panel>}
  </AppShell>
}
