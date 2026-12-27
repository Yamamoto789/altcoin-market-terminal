import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Chip, ErrorBanner, Label, Panel } from '@/components/primitives'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { rowProps, tabStop } from '@/lib/focus'
import { useI18n } from '@/i18n'
import { DASH, notional, pct, price, snapshotStamp } from '@/design/format'
import type { Opportunity, OpportunityKind } from '@/data/terminal-types'
import { enumLabel } from '@/i18n/display'

const TABS: { slug: string; kind: OpportunityKind; en: string; zh: string }[] = [
  { slug: 'cross-exchange', kind: 'CROSS_EXCHANGE', en: 'Cross Exchange', zh: '跨交易所' },
  { slug: 'funding', kind: 'FUNDING', en: 'Funding', zh: '資金費率' },
  { slug: 'basis', kind: 'BASIS', en: 'Basis', zh: '基差' },
]

function quoteAge(buy: number | null, sell: number | null) {
  if (buy === null || sell === null) return DASH
  const ms = Math.max(buy, sell)
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  return `${Math.floor(ms / 60_000)}m`
}

function cell(row: Opportunity, key: string) {
  if (row.kind === 'CROSS_EXCHANGE') {
    const fields: Record<string, string> = {
      direction: `${row.direction.buyVenue} → ${row.direction.sellVenue}`, markets: 'PERP·PERP',
      buy: price(row.entry.buyAsk), sell: price(row.entry.sellBid), raw: pct(row.rawBasisPct, 3), gross: pct(row.grossEdgePct, 3),
      fees: pct(row.feePct.total, 3), slip: pct(row.expectedSlippagePct, 3), net: pct(row.netEdgePct, 3), depth: notional(row.availableDepth),
      funding: typeof row.funding.differential === 'number' ? pct(row.funding.differential * 100, 4) : DASH,
      age: quoteAge(row.quoteAgeMs.buy, row.quoteAgeMs.sell), fresh: row.dataFresh ? 'FRESH' : 'STALE',
    }
    return fields[key] ?? DASH
  }
  if (row.kind === 'FUNDING') {
    const fields: Record<string, string> = {
      direction: `${row.longVenue ?? DASH} / ${row.shortVenue ?? DASH}`, markets: 'PERP·PERP',
      funding: row.fundingDifferential === null ? DASH : pct(row.fundingDifferential * 100, 4), net: pct(row.annualizedDifferentialPct, 2),
      depth: notional(row.liquidityUsd), fresh: row.windowMismatch === null ? 'UNKNOWN' : row.windowMismatch ? 'MISMATCH' : 'ALIGNED',
    }
    return fields[key] ?? DASH
  }
  const fields: Record<string, string> = { direction: row.venue, markets: 'PERP·REF', buy: price(row.midPrice), sell: price(row.fairValue), raw: pct(row.basisPct, 3), depth: notional(row.liquidityUsd), fresh: 'REFERENCE' }
  return fields[key] ?? DASH
}

export default function ArbitragePage() {
  const { tab = 'cross-exchange' } = useParams()
  const navigate = useNavigate()
  const repo = useRepository()
  const { locale } = useI18n()
  const [params, setParams] = useSearchParams()
  const active = TABS.find((item) => item.slug === tab) ?? TABS[0]
  const scan = usePollingSnapshot(repo.getOpportunities ? () => repo.getOpportunities!(active.kind) : undefined, `opportunities:${active.kind}`, 1_000)
  const status = usePollingSnapshot(repo.getOpportunityStatus ? () => repo.getOpportunityStatus!() : undefined, 'opportunity-status', 5_000)
  const actionableOnly = params.get('actionable') === '1'
  // The backend evaluates every gate at this one size; the UI cannot choose another.
  const decisionNotional = status.data?.targetNotional ?? null
  const rows = (scan.data ?? []).filter((row) => !actionableOnly || row.classification === 'ACTIONABLE')
  const tabbable = tabStop(rows.map(row => row.id), null)
  const actionable = (scan.data ?? []).filter((row) => row.classification === 'ACTIONABLE').length
  const blockers = (scan.data ?? []).flatMap((row) => row.riskFlags).reduce<Record<string, number>>((acc, flag) => ({ ...acc, [flag]: (acc[flag] ?? 0) + 1 }), {})
  const zh = locale === 'zh-TW'
  const columns = zh ? ['分類', '資產', '方向', '市場', '買入 Ask', '賣出 Bid', '原始基差', '毛邊際', '進場費', '進場滑價', '往返淨額', '深度', '資金差', '年齡', '新鮮度', '風險標記'] : ['Class', 'Asset', 'Direction', 'Markets', 'Buy Ask', 'Sell Bid', 'Raw Basis', 'Gross', 'Entry Fee', 'Slip', 'RT Net', 'Depth', 'Fund Δ', 'Age', 'Fresh', 'Risk Flags']
  if (active.kind === 'FUNDING') {
    columns[10] = zh ? '年化差' : 'Ann. Δ'
    columns[14] = zh ? '結算週期' : 'Window'
  }
  if (active.kind === 'BASIS') {
    columns[4] = zh ? '中間價' : 'Mid'
    columns[5] = zh ? '參考價' : 'Reference'
  }
  if (active.kind !== 'CROSS_EXCHANGE') columns[11] = zh ? '流動性' : 'Liquidity'
  const widths = [108, 62, 122, 74, 74, 74, 66, 70, 74, 62, 70, 62, 68, 60, 84, 140]
  const dropped = new Set([3, 6, 12, 13])

  return <AppShell module={zh ? '套利機會' : 'Arbitrage'} keys={[]} status={[
    { key: zh ? '掃描器' : 'Scanner', value: enumLabel(!status.data || status.error ? 'UNKNOWN' : status.data.running ? 'RUNNING' : 'STOPPED', locale) }, { key: zh ? '類型' : 'Kind', value: active.kind },
    { key: zh ? '決策名義金額' : 'Decision notional', value: notional(decisionNotional) }, { key: zh ? '最近計算' : 'Last calc', value: snapshotStamp(scan.snapshot?.computedAt) },
  ]}>
    <SnapshotNotice title={zh ? '機會掃描無法更新' : 'Opportunity scan could not be refreshed'} results={[scan, status]} />
    {status.data?.lastError ? <ErrorBanner title={zh ? '掃描器最近一次計算失敗' : 'The scanner failed its latest calculation'} detail={status.data.lastError} /> : null}
    <div className="flex h-[46px] shrink-0 items-center gap-2 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{zh ? '機會類型' : 'Opportunity kind'}</Label>{TABS.map((item) => <Chip key={item.kind} active={active.kind === item.kind} onClick={() => navigate(`/arbitrage/${item.slug}${params.toString() ? `?${params}` : ''}`)}>{zh ? item.zh : item.en}</Chip>)}<div className="flex-1"/><Chip active={actionableOnly} onClick={() => setParams((prev) => { const next = new URLSearchParams(prev); if (actionableOnly) next.delete('actionable'); else next.set('actionable', '1'); return next }, { replace: true })}>{zh ? '僅可執行條件成立' : 'Actionable only'}</Chip></div>
    <div className="grid h-[132px] shrink-0 grid-cols-[160px_160px_1fr] border-b border-rule-2 bg-panel"><div className="flex flex-col justify-center border-r border-rule px-4"><Label>{zh ? '理論機會' : 'Theoretical'}</Label><div className="n mt-2 text-[20px] text-ink-hi">{scan.data ? scan.data.length - actionable : DASH}</div></div><div className="flex flex-col justify-center border-r border-rule px-4"><Label>{zh ? '可執行條件成立' : 'Actionable'}</Label><div className="n mt-2 text-[20px] text-op">{scan.data ? actionable : DASH}</div><div className="mt-2 text-[9.5px] text-ink-3">{zh ? '不表示獲利保證' : 'Not guaranteed profit'}</div></div><div className="p-4"><Label>{zh ? '六項條件與主要阻擋因素' : 'Six gates and primary blockers'}</Label><div className="mt-3 flex flex-wrap gap-2">{['TOP_OF_BOOK', 'DEPTH_FRESH', 'LIQUIDITY', 'FEES_KNOWN', 'NET_EDGE_POSITIVE', 'UNITS_MATCH'].map((gate) => <Badge variant="b-none" key={gate}>{gate}</Badge>)}</div><div className="mt-3 n text-[9.5px] text-ink-3">{Object.entries(blockers).slice(0, 4).map(([flag, count]) => `${flag} ${count}`).join(' · ') || (scan.data?.length ? (zh ? '無阻擋因素' : 'No blockers') : DASH)}</div></div></div>
    <Panel title={`${active.kind.replaceAll('_', ' ')} ${zh ? '機會' : 'Opportunities'}`} note={`${rows.length} ${zh ? '筆，依後端順序' : 'rows in backend order'}`}>
      <div className="min-h-0 flex-1 overflow-auto">
        <table className="rt arb-table w-full">
          <colgroup>{widths.map((width, index) => <col key={index} className={dropped.has(index) ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup>
          <thead><tr>{columns.map((column, index) => (
            <th className={`${[0, 1, 2, 15].includes(index) ? 'l' : ''} ${dropped.has(index) ? 'drop-1280' : ''} ${index === 10 ? 'fence' : ''}`} key={column}>{column}</th>
          ))}</tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={`${row.classification === 'ACTIONABLE' ? 'class-row-act' : 'class-row-theo hatch'} cursor-pointer`}
                {...rowProps({
                  tabbable: row.id === tabbable,
                  activate: () => navigate(`/arbitrage/${active.slug}/${encodeURIComponent(row.id)}`),
                })}>
                <td className="l"><Badge variant={row.classification === 'ACTIONABLE' ? 'cls-act' : 'cls-theo'}>{enumLabel(row.classification, locale)}</Badge></td>
                <td className="l n text-ink-hi">{row.asset}</td>
                {['direction','markets','buy','sell','raw','gross','fees','slip','net','depth','funding','age','fresh'].map((key, index) => {
                  const column = index + 2
                  const value = cell(row, key)
                  return <td className={`n ${dropped.has(column) ? 'drop-1280' : ''} ${column === 10 ? 'fence' : ''}`} key={key}>
                    {key === 'fresh' ? <Badge variant={value === 'FRESH' ? 'q-fresh' : value === 'STALE' ? 'q-stale' : 'q-partial'}>
                      {enumLabel(value, locale)}
                      {row.kind === 'CROSS_EXCHANGE' ? <span className="only-1280 ml-1">· {cell(row, 'age')}</span> : null}
                    </Badge> : value}
                  </td>
                })}
                <td className="l n" title={row.riskFlags.join(', ')}>{row.riskFlags[0] ?? DASH}{row.riskFlags.length > 1 ? ` +${row.riskFlags.length - 1}` : ''}</td>
              </tr>
            ))}
            {!rows.length ? <EmptyRow colSpan={columns.length} result={scan} empty={zh ? '目前沒有符合篩選的後端機會。' : 'No backend opportunities match this filter.'} /> : null}
          </tbody>
        </table>
      </div>
    </Panel>
    <div className="grid h-[96px] shrink-0 grid-cols-4 border-t border-rule-2 bg-panel-2">{(['BINANCE','OKX','BYBIT','HYPERLIQUID'] as const).map((venue) => <div className="border-r border-rule p-3 last:border-r-0" key={venue}><Label>{venue} {zh ? '吃單費' : 'taker fee'}</Label><div className="n mt-2 text-[11px]">{status.data?.feeSources[venue] ?? 'UNKNOWN'}</div><div className="mt-2 text-[9.5px] text-ink-3">{zh ? '未知費用會阻止 ACTIONABLE' : 'Unknown fee blocks ACTIONABLE'}</div></div>)}</div>
  </AppShell>
}
