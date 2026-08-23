import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, ErrorBanner, Label, Panel } from '@/components/primitives'
import { usePollingSnapshot, useWatchlist } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, notional, pct, price, utcTime } from '@/design/format'
import type { OpportunityKind } from '@/data/terminal-types'

const kindOf = (slug?: string): OpportunityKind => slug === 'funding' ? 'FUNDING' : slug === 'basis' ? 'BASIS' : 'CROSS_EXCHANGE'

export default function OpportunityDetailPage() {
  const { kind: slug, id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const repo = useRepository()
  const { locale } = useI18n()
  const { symbols } = useWatchlist()
  const kind = kindOf(slug)
  const result = usePollingSnapshot(repo.getOpportunities ? () => repo.getOpportunities!(kind) : undefined, `opportunity-detail:${kind}`, 1_000)
  const row = result.data?.find((item) => item.id === id) ?? null
  const decisionNotional = Number(params.get('notional') ?? (row?.kind === 'CROSS_EXCHANGE' ? row.targetNotional : 10_000))
  const zh = locale === 'zh-TW'

  return <AppShell module={zh ? '機會詳情' : 'Opportunity Detail'} watchCount={symbols.length} keys={[{ key: 'Esc', action: zh ? '返回' : 'Back' }]} status={[
    { key: zh ? '類型' : 'Kind', value: kind }, { key: zh ? '機會' : 'Opportunity', value: row?.id ?? id ?? DASH },
    { key: zh ? '決策名義金額' : 'Decision notional', value: notional(decisionNotional) }, { key: zh ? '更新' : 'Updated', value: row ? `${utcTime(row.updatedAt)} UTC` : DASH },
  ]}>
    {result.error ? <ErrorBanner title={zh ? '機會詳情無法使用' : 'Opportunity detail unavailable'} detail={result.error.message} /> : null}
    <div className="flex h-[46px] shrink-0 items-center border-b border-rule-2 bg-panel-2 px-[14px]"><button type="button" className="btn" onClick={() => navigate(-1)}>← {zh ? '返回掃描器' : 'Back to scanner'}</button></div>
    {!result.loading && !row ? <div className="flex flex-1 items-center justify-center text-ink-3">{zh ? '找不到此後端機會。' : 'This backend opportunity was not found.'}</div> : row ? <>
      <div className="grid h-[118px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">{[
        [zh ? '分類' : 'Class', row.classification], [zh ? '資產' : 'Asset', row.asset],
        [zh ? '方向' : 'Direction', row.kind === 'CROSS_EXCHANGE' ? `${row.direction.buyVenue} → ${row.direction.sellVenue}` : row.kind === 'FUNDING' ? `${row.longVenue ?? DASH} / ${row.shortVenue ?? DASH}` : row.venue],
        [zh ? '風險' : 'Risk', row.riskClass], [zh ? '流動性' : 'Liquidity', notional(row.liquidityUsd)], [zh ? '更新' : 'Updated', `${utcTime(row.updatedAt)} UTC`],
      ].map(([label, text]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={label}><Label>{label}</Label><div className="n mt-2 text-[13px] text-ink-hi">{text}</div></div>)}</div>
      {row.kind === 'CROSS_EXCHANGE' ? <div className="flex min-h-0 flex-1">
        <Panel title={zh ? '深度與滑價階梯' : 'Depth and Slippage Ladder'} note={zh ? '全部數值由後端深度模型提供' : 'All values are supplied by the backend depth model'} className="min-w-0 flex-1 border-r border-rule-2"><div className="min-h-0 flex-1 overflow-auto"><table className="w-full border-collapse"><thead><tr>{(zh ? ['名義金額','買入 VWAP','買入滑價','賣出 VWAP','賣出滑價','總滑價','淨邊際','可用深度','容量','流動性'] : ['Notional','Buy VWAP','Buy Slip','Sell VWAP','Sell Slip','Total Slip','Net Edge','Avail. Depth','Capacity','Liquidity']).map((label) => <th key={label}>{label}</th>)}</tr></thead><tbody>{row.depth.map((tier) => <tr className={tier.notional === decisionNotional ? 'sel' : ''} key={tier.notional}><td className="n">{notional(tier.notional)}</td><td className="n">{price(tier.buy.vwap)}</td><td className="n">{pct(tier.buy.slippagePct, 3)}</td><td className="n">{price(tier.sell.vwap)}</td><td className="n">{pct(tier.sell.slippagePct, 3)}</td><td className="n">{pct(tier.totalSlippagePct, 3)}</td><td className="n">{tier.notional === row.targetNotional ? pct(row.netEdgePct, 3) : DASH}</td><td className="n">{notional(row.availableDepth)}</td><td className="n">{notional(Math.min(tier.buy.capacityNotional, tier.sell.capacityNotional))}</td><td><Badge variant={tier.sufficientLiquidity ? 'b-up' : 'b-warn'}>{tier.sufficientLiquidity ? 'SUFFICIENT' : 'INSUFFICIENT'}</Badge></td></tr>)}</tbody></table></div></Panel>
        <aside className="flex w-[440px] shrink-0 flex-col overflow-auto bg-panel"><div className="ph"><span className="pt">{zh ? '邊際瀑布' : 'Edge Waterfall'}</span></div>{[[zh ? '原始基差' : 'Raw basis', row.rawBasisPct],[zh ? '毛邊際' : 'Gross edge', row.grossEdgePct],[zh ? '雙邊費用' : 'Both-leg fees', row.feePct.total],[zh ? '預期滑價' : 'Expected slippage', row.expectedSlippagePct],[zh ? '淨邊際' : 'Net edge', row.netEdgePct]].map(([label, amount]) => <div className="mr border-b border-rule" key={String(label)}><span className="mk">{label}</span><span className="mv">{pct(amount as number | null, 3)}</span></div>)}<div className="ph"><span className="pt">{zh ? '條件檢查與風險' : 'Gate Checklist and Risk'}</span></div><div className="flex flex-wrap gap-2 p-3">{row.riskFlags.length ? row.riskFlags.map((flag) => <Badge variant="b-warn" key={flag}>{flag}</Badge>) : <Badge variant="b-up">NO_BLOCKERS</Badge>}</div><div className="ph"><span className="pt">{zh ? '費用來源' : 'Fee Sources'}</span></div><div className="p-3 text-[10px] leading-relaxed text-ink-3">{Object.entries(row.feePct.source).map(([venue, source]) => `${venue}: ${source}`).join(' · ')}</div></aside>
      </div> : <Panel title={row.kind === 'FUNDING' ? (zh ? '資金費率理論機會' : 'Theoretical Funding Opportunity') : (zh ? '基差理論機會' : 'Theoretical Basis Opportunity')} note={zh ? '此分類不聲稱可執行或獲利' : 'This classification makes no execution or profit claim'}><div className="grid grid-cols-2 gap-px bg-rule p-px">{Object.entries(row).filter(([key]) => !['id','riskFlags'].includes(key)).map(([key, data]) => <div className="bg-panel p-3" key={key}><Label>{key}</Label><div className="n mt-2 break-all text-[10px] text-ink-hi">{typeof data === 'object' ? JSON.stringify(data) : String(data ?? DASH)}</div></div>)}</div><div className="flex flex-wrap gap-2 border-t border-rule p-3">{row.riskFlags.map((flag) => <Badge variant="b-warn" key={flag}>{flag}</Badge>)}</div></Panel>}
    </> : null}
  </AppShell>
}
