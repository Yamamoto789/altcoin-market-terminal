import { useEffect, useRef, useState } from 'react'
import { usePollingSnapshot } from '@/data/hooks'
import { useDataSource, useRepository } from '@/data/repository'
import type { BookLevel, OrderSides, RecordedFrame, RecordedOrders, RecordingRange, ReplayCursor } from '@/data/terminal-types'
import { useI18n } from '@/i18n'
import { Badge, Panel } from '@/components/primitives'
import { DepthLadder } from '@/components/VenueBookPanel'
import { bookSpread, DASH, snapshotStamp } from '@/design/format'
import { scrollRegion } from '@/lib/focus'

function useLabel() {
  const { locale } = useI18n()
  return (en: string, tw: string, cn: string) => locale === 'en' ? en : locale === 'zh-CN' ? cn : tw
}

const controls = 'book-controls flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-rule-2 px-4 py-2 text-[11px]'
const field = 'cursor-pointer border border-rule-2 bg-panel-2 px-2 py-1 text-ink-hi disabled:cursor-default disabled:opacity-40'
const empty = 'm-auto p-8 text-sm text-ink-3'
const fmt = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 12 })
const bitfinexLabels: Record<string, string> = {
  'tBTCF0:USTF0': 'BTC/USDT PERP', 'tETHF0:USTF0': 'ETH/USDT PERP',
  tBTCUSD: 'BTC/USD SPOT', tETHUSD: 'ETH/USD SPOT',
}
const utcInput = (at: number) => new Date(at).toISOString().slice(0, -1)
const stamp = (at: number) => utcInput(at).replace('T', ' ')

export function OrderPanel() {
  const repo = useRepository(), label = useLabel()
  const direct = useDataSource() === 'public'
  const [symbol, select] = useState('')
  const result = usePollingSnapshot(repo.getL3Book ? () => repo.getL3Book!(symbol) : undefined, 'orders/' + symbol, 1000)
  const book = result.data?.book
  const [expired, expire] = useState(0)
  const computed = result.snapshot?.computedAt, until = book?.expiresAt
  const sources = result.data?.sources
  useEffect(() => {
    if (!computed) return
    const deadlines = new Set(sources?.filter(s => s.state === 'LIVE').map(s => s.expiresAt))
    if (book?.orders) deadlines.add(until)
    const timers = [...deadlines].map(at => at && window.setTimeout(() => expire(at), Math.max(0, at - computed)))
    return () => timers.forEach(timer => clearTimeout(timer))
  }, [until, computed, book, sources])
  const state = result.error ? 'OFFLINE' : result.loading ? 'SYNCING' : !book ? 'DISABLED'
    : result.snapshot?.stale || (until && expired >= until && book.orders) ? 'STALE' : book.state
  const orders = state === 'LIVE' ? book?.orders : null
  const node = book?.source === 'L4_NODE'
  const source = node ? 'l4Book' : book?.source === 'MBO_BRIDGE' ? label('External MBO', '外部逐單行情', '外部逐单行情') : 'R0'
  const disconnected = label('Disconnected', '未連線', '未连接')
  const unavailable = book?.error === 'NEEDS_NODE'
    ? label('Connect an order book node. The public socket provides L2 only.', '需接入逐單節點。公開行情僅提供 L2。', '需接入逐单节点。公开行情仅提供 L2。')
    : book?.error === 'NEEDS_PROVIDER'
      ? label('An authorized order feed is required. Public depth has no order IDs.', '需接入授權逐單行情。公開深度沒有委託 ID。', '需接入授权逐单行情。公开深度没有委托 ID。')
      : book?.error === 'INVALID_CONFIG' ? label('Check the market and server URL.', '請檢查市場與伺服器設定。', '请检查市场与服务器设置。') : null
  const title = label('L3 Orders', 'L3 逐筆委託', 'L3 逐笔委托')
  return <Panel title={title} className="flex-1" right={<Badge variant={orders ? 'q-fresh' : 'b-warn'}>{state === 'DISCONNECTED' ? disconnected : state}</Badge>}>
    {!direct && !!sources?.length && <div className={controls}>
      {sources.map(s => {
        const status = result.error || s.state === 'DISCONNECTED' ? disconnected
          : s.state === 'LIVE' && (result.snapshot?.stale || (s.expiresAt && expired >= s.expiresAt)) ? 'STALE' : s.state
        return <button key={s.symbol} className={field + ' aria-pressed:border-current'}
          aria-pressed={s.symbol === book?.symbol} onClick={() => select(s.symbol)}>
          {s.venue} · {s.market} <span className={status === 'LIVE' ? 'text-emerald-400' : 'text-ink-3'}>{status}</span>
        </button>
      })}
    </div>}
    <div className={controls}>
      {book && <b>{book.venue} · {source}</b>}
      {(direct || !sources || sources.length > 5 || sources.length !== result.data?.symbols.length) && <select className={field} value={book?.symbol ?? symbol} aria-label={label('Market', '市場', '市场')} onChange={e => select(e.target.value)}>
        {result.data?.symbols.map(s => <option key={s} value={s}>{s.startsWith('t') ? 'Bitfinex · ' + (bitfinexLabels[s] ?? s) : s.replace(':', ' · ') + (direct ? ' · ' + disconnected : '')}</option>)}
      </select>}
      {!unavailable && book && <>
        <span>{book.engine} · {node ? label('Block', '區塊', '区块') : label('Sequence', '序號', '序号')} {book.sequence ?? DASH}</span>
        {book.venue === 'BITFINEX' && <span>CRC32 × {book.checks}</span>}
        <span>{label('Resets', '重置次數', '重置次数')} {book.resets}</span>
        <span className="ml-auto">{snapshotStamp(book.updatedAt)} · 1s</span>
      </>}
    </div>
    {!unavailable && <div className={controls}>{node
      ? label('Up to 100 orders per side at block close. Inactive blocks may be omitted.', '每側最多 100 筆，按區塊結束時的狀態顯示。無變動區塊可能略過。', '每侧最多 100 笔，按区块结束时的状态显示。无变动区块可能略过。')
      : label('Up to 100 orders per side. Same-price order follows local observation. Exchange queue position is unknown.',
      '每側最多 100 筆。同價按本機觀測順序顯示，無法確認交易所排隊名次。', '每侧最多 100 笔。同价按本机观测顺序显示，无法确认交易所排队名次。')}</div>}
    {!orders ? <div className={empty} role="status">{unavailable ?? book?.error ?? state}
      {!direct && unavailable && book && <code className="mt-2 block text-center">{node ? 'HYPERLIQUID_L4_WS_URL' : book.venue + '_MBO_WS_URL'}</code>}
    </div>
      : <OrderLadder title={title} orders={orders} />}
  </Panel>
}

function OrderLadder({ title, orders, highlight }: { title: string; orders: OrderSides; highlight?: string }) {
  const label = useLabel()
  const size = label('Size', '數量', '数量')
  return <div className="min-h-0 flex-1 overflow-auto" {...scrollRegion(title)}>
        <table className="rt order-ladder w-full min-w-[820px] table-fixed" aria-label={title}>
          <thead className="sticky top-0 z-10 bg-panel"><tr>
            {['ID', size, label('Bid', '買價', '买价'), label('Ask', '賣價', '卖价'), size, 'ID'].map((h, i) => <th key={i}>{h}</th>)}
          </tr></thead>
          <tbody>{Array.from({ length: Math.max(orders.bids.length, orders.asks.length) }, (_, i) => {
            const bid = orders.bids[i], ask = orders.asks[i]
            return <tr className="n" key={i}>
              <td className={bid && bid.id === highlight ? 'bg-emerald-500/20 text-emerald-400' : undefined} title={bid?.id}>{bid?.id ?? DASH}</td><td>{bid ? fmt.format(bid.quantity) : DASH}</td>
              <td className="border-r border-rule-2 text-emerald-400">{bid ? fmt.format(bid.price) : DASH}</td>
              <td className="text-rose-400">{ask ? fmt.format(ask.price) : DASH}</td>
              <td>{ask ? fmt.format(ask.quantity) : DASH}</td><td className={ask && ask.id === highlight ? 'bg-rose-500/20 text-rose-400' : undefined} title={ask?.id}>{ask?.id ?? DASH}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
}

function OrderChange({ frame }: { frame: RecordedOrders }) {
  const label = useLabel()
  const order = frame.change
  if (!order) return frame.kind === 'snapshot' ? <span>{label('Snapshot', '快照', '快照')}</span> : null
  return <span className={order.side === 'bid' ? 'text-emerald-400' : 'text-rose-400'}>
    {order.side === 'bid' ? label('Bid', '買單', '买单') : label('Ask', '賣單', '卖单')}
    {' · ID '}{order.id}{' · '}
    {order.quantity === 0 ? label('Removed', '已移除', '已移除') : fmt.format(order.quantity) + ' @ ' + fmt.format(order.price)}
  </span>
}

const hasBook = (frame: RecordedFrame) => 'orders' in frame ? !!frame.orders : !!frame.depth

export function ReplayPanel({ level }: { level: BookLevel }) {
  const repo = useRepository(), label = useLabel()
  const direct = useDataSource() === 'public'
  const [selection, select] = useState('')
  const [revision, refresh] = useState(0)
  const history = usePollingSnapshot(repo.getBookHistory ? () => repo.getBookHistory!(level) : undefined, 'history/' + level + '/' + revision, 5000)
  const ranges = history.data?.instruments ?? []
  const range = ranges.find(item => item.id === selection) ?? (!selection ? ranges[0] : undefined)
  const title = level + ' ' + label('Replay', '回放', '回放')
  const state = history.error ? 'OFFLINE' : history.data?.state ?? 'SYNCING'
  return <Panel title={title} className="flex-1" right={!direct && <Badge variant={state === 'RECORDING' ? 'q-fresh' : 'b-warn'}>{state}</Badge>}>
    <div className={controls}>
      {level === 'L3' && range && <b>{range.unit} · {range.unit === 'BITFINEX' ? 'R0' : range.unit === 'HYPERLIQUID' ? 'l4Book' : 'MBO'}</b>}
      <select className={field} aria-label={level === 'L3' ? label('Market', '市場', '市场') : label('Instrument', '合約', '合约')} value={range?.id ?? ''} onChange={e => select(e.target.value)}>
        {!range && <option disabled value="">{DASH}</option>}
        {ranges.map(r => <option key={r.id} value={r.id}>{bitfinexLabels[r.id] ?? r.id}</option>)}
      </select>
      <span>{label('Archive limit', '錄製容量上限', '录制容量上限')} {history.data?.maxMiB ?? DASH} MiB</span>
      <button className={field} onClick={() => refresh(v => v + 1)}>{label('Reload window', '重新載入時段', '重新加载时段')}</button>
      <span className="ml-auto">{label('Historical only · UTC', '歷史資料 · UTC', '历史数据 · UTC')}</span>
    </div>
    {range ? <Player key={range.id + '/' + revision} range={range} level={level} />
      : <div className={empty} role="status">{label('No retained frames', '尚無可回放的資料', '暂无可回放的数据')}{!direct && ' · ' + state}</div>}
  </Panel>
}

// Pin the window for the session. Background recording must never move a
// paused cursor or make the player drift into a different instrument.
function Player({ range, level }: { range: RecordingRange; level: BookLevel }) {
  const repo = useRepository(), label = useLabel()
  const [windowRange] = useState(range)
  const { id, first, last, firstId, lastId, unit } = windowRange
  const [page, change] = useState<{ cursor: ReplayCursor; carry?: RecordedFrame }>({ cursor: { end: lastId } })
  const [index, move] = useState<number | 'last' | 'carry'>(0)
  const clock = useRef<{ speed: number; origin: number } | null>(null)
  const [speed, rate] = useState(1)
  const [playing, play] = useState(false)
  const result = usePollingSnapshot(repo.getReplay ? () => repo.getReplay!(id, page.cursor, level) : undefined,
    'replay/' + level + '/' + id + '/' + JSON.stringify(page.cursor), 0)
  const frames = result.data?.frames
  const pos = index === 'carry' ? -1 : index === 'last' ? (frames?.length ?? 0) - 1 : index
  const frame = pos < 0 ? page.carry : frames?.[pos]
  const next = frames?.[pos + 1]
  const finished = frame?.id === lastId
  const loadingNext = index === 'carry' && !frames
  const expired = !!frame && range.firstId > frame.id
  const running = playing && !finished && !expired && !result.error
  useEffect(() => {
    if (!running) { clock.current = null; return }
    if (!frame || !frames || (!next && pos < 0)) return
    // Do not make playback wait through an offline interval. Show the gap
    // before starting a fresh playback clock at the next valid snapshot.
    if (next && !hasBook(frame)) {
      clock.current = null
      const timer = window.setTimeout(() => move(pos + 1), 600)
      return () => clearTimeout(timer)
    }
    // Keep a single playback clock across network pages and slow renders.
    // Coalesce overdue display frames, stopping at every explicit data gap.
    if (clock.current?.speed !== speed) {
      const at = pos === 0 ? page.cursor.at ?? frame.at : frame.at
      clock.current = { speed, origin: performance.now() - at / speed }
    }
    const origin = clock.current.origin
    const timer = window.setTimeout(() => {
      if (!next) {
        change({ cursor: { after: frame.id, end: lastId }, carry: frame })
        move('carry')
        return
      }
      const target = (performance.now() - origin) * speed
      let i = pos + 1
      while (hasBook(frames[i]) && frames[i + 1]?.at <= target) i++
      move(i)
    }, next ? Math.max(0, origin + next.at / speed - performance.now()) : 0)
    return () => clearTimeout(timer)
  }, [running, frame, next, frames, pos, speed, lastId, page.cursor.at])

  function step(direction: number) {
    if (!frame || !frames) return
    play(false)
    if (frames[pos + direction]) move(pos + direction)
    else {
      change({ cursor: { end: lastId, ...(direction > 0 ? { after: frame.id } : { before: frame.id }) } })
      move(direction > 0 ? 0 : 'last')
    }
  }

  const seek = (at: number) => {
    play(false)
    change({ cursor: { end: lastId, at } })
    move(0)
  }
  const position = pos === 0 && page.cursor.at !== undefined ? page.cursor.at : frame?.at ?? first
  const orderFrame = frame && 'orders' in frame ? frame : null
  const depth = frame && 'depth' in frame ? frame.depth : null
  const orders = orderFrame?.orders
  const book = orders ?? depth
  const unavailable = expired || result.error || (!result.loading && !frame)
  return <>
    <div className={controls + ' book-player'}>
      <button className={field} disabled={!frame || loadingNext || expired || frame.id === firstId} onClick={() => step(-1)}>{label('Previous', '上一筆', '上一笔')}</button>
      <button className={field} disabled={!frame || expired || !!result.error} onClick={() => {
        if (finished) { change({ cursor: { end: lastId } }); move(0) }
        play(!running)
      }}>{running ? label('Pause', '暫停', '暂停') : label('Play', '播放', '播放')}</button>
      <button className={field} disabled={!frame || loadingNext || expired || finished} onClick={() => step(1)}>{label('Next', '下一筆', '下一笔')}</button>
      <select className={field} aria-label={label('Speed', '速度', '速度')} value={speed} onChange={e => rate(Number(e.target.value))}>
        {[0.25, 0.5, 1, 2, 4, 16].map(s => <option key={s} value={s}>{s}×</option>)}
      </select>
      <span className="book-bound">{stamp(first)}</span>
      <input type="range" className="min-w-40 flex-1" min={first} max={last} step={1} value={position}
        aria-label={label('Seek', '跳轉時間', '跳转时间')} onChange={e => seek(Number(e.target.value))} />
      <span className="book-bound">{stamp(last)}</span>
    </div>
    <div className={controls}>
      <form className="book-seek flex items-center gap-2" onSubmit={event => {
        event.preventDefault()
        const value = new FormData(event.currentTarget).get('utc')
        const target = Date.parse(String(value) + 'Z')
        if (target >= first && target <= last) seek(target)
      }}>
        <label>UTC <input className={field} type="datetime-local" name="utc" step="0.001" required
          min={utcInput(first)} max={utcInput(last)} defaultValue={utcInput(first)} /></label>
        <button type="submit" className={field}>{label('Go', '跳轉', '跳转')}</button>
      </form>
      <b>{frame ? stamp(frame.at) : DASH}</b>
      <span>#{frame?.id ?? DASH} {level === 'L2' && '· ' + unit}</span>
      <span>{level === 'L3' && unit === 'HYPERLIQUID' ? label('Block', '區塊', '区块') : label('Sequence', '序號', '序号')} {orderFrame?.sequence ?? depth?.sequence ?? DASH}</span>
      {depth && <span>{label('Source UTC', '來源時間 UTC', '来源时间 UTC')} {stamp(depth.knownAt)}</span>}
      {orderFrame && <OrderChange frame={orderFrame} />}
      {book && <span>{label('Spread', '價差', '价差')} {bookSpread(book.asks[0].price, book.bids[0].price)}</span>}
    </div>
    {unavailable || !book ? <div className={empty} role="status">
      {unavailable ? label('Reload history to resume', '請重新載入時段', '请重新加载时段')
        : result.loading ? DASH : label('Data gap', '資料中斷', '数据中断')}
    </div> : orders ? <OrderLadder title={label('Recorded L3', '歷史 L3', '历史 L3')} orders={orders} highlight={orderFrame?.change?.id} />
      : depth && <DepthLadder name={label('Recorded L2', '歷史 L2', '历史 L2')} depth={depth} />}
  </>
}
