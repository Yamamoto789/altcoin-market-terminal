import { zhText } from '@/i18n/labels'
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
  const zh = locale !== 'en'
  const gates = row?.kind === 'CROSS_EXCHANGE' ? [
    { label: zh ? zhText(locale, '兩邊報價均有效且時間對齊') : 'Both legs fresh and time-aligned', pass: row.dataFresh, value: `${ageMs(row.quoteAgeMs.buy)} · ${ageMs(row.quoteAgeMs.sell)}` },
    { label: zh ? zhText(locale, '報價與結算單位一致') : 'Quote and settle units match', pass: !row.riskFlags.includes('QUOTE_ASSET_MISMATCH') && !row.riskFlags.includes('SETTLE_ASSET_MISMATCH'), value: row.riskFlags.filter((flag) => flag === 'QUOTE_ASSET_MISMATCH' || flag === 'SETTLE_ASSET_MISMATCH').join(' · ') || 'BACKEND CHECK' },
    { label: zh ? zhText(locale, '兩邊的深度資料均未過期') : 'Both depth snapshots fresh', pass: !row.riskFlags.includes('DEPTH_STALE') && !row.riskFlags.includes('DEPTH_UNAVAILABLE'), value: row.riskFlags.includes('DEPTH_UNAVAILABLE') ? 'UNAVAILABLE' : 'BACKEND CHECK' },
    { label: zh ? `深度足以成交 ${notional(decisionNotional)}` : `Depth sufficient at ${notional(decisionNotional)}`, pass: row.depth.find((tier) => tier.notional === decisionNotional)?.sufficientLiquidity ?? false, value: `${notional(row.availableDepth)} available` },
    { label: zh ? zhText(locale, '兩邊的吃單費率均已知') : 'Both taker fees explicit', pass: row.feePct.total !== null, value: row.feePct.total === null ? 'UNKNOWN' : pct(row.feePct.total, 3) },
    { label: zh ? zhText(locale, '往返淨價差高於門檻') : 'Round-trip edge above threshold', pass: row.netEdgePct === null ? null : !row.riskFlags.includes('NON_POSITIVE_NET_EDGE'), value: row.netEdgePct === null ? 'NOT EVALUATED' : pct(row.netEdgePct, 3) },
  ] : []

  return <AppShell module={zh ? zhText(locale, '機會詳情') : 'Opportunity Detail'} keys={[{ key: 'Esc', action: zh ? '返回' : 'Back' }]} status={[
    { key: zh ? zhText(locale, '類型') : 'Kind', value: kind }, { key: zh ? zhText(locale, '機會') : 'Opportunity', value: row?.id ?? id ?? DASH },
    { key: zh ? zhText(locale, '試算名目金額') : 'Decision notional', value: notional(decisionNotional) }, { key: zh ? '更新' : 'Updated', value: snapshotStamp(row?.updatedAt) },
  ]}>
    <SnapshotNotice title={zh ? zhText(locale, '機會詳情無法更新') : 'Opportunity detail could not be refreshed'} results={[result]} />
    <div className="flex h-[46px] shrink-0 items-center border-b border-rule-2 bg-panel-2 px-[14px]"><button type="button" className="btn" onClick={back}>← {zh ? zhText(locale, '返回掃描器') : 'Back to scanner'}</button></div>
    {result.data && !row ? <div className="flex flex-1 items-center justify-center text-ink-3">{zh ? zhText(locale, '找不到這筆套利機會。') : 'This backend opportunity was not found.'}</div> : row ? <>
      <div className="grid h-[118px] shrink-0 grid-cols-6 border-b border-rule-2 bg-panel">{[
        [zh ? zhText(locale, '分類') : 'Class', <Badge variant={row.classification === 'ACTIONABLE' ? 'cls-act' : 'cls-theo'}>{enumLabel(row.classification, locale)}</Badge>], [zh ? zhText(locale, '資產') : 'Asset', row.asset],
        [zh ? '方向' : 'Direction', row.kind === 'CROSS_EXCHANGE' ? `${row.direction.buyVenue} → ${row.direction.sellVenue}` : row.kind === 'FUNDING' ? `${row.longVenue ?? DASH} / ${row.shortVenue ?? DASH}` : row.venue],
        [zh ? zhText(locale, '風險') : 'Risk', row.riskClass], [zh ? zhText(locale, '流動性') : 'Liquidity', notional(row.liquidityUsd)], [zh ? '更新' : 'Updated', snapshotStamp(row.updatedAt)],
      ].map(([label, text]) => <div className="flex flex-col justify-center border-r border-rule px-4 last:border-r-0" key={String(label)}><Label>{label}</Label><div className="n mt-2 text-[13px] text-ink-hi">{text}</div></div>)}</div>
      {row.kind === 'CROSS_EXCHANGE' ? <div className="flex min-h-0 flex-1">
        <Panel title={zh ? zhText(locale, '不同交易金額的深度與滑價') : 'Depth and Slippage Ladder'} note={zh ? zhText(locale, '依訂單簿深度估算') : 'All values are supplied by the backend depth model'} className="min-w-0 flex-1 border-r border-rule-2"><div className="min-h-0 flex-1 overflow-auto"><table className="rt opportunity-table w-full"><colgroup>{[78,86,66,86,66,70,74,88,76,118].map((width, index) => <col key={index} className={index === 8 ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{(zh ? [zhText(locale, '名目金額'),zhText(locale, '買入 VWAP'),zhText(locale, '買入滑價'),zhText(locale, '賣出 VWAP'),zhText(locale, '賣出滑價'),zhText(locale, '總滑價'),zhText(locale, '淨價差'),'可用深度','容量',zhText(locale, '流動性')] : ['Notional','Buy VWAP','Buy Slip','Sell VWAP','Sell Slip','Total Slip','Net Edge','Avail. Depth','Capacity','Liquidity']).map((label, index) => <th className={`${index === 8 ? 'drop-1280' : ''} ${index === 0 || index === 9 ? 'l' : ''} ${index === 6 ? 'fence' : ''}`} key={label}>{label}</th>)}</tr></thead><tbody>{row.depth.map((tier) => { const capacity = Math.min(tier.buy.capacityNotional, tier.sell.capacityNotional); const capacityPct = tier.notional > 0 ? Math.min(100, capacity / tier.notional * 100) : 0; return <tr className={`${tier.notional === decisionNotional ? 'sel' : ''} ${tier.sufficientLiquidity ? '' : 'hatch'}`} key={tier.notional}><td className="l n">{notional(tier.notional)}</td><td className="n">{price(tier.buy.vwap)}</td><td className="n">{pct(tier.buy.slippagePct, 3)}</td><td className="n">{price(tier.sell.vwap)}</td><td className="n">{pct(tier.sell.slippagePct, 3)}</td><td className="n">{pct(tier.totalSlippagePct, 3)}</td><td className="n fence">{tier.notional === row.targetNotional ? pct(row.netEdgePct, 3) : DASH}</td><td className="n">{notional(row.availableDepth)}<span className="only-1280 ml-1 text-ink-3">· {capacityPct.toFixed(0)}%</span></td><td className="drop-1280 n">{notional(capacity)}</td><td className="l"><Badge variant={tier.sufficientLiquidity ? 'q-fresh' : 'q-partial'}>{tier.sufficientLiquidity ? 'SUFFICIENT' : 'INSUFFICIENT'}</Badge></td></tr>})}</tbody></table></div><div className="ph border-t border-rule-2"><span className="pt">{zh ? zhText(locale, '訂單簿快照') : 'Book Snapshot'}</span><Badge variant="q-unsup">UNAVAILABLE</Badge></div><div className="inact p-3">{zh ? zhText(locale, '目前僅提供各交易金額的深度試算與可成交量，未提供逐檔買賣報價。') : 'The opportunity contract publishes backend depth tiers and capacity, but not raw bid/ask levels; no book depth is fabricated.'}</div></Panel>
        <aside className="flex w-[440px] shrink-0 flex-col overflow-auto bg-panel"><div className="ph"><span className="pt">{zh ? zhText(locale, '價差與成本拆解') : 'Edge Waterfall'}</span></div>{[[zh ? '原始基差' : 'Raw basis', row.rawBasisPct],[zh ? zhText(locale, '毛價差') : 'Gross edge', row.grossEdgePct],[zh ? zhText(locale, '進場手續費') : 'Entry fees', row.feePct.total],[zh ? zhText(locale, '預期滑價') : 'Expected slippage', row.expectedSlippagePct],[zh ? zhText(locale, '進場淨價差') : 'Entry net edge', row.entryNetEdgePct],
          [zh ? zhText(locale, '平倉價差與深度成本') : 'Exit spread and impact', row.roundTrip?.exitSpreadAndImpactPct],
          [zh ? zhText(locale, '平倉手續費') : 'Exit fees', row.roundTrip?.exitFeesPct],
          [zh ? zhText(locale, '資金成本（負值為收入）') : 'Funding cost (negative = credit)', row.roundTrip?.fundingCostPct],
          [zh ? zhText(locale, '預估往返淨價差') : 'Estimated round-trip net', row.netEdgePct],
          [zh ? zhText(locale, '單邊未成交時的緊急平倉損失') : 'Failed hedge: unwind loss', row.roundTrip?.failedHedgeLossPct]].map(([label, amount]) => <div className="mr border-b border-rule" key={String(label)}><span className="mk">{label}</span><span className="mv">{pct((amount ?? null) as number | null, 3)}</span></div>)}{row.roundTrip && <p className="p-3 text-[11px] leading-relaxed text-ink-2">{zh
          ? (locale === 'zh-CN' ? `假设持有 ${row.roundTrip.holdingMinutes} 分钟，两地中间价收敛至 ${price(row.roundTrip.convergencePrice)}，相对价差与深度维持不变。单边未成交的损失另行试算，不计入往返净价差。` : `假設持有 ${row.roundTrip.holdingMinutes} 分鐘，兩地中間價收斂至 ${price(row.roundTrip.convergencePrice)}，相對價差與深度維持不變。單邊未成交的損失另行試算，不計入往返淨價差。`)
          : `Assumes ${row.roundTrip.holdingMinutes} minutes to a shared midpoint of ${price(row.roundTrip.convergencePrice)}, with unchanged relative spreads and impact. Failed hedge is a separate stress scenario.`}</p>}
        <div className="ph"><span className="pt">{zh ? zhText(locale, '六項成交條件') : 'Six Execution-Quality Gates'}</span></div>{gates.map((gate) => <div className="mr border-b border-rule" key={gate.label}><span className="mk"><span className="n mr-2" style={{ color: gate.pass === true ? '#74ADDA' : gate.pass === false ? '#C99A3A' : '#565E6A' }}>{gate.pass === true ? '✓' : gate.pass === false ? '✗' : '·'}</span>{gate.label}</span><span className="mv text-[9.5px]">{gate.value}</span></div>)}<div className="ph"><span className="pt">{zh ? zhText(locale, '未通過原因') : 'Risk Blockers'}</span></div><div className="flex flex-wrap gap-2 p-3">{row.riskFlags.length ? row.riskFlags.map((flag) => <Badge variant="b-warn" key={flag}>{flag}</Badge>) : <Badge variant="cls-act">NO_BLOCKERS</Badge>}</div><div className="ph"><span className="pt">{zh ? zhText(locale, '費用來源') : 'Fee Sources'}</span></div><div className="p-3 text-[10px] leading-relaxed text-ink-3">{Object.entries(row.feePct.source).map(([venue, source]) => `${venue}: ${source}`).join(' · ')}</div></aside>
      </div> : <Panel title={row.kind === 'FUNDING' ? (zh ? zhText(locale, '資金費率理論機會') : 'Theoretical Funding Opportunity') : (zh ? zhText(locale, '基差理論機會') : 'Theoretical Basis Opportunity')} note={zh ? zhText(locale, '僅供試算，不保證成交或獲利') : 'This classification makes no execution or profit claim'}><div className="grid grid-cols-2 gap-px bg-rule p-px">{Object.entries(row).filter(([key]) => !['id','riskFlags'].includes(key)).map(([key, data]) => <div className="bg-panel p-3" key={key}><Label>{key}</Label><div className="n mt-2 break-all text-[10px] text-ink-hi">{typeof data === 'object' ? JSON.stringify(data) : String(data ?? DASH)}</div></div>)}</div><div className="flex flex-wrap gap-2 border-t border-rule p-3">{row.riskFlags.map((flag) => <Badge variant="b-warn" key={flag}>{flag}</Badge>)}</div></Panel>}
    </> : null}
  </AppShell>
}
