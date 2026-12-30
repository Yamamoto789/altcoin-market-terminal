import { useEffect, useState } from 'react'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import type { DepthSideLevel, VenueBook } from '@/data/terminal-types'
import { useI18n } from '@/i18n'
import { Badge, Panel } from '@/components/primitives'
import { bookSpread, DASH, snapshotStamp } from '@/design/format'
import { scrollRegion } from '@/lib/focus'

const format = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 12 })
function cumulative(side: DepthSideLevel[]) {
  let total = 0
  return side.map(level => ({ ...level, total: total += level.quantity }))
}

export function VenueBookPanel() {
  const repo = useRepository()
  const { locale } = useI18n()
  const label = (en: string, tw: string, cn: string) => locale === 'en' ? en : locale === 'zh-CN' ? cn : tw
  const [instrument, setInstrument] = useState('')
  const result = usePollingSnapshot(repo.getVenueBook ? () => repo.getVenueBook!(instrument) : undefined, 'l2/' + instrument, 1000)
  const data = result.data
  const selected = data?.instruments.find(item => item.id === data.selected)
  const status = data?.l2
  const name = label('L2 Order Book', 'L2 訂單簿', 'L2 订单簿')
  // Hide a frozen response even if the next poll hangs. Measure elapsed browser
  // time relative to the API clock rather than comparing two machine clocks.
  const [expired, setExpired] = useState<number>()
  const stamp = result.snapshot?.computedAt
  const validUntil = data?.depth && data.depth.knownAt + (status?.staleAfterMs ?? 90_000)
  useEffect(() => {
    if (!validUntil || !stamp) return
    const timer = window.setTimeout(() => setExpired(stamp), Math.max(0, validUntil - stamp))
    return () => window.clearTimeout(timer)
  }, [validUntil, stamp])
  const stale = result.snapshot?.stale || (stamp && expired === stamp) || (validUntil && stamp && validUntil <= stamp)
  const depth = result.error || stale ? null : data?.depth
  const state = result.error ? 'OFFLINE' : stale ? 'STALE' : status?.state ?? (depth ? 'REST' : 'WAITING')
  const spread = depth ? bookSpread(depth.asks[0].price, depth.bids[0].price) : DASH
  return <Panel title={name} className="flex-1" right={<Badge variant={state === 'LIVE' ? 'q-fresh' : 'b-warn'}>{state}</Badge>}>
    <div className="book-controls flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-rule-2 px-4 py-3 text-[11px]">
      <select aria-label={label('Instrument', '合約', '合约')} className="border border-rule-2 bg-panel-2 px-2 py-1 text-ink-hi"
        value={data?.selected ?? instrument} onChange={event => setInstrument(event.target.value)}>
        {data?.instruments.map(item => <option key={item.id} value={item.id}>{item.venue} · {item.symbol}</option>)}
      </select>
      <span>{label('Spread', '價差', '价差')} <b className="n text-ink-hi">{spread}</b></span>
      <span>{label('Unit', '單位', '单位')} {selected?.unit ?? DASH}</span>
      <span>{status?.source ?? (data ? 'REST' : DASH)} · {status?.engine ?? DASH}</span>
      <span>{label('Sequence', '序號', '序号')} {depth?.sequence ?? DASH}</span>
      <span>{label('Resets', '重置次數', '重置次数')} {status?.resets ?? DASH}</span>
      <span className="ml-auto">{snapshotStamp(depth?.knownAt)} · 1s</span>
    </div>
    {!depth ? <div className="m-auto p-8 text-sm text-ink-3" role="status">
      {label('Depth unavailable', '深度暫不可用', '深度暂不可用')} · {status?.error ?? state}
    </div> : <DepthLadder name={name} depth={depth} />}
  </Panel>
}

export function DepthLadder({ name, depth }: { name: string; depth: NonNullable<VenueBook['depth']> }) {
  const { locale } = useI18n()
  const label = (en: string, tw: string, cn: string) => locale === 'en' ? en : locale === 'zh-CN' ? cn : tw
  const bids = cumulative(depth?.bids ?? []), asks = cumulative(depth?.asks ?? [])
  const scale = Math.max(bids.at(-1)?.total ?? 0, asks.at(-1)?.total ?? 0, Number.EPSILON)
  const size = label('Size', '數量', '数量'), sum = label('Cumulative', '累計', '累计')
  const headers = [sum, size, label('Bid', '買價', '买价'), label('Ask', '賣價', '卖价'), size, sum]
  return <div className="min-h-0 flex-1 overflow-auto" {...scrollRegion(name)}>
      <table className="rt depth-ladder w-full table-fixed" aria-label={name}>
        <thead className="sticky top-0 z-10 bg-panel"><tr>{headers.map((title, i) => <th key={i}>{title}</th>)}</tr></thead>
        <tbody>{Array.from({ length: Math.max(bids.length, asks.length) }, (_, index) => {
          const bid = bids[index], ask = asks[index]
          return <tr className="n" key={index}>
            <td>{bid ? format.format(bid.total) : DASH}</td><td>{bid ? format.format(bid.quantity) : DASH}</td>
            <td className="border-r border-rule-2 text-emerald-400" style={{ backgroundImage: 'linear-gradient(to left, #10b98130 ' + (bid?.total ?? 0) / scale * 100 + '%, transparent 0)' }}>{bid ? format.format(bid.price) : DASH}</td>
            <td className="text-rose-400" style={{ backgroundImage: 'linear-gradient(to right, #f43f5e30 ' + (ask?.total ?? 0) / scale * 100 + '%, transparent 0)' }}>{ask ? format.format(ask.price) : DASH}</td>
            <td>{ask ? format.format(ask.quantity) : DASH}</td><td>{ask ? format.format(ask.total) : DASH}</td>
          </tr>
        })}</tbody>
      </table>
    </div>
}
