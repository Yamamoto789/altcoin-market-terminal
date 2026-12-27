import { useParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Label, Panel } from '@/components/primitives'
import { SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, notional, pct, price, snapshotStamp } from '@/design/format'
import { useHotkeys } from '@/lib/hotkeys'
import { useBack } from '@/lib/navigation'
import type { OpportunityKind } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

const kindOf = (slug?: string): OpportunityKind => slug === 'funding' ? 'FUNDING' : slug === 'basis' ? 'BASIS' : 'CROSS_EXCHANGE'
const ageMs = (value: number | null) => value === null ? DASH : `${value}ms`

export default function OpportunityDetailPage() {
  const { kind: slug, id } = useParams()
  const repo = useRepository()
  const { locale } = useI18n()
  const kind = kindOf(slug)
  const result = usePollingSnapshot(repo.getOpportunities ? () => repo.getOpportunities!(kind) : undefined, `opportunity-detail:${kind}`, 1_000)
  const row = result.data?.find((item) => item.id === id) ?? null
  // Gates and net edge are only evaluated at the backend's own target size.
  const decisionNotional = row?.kind === 'CROSS_EXCHANGE' ? row.targetNotional : null
  const back = useBack(`/arbitrage/${kind === 'CROSS_EXCHANGE' ? 'cross-exchange' : kind.toLowerCase()}`)
  useHotkeys({ Escape: back })
  const zh = locale === 'zh-TW'
  const gates = row?.kind === 'CROSS_EXCHANGE' ? [
    { label: zh ? '雙腿新鮮且時間對齊' : 'Both legs fresh and time-aligned', pass: row.dataFresh, value: `${ageMs(row.quoteAgeMs.buy)} · ${ageMs(row.quoteAgeMs.sell)}` },
    { label: zh ? '報價與結算單位一致' : 'Quote and settle units match', pass: !row.riskFlags.includes('QUOTE_ASSET_MISMATCH') && !row.riskFlags.includes('SETTLE_ASSET_MISMATCH'), value: row.riskFlags.filter((flag) => flag === 'QUOTE_ASSET_MISMATCH' || flag === 'SETTLE_ASSET_MISMATCH').join(' · ') || 'BACKEND CHECK' },
    { label: zh ? '雙腿深度快照新鮮' : 'Both depth snapshots fresh', pass: !row.riskFlags.includes('DEPTH_STALE') && !row.riskFlags.includes('DEPTH_UNAVAILABLE'), value: row.riskFlags.includes('DEPTH_UNAVAILABLE') ? 'UNAVAILABLE' : 'BACKEND CHECK' },
    { label: zh ? `深度足以支撐 ${notional(decisionNotional)}` : `Depth sufficient at ${notional(decisionNotional)}`, pass: row.depth.find((tier) => tier.notional === decisionNotional)?.sufficientLiquidity ?? false, value: `${notional(row.availableDepth)} available` },
    { label: zh ? '雙腿吃單費明確' : 'Both taker fees explicit', pass: row.feePct.total !== null, value: row.feePct.total === null ? 'UNKNOWN' : pct(row.feePct.total, 3) },
    { label: zh ? '往返淨邊際超過門檻' : 'Round-trip edge above threshold', pass: row.netEdgePct === null ? null : !row.riskFlags.includes('NON_POSITIVE_NET_EDGE'), value: row.netEdgePct === null ? 'NOT EVALUATED' : pct(row.netEdgePct, 3) },
  ] : []

  return <AppShell module={zh ? '機會詳情' : 'Opportunity Detail'} keys={[{ key: 'Esc', action: zh ? '返回' : 'Back' }]} status={[
    { key: zh ? '類型' : 'Kind', value: kind }, { key: zh ? '機會' : 'Opportunity', value: row?.id ?? id ?? DASH },
    { key: zh ? '決策名義金額' : 'Decision notional', value: notional(decisionNotional) }, { key: zh ? '更新' : 'Updated', value: snapshotStamp(row?.updatedAt) },
  ]}>
    <SnapshotNotice title={zh ? '機會詳情無法更新' : 'Opportunity detail could not be refreshed'} results={[result]} />
    <div className="flex h-[46px] shrink-0 items-center border-b border-rule-2 bg-panel-2 px-[14px]"><button type="button" className="btn" onClick={back}>← {zh ? '返回掃描器' : 'Back to scanner'}</button></div>
    {result.data && !row ? <div className="flex flex-1 items-center justify-center text-ink-3">{zh ? '找不到此後端機會。' : 'This backend opportunity was not found.'}</div> : row ? <>
      <div className="grid h-[118px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">{[
        [zh ? '分類' : 'Class', <Badge variant={row.classification === 'ACTIONABLE' ? 'cls-act' : 'cls-theo'}>{enumLabel(row.classification, locale)}</Badge>], [zh ? '資產' : 'Asset', row.asset],
        [zh ? '方向' : 'Direction', row.kind === 'CROSS_EXCHANGE' ? `${row.direction.buyVenue} → ${row.direction.sellVenue}` : row.kind === 'FUNDING' ? `${row.longVenue ?? DASH} / ${row.shortVenue ?? DASH}` : row.venue],
        [zh ? '風險' : 'Risk', row.riskClass], [zh ? '流動性' : 'Liquidity', notional(row.liquidityUsd)], [zh ? '更新' : 'Updated', snapshotStamp(row.updatedAt)],
      ].map(([label, text]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={String(label)}><Label>{label}</Label><div className="n mt-2 text-[13px] text-ink-hi">{text}</div></div>)}</div>
      {row.kind === 'CROSS_EXCHANGE' ? <div className="flex min-h-0 flex-1">
        <Panel title={zh ? '深度與滑價階梯' : 'Depth and Slippage Ladder'} note={zh ? '全部數值由後端深度模型提供' : 'All values are supplied by the backend depth model'} className="min-w-0 flex-1 border-r border-rule-2"><div className="min-h-0 flex-1 overflow-auto"><table className="rt opportunity-table w-full"><colgroup>{[78,86,66,86,66,70,74,88,76,118].map((width, index) => <col key={index} className={index === 8 ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{(zh ? ['名義金額','買入 VWAP','買入滑價','賣出 VWAP','賣出滑價','總滑價','淨邊際','可用深度','容量','流動性'] : ['Notional','Buy VWAP','Buy Slip','Sell VWAP','Sell Slip','Total Slip','Net Edge','Avail. Depth','Capacity','Liquidity']).map((label, index) => <th className={`${index === 8 ? 'drop-1280' : ''} ${index === 0 || index === 9 ? 'l' : ''} ${index === 6 ? 'fence' : ''}`} key={label}>{label}</th>)}</tr></thead><tbody>{row.depth.map((tier) => { const capacity = Math.min(tier.buy.capacityNotional, tier.sell.capacityNotional); const capacityPct = tier.notional > 0 ? Math.min(100, capacity / tier.notional * 100) : 0; return <tr className={`${tier.notional === decisionNotional ? 'sel' : ''} ${tier.sufficientLiquidity ? '' : 'hatch'}`} key={tier.notional}><td className="l n">{notional(tier.notional)}</td><td className="n">{price(tier.buy.vwap)}</td><td className="n">{pct(tier.buy.slippagePct, 3)}</td><td className="n">{price(tier.sell.vwap)}</td><td className="n">{pct(tier.sell.slippagePct, 3)}</td><td className="n">{pct(tier.totalSlippagePct, 3)}</td><td className="n fence">{tier.notional === row.targetNotional ? pct(row.netEdgePct, 3) : DASH}</td><td className="n">{notional(row.availableDepth)}<span className="only-1280 ml-1 text-ink-3">· {capacityPct.toFixed(0)}%</span></td><td className="drop-1280 n">{notional(capacity)}</td><td className="l"><Badge variant={tier.sufficientLiquidity ? 'q-fresh' : 'q-partial'}>{tier.sufficientLiquidity ? 'SUFFICIENT' : 'INSUFFICIENT'}</Badge></td></tr>})}</tbody></table></div><div className="ph border-t border-rule-2"><span className="pt">{zh ? '訂單簿快照' : 'Book Snapshot'}</span><Badge variant="q-unsup">UNAVAILABLE</Badge></div><div className="inact p-3">{zh ? '機會合約提供後端深度階梯與容量，但不發布逐檔 bid/ask 訂單簿；此處不製造深度。' : 'The opportunity contract publishes backend depth tiers and capacity, but not raw bid/ask levels; no book depth is fabricated.'}</div></Panel>
        <aside className="flex w-[440px] shrink-0 flex-col overflow-auto bg-panel"><div className="ph"><span className="pt">{zh ? '邊際瀑布' : 'Edge Waterfall'}</span></div>{[[zh ? '原始基差' : 'Raw basis', row.rawBasisPct],[zh ? '毛邊際' : 'Gross edge', row.grossEdgePct],[zh ? '進場手續費' : 'Entry fees', row.feePct.total],[zh ? '預期滑價' : 'Expected slippage', row.expectedSlippagePct],[zh ? '進場淨邊際' : 'Entry net edge', row.entryNetEdgePct],
          [zh ? '平倉價差與深度成本' : 'Exit spread and impact', row.roundTrip?.exitSpreadAndImpactPct],
          [zh ? '平倉手續費' : 'Exit fees', row.roundTrip?.exitFeesPct],
          [zh ? '資金成本（負值為收入）' : 'Funding cost (negative = credit)', row.roundTrip?.fundingCostPct],
          [zh ? '估算往返淨邊際' : 'Estimated round-trip net', row.netEdgePct],
          [zh ? '單腿失敗立即反向平倉損失' : 'Failed hedge: unwind loss', row.roundTrip?.failedHedgeLossPct]].map(([label, amount]) => <div className="mr border-b border-rule" key={String(label)}><span className="mk">{label}</span><span className="mv">{pct((amount ?? null) as number | null, 3)}</span></div>)}{row.roundTrip && <p className="p-3 text-[11px] leading-relaxed text-ink-2">{zh
          ? `假設持有 ${row.roundTrip.holdingMinutes} 分鐘，兩地中間價收斂至 ${price(row.roundTrip.convergencePrice)}，相對價差和深度不變。單腿失敗為獨立壓力情境，未計入往返淨額。`
          : `Assumes ${row.roundTrip.holdingMinutes} minutes to a shared midpoint of ${price(row.roundTrip.convergencePrice)}, with unchanged relative spreads and impact. Failed hedge is a separate stress scenario.`}</p>}
        <div className="ph"><span className="pt">{zh ? '六項執行品質條件' : 'Six Execution-Quality Gates'}</span></div>{gates.map((gate) => <div className="mr border-b border-rule" key={gate.label}><span className="mk"><span className="n mr-2" style={{ color: gate.pass === true ? '#74ADDA' : gate.pass === false ? '#C99A3A' : '#565E6A' }}>{gate.pass === true ? '✓' : gate.pass === false ? '✗' : '·'}</span>{gate.label}</span><span className="mv text-[9.5px]">{gate.value}</span></div>)}<div className="ph"><span className="pt">{zh ? '風險阻擋因素' : 'Risk Blockers'}</span></div><div className="flex flex-wrap gap-2 p-3">{row.riskFlags.length ? row.riskFlags.map((flag) => <Badge variant="b-warn" key={flag}>{flag}</Badge>) : <Badge variant="cls-act">NO_BLOCKERS</Badge>}</div><div className="ph"><span className="pt">{zh ? '費用來源' : 'Fee Sources'}</span></div><div className="p-3 text-[10px] leading-relaxed text-ink-3">{Object.entries(row.feePct.source).map(([venue, source]) => `${venue}: ${source}`).join(' · ')}</div></aside>
      </div> : <Panel title={row.kind === 'FUNDING' ? (zh ? '資金費率理論機會' : 'Theoretical Funding Opportunity') : (zh ? '基差理論機會' : 'Theoretical Basis Opportunity')} note={zh ? '此分類不聲稱可執行或獲利' : 'This classification makes no execution or profit claim'}><div className="grid grid-cols-2 gap-px bg-rule p-px">{Object.entries(row).filter(([key]) => !['id','riskFlags'].includes(key)).map(([key, data]) => <div className="bg-panel p-3" key={key}><Label>{key}</Label><div className="n mt-2 break-all text-[10px] text-ink-hi">{typeof data === 'object' ? JSON.stringify(data) : String(data ?? DASH)}</div></div>)}</div><div className="flex flex-wrap gap-2 border-t border-rule p-3">{row.riskFlags.map((flag) => <Badge variant="b-warn" key={flag}>{flag}</Badge>)}</div></Panel>}
    </> : null}
  </AppShell>
}
