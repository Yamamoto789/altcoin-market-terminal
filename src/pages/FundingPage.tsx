import { zhText } from '@/i18n/labels'
import { useSearchParams } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Label, Panel } from '@/components/primitives'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { rowProps, tabStop } from '@/lib/focus'
import { compactFundingTimes, DASH, pct, snapshotStamp, utcTime } from '@/design/format'
import type { RelativeComparison, VenueId } from '@/data/terminal-types'

const VENUES: VenueId[] = ['BINANCE', 'OKX', 'BYBIT', 'HYPERLIQUID']
const venuePairName = (venue: VenueId) => venue === 'HYPERLIQUID' ? 'HL' : venue === 'BINANCE' ? 'BIN' : venue
function rate(value: number | null) { return value === null ? DASH : pct(value * 100, 4) }
function fundingTime(value: number | null) { return value === null ? DASH : `${utcTime(value)} UTC` }
function venueRate(row: RelativeComparison, venue: VenueId) {
  if (row.venueA === venue) return rate(row.funding.rateA)
  if (row.venueB === venue) return rate(row.funding.rateB)
  return DASH
}

export default function FundingPage() {
  const repo = useRepository()
  const { locale, t } = useI18n()
  const [params, setParams] = useSearchParams()
  const result = usePollingSnapshot(repo.getRelativeValue ? () => repo.getRelativeValue!() : undefined, 'funding-comparison', 30_000)
  const rows = result.data?.comparisons ?? []
  const selectedAsset = params.get('asset')?.toUpperCase() ?? rows[0]?.asset ?? null
  const selectedRows = rows.filter((row) => row.asset === selectedAsset)
  const rowKey = (row: RelativeComparison) => `${row.asset}-${row.venueA}-${row.venueB}`
  const tabbable = tabStop(rows.map(rowKey), selectedRows[0] && rowKey(selectedRows[0]))
  const chooseAsset = (asset: string) => setParams((prev) => { const next = new URLSearchParams(prev); next.set('asset', asset); return next }, { replace: true })
  const zh = locale !== 'en'

  return <AppShell module={zh ? zhText(locale, '資金費率') : 'Funding'} keys={rows.length ? [{ key: '↑ ↓', action: t('common.move') }, { key: '↵', action: zh ? zhText(locale, '明細') : 'Venue detail' }] : []} status={[
    { key: zh ? zhText(locale, '資產') : 'Assets', value: String(result.data?.coverage.assets ?? DASH) },
    { key: zh ? zhText(locale, '配對') : 'Pairs', value: result.data ? String(rows.length) : DASH },
    { key: zh ? zhText(locale, '有效報價') : 'Executable inputs', value: String(result.data?.coverage.executablePairs ?? DASH) },
    { key: zh ? zhText(locale, '上次計算') : 'Last calc', value: snapshotStamp(result.snapshot?.computedAt) },
  ]}>
    <SnapshotNotice title={zh ? zhText(locale, '資金費率比較無法更新') : 'Funding comparison could not be refreshed'} results={[result]} />
    <div className="flex h-[46px] shrink-0 items-center gap-3 border-b border-rule-2 bg-panel-2 px-[14px]"><Label>{zh ? zhText(locale, '檢視') : 'View'}</Label><Badge variant="b-monitor">{zh ? zhText(locale, '矩陣') : 'MATRIX'}</Badge><span className="text-[10px] text-ink-3">{zh ? zhText(locale, '每列代表一組交易所配對，缺少的費率以「—」表示。') : 'Each row preserves one backend venue pair; missing venue observations remain blank.'}</span></div>
    <div className="border-b border-amber-900/50 bg-amber-950/20 px-[14px] py-3 text-[10px] leading-relaxed text-amber-300">{zh ? zhText(locale, '各交易所的結算週期可能不同。B − A 為兩地費率差，年化數值僅供比較，不代表實際收益。') : 'Funding windows may differ by venue. B − A and annualised differential are backend fields; annualisation is a comparison scale, not realised return.'}</div>
    <div className="flex min-h-0 flex-1">
      <Panel title={zh ? zhText(locale, '資金費率配對矩陣') : 'Funding Pair Matrix'} note={`${rows.length} ${zh ? zhText(locale, '組配對') : 'backend pairs'}`} className="min-w-0 flex-1 border-r border-rule-2"><div className="min-h-0 flex-1 overflow-auto"><table className="rt funding-table w-full"><colgroup>{[58,74,74,74,74,76,80,80,84,58,78].map((width, index) => <col key={index} className={index === 7 || index === 9 ? 'drop-1280' : undefined} style={{ width }} />)}</colgroup><thead><tr>{[zh ? zhText(locale, '資產') : 'Asset', ...VENUES, 'B − A', zh ? '年化差' : 'Annualised Δ', zh ? zhText(locale, '配對順序') : 'Long / Short', zh ? zhText(locale, '下次費率') : 'Next funding', zh ? zhText(locale, '週期') : 'Interval', zh ? zhText(locale, '品質') : 'Quality'].map((label, index) => <th className={`${index === 7 || index === 9 ? 'drop-1280' : ''} ${index === 0 ? 'l' : ''}`} key={label}>{label}</th>)}</tr></thead><tbody>{rows.map((row) => { const fullTimes = `${fundingTime(row.funding.nextFundingAtA)} / ${fundingTime(row.funding.nextFundingAtB)}`; return <tr key={rowKey(row)} className={selectedAsset === row.asset ? 'sel' : ''} {...rowProps({ tabbable: rowKey(row) === tabbable, selected: selectedAsset === row.asset, activate: () => chooseAsset(row.asset) })}><td className="l n text-ink-hi">{row.asset}</td>{VENUES.map((venue) => <td className="n" key={venue}>{venueRate(row, venue)}</td>)}<td className="n fence">{rate(row.funding.differential)}</td><td className="n">{pct(row.funding.annualizedDifferentialPct, 2)}</td><td className="drop-1280 l n" title={`${row.venueA} → ${row.venueB}`}>{venuePairName(row.venueA)}/{venuePairName(row.venueB)}</td><td className="n" title={fullTimes} aria-label={fullTimes}>{compactFundingTimes(row.funding.nextFundingAtA, row.funding.nextFundingAtB)}<span className="only-1280 block text-[9.5px] leading-[9.5px] text-ink-3">{row.funding.intervalHoursA == null ? DASH : `${row.funding.intervalHoursA}h`}/{row.funding.intervalHoursB == null ? DASH : `${row.funding.intervalHoursB}h`}</span></td><td className="drop-1280 n">{row.funding.intervalHoursA ?? DASH}h / {row.funding.intervalHoursB ?? DASH}h</td><td><Badge variant={row.quality.status === 'GOOD' ? 'q-fresh' : row.quality.status === 'UNUSABLE' ? 'q-missing' : 'q-partial'}>{row.quality.status}</Badge></td></tr>})}{rows.length === 0 ? <EmptyRow colSpan={11} result={result} empty={zh ? zhText(locale, '目前沒有資金費率配對。') : 'No funding pairs are currently available.'} /> : null}</tbody></table></div></Panel>
      <aside aria-label={zh ? zhText(locale, '各交易所明細') : 'Per-Venue Detail'} className="flex w-[452px] shrink-0 flex-col overflow-auto bg-panel"><div className="ph"><span className="pt">{zh ? zhText(locale, '各交易所明細') : 'Per-Venue Detail'}</span><span className="n text-[9.5px] text-ink-3">{selectedAsset ?? DASH}</span></div>{selectedRows.flatMap((row) => ([
        { venue: row.venueA, market: row.instrumentA, rate: row.funding.rateA, annualized: row.funding.annualizedPctA, interval: row.funding.intervalHoursA, next: row.funding.nextFundingAtA, age: row.quoteAgeMs.venueA },
        { venue: row.venueB, market: row.instrumentB, rate: row.funding.rateB, annualized: row.funding.annualizedPctB, interval: row.funding.intervalHoursB, next: row.funding.nextFundingAtB, age: row.quoteAgeMs.venueB },
      ])).map((item, index) => <div className="border-b border-rule p-3" key={`${item.venue}-${item.market}-${index}`}><div className="flex items-center justify-between"><span className="n text-[12px] text-ink-hi">{item.venue}</span><Badge variant={item.age !== null && item.age <= 10_000 ? 'q-fresh' : item.age === null ? 'q-missing' : 'q-stale'}>{zh ? item.age === null ? zhText(locale, '缺少資料') : item.age <= 10_000 ? zhText(locale, '資料即時') : zhText(locale, '資料過期') : item.age === null ? 'MISSING' : item.age <= 10_000 ? 'FRESH' : 'STALE'}</Badge></div><div className="mt-2 text-[10px] text-ink-3">{item.market}</div><div className="mt-3 grid grid-cols-2 gap-y-3"><div><Label>{zh ? zhText(locale, '費率') : 'Rate'}</Label><div className="n mt-1">{rate(item.rate)}</div></div><div><Label>{zh ? '年化' : 'Annualised'}</Label><div className="n mt-1">{pct(item.annualized, 2)}</div></div><div><Label>{zh ? zhText(locale, '週期') : 'Interval'}</Label><div className="n mt-1">{item.interval ?? DASH}h</div></div><div><Label>{zh ? zhText(locale, '下次結算') : 'Next time'}</Label><div className="n mt-1">{fundingTime(item.next)}</div></div></div></div>)}{selectedRows.length === 0 ? <div className="p-6 text-center text-[10.5px] text-ink-3">{zh ? zhText(locale, '選取資產以檢視交易所費率。') : 'Select an asset to inspect venue rates.'}</div> : null}</aside>
    </div>
  </AppShell>
}
