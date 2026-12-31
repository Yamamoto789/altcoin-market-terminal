import { useState } from 'react'
import { FibResearch } from './FibResearch'
import { zhText } from '@/i18n/labels'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Label, Panel } from '@/components/primitives'
import { EmptyRow, EmptyText, SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot, type AsyncResult } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, pct, snapshotStamp, utcFull } from '@/design/format'
import { regimeClass, regimeLabel } from '@/design/state'
import { enumLabel } from '@/i18n/display'
import type { MarketEvent } from '@contracts/types'

/** The table below as one card per event, for screens too narrow for ten columns. */
function EventCards({ events, result, empty }: { events: MarketEvent[]; result: AsyncResult<unknown>; empty: string }) {
  const navigate = useNavigate()
  const { locale, tr } = useI18n()
  const label = (text: string, english: string) => (locale !== 'en' ? zhText(locale, text) : english)
  if (!events.length) return <p className="hidden px-4 py-10 text-center text-[13px] text-ink-3 compact:block"><EmptyText result={result} empty={empty} /></p>
  return (
    <ul className="hidden compact:block">
      {events.map((event) => (
        <li key={event.id} className="flex flex-col gap-3 border-b border-rule-2 px-3 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="n mr-auto text-[14px] font-medium text-ink-hi">{event.id}</h3>
            <Badge variant={event.status === 'ACTIVE' ? 'b-rot' : 'b-none'}>{event.closeReason === 'HISTORY_LIMIT' ? label('已過期', 'Expired') : enumLabel(event.status, locale)}</Badge>
            <Badge variant={regimeClass(event.regime)}>{tr(regimeLabel(event.regime))}</Badge>
          </div>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
            {[
              [label('開始 (UTC)', 'Started (UTC)'), utcFull(event.startedAt)],
              [label('偵測 (UTC)', 'Detected (UTC)'), utcFull(event.eventDetectedAt)],
              [label('結束 (UTC)', 'Closed (UTC)'), utcFull(event.closedAt)],
              [label('標的', 'Universe'), event.universeSize],
              [label('跌幅中位數', 'Median DD'), pct(event.medianDrawdownPct, 1)],
              [label('收復率中位數', 'Median Rec'), pct(event.medianRecoveryPct)],
            ].map(([key, value]) => (
              <div key={key} className="min-w-0">
                <dt><Label>{key}</Label></dt>
                <dd className="n mt-1 text-[13px] text-ink">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex gap-2">
            {[['rotation', label('輪動', 'Rotation')], ['map', label('地圖', 'Map')]].map(([page, name]) => (
              <button key={page} type="button" className="btn flex-1" aria-label={`${name} ${event.id}`} onClick={() => navigate(`/${page}?event=${encodeURIComponent(event.id)}`)}>{name}</button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  )
}

export default function EventArchivePage() {
  const repo = useRepository()
  const [research, setResearch] = useState(false)
  const direct = Boolean(repo.tape)
  const navigate = useNavigate()
  const { locale, tr } = useI18n()
  const result = usePollingSnapshot(() => repo.listEvents(100), 'event-archive', 60_000)
  const events = result.data ?? []
  const zh = locale !== 'en'
  const empty = direct ? (zh ? zhText(locale, '近期未偵測到符合條件的事件。') : 'No event available in the current sample.') : zh ? zhText(locale, '尚無保存事件。') : 'No stored events.'
  const count = (value: number) => (result.data ? String(value) : DASH)

  return (
    <AppShell
      module={zh ? zhText(locale, '事件歷史') : 'Event History'}
      keys={[]}
      status={[
        { key: direct ? (zh ? '近期事件' : 'Recent events') : zh ? '已保存事件' : 'Stored events', value: count(events.length) },
        { key: zh ? zhText(locale, '進行中') : 'Active', value: count(events.filter((event) => event.status === 'ACTIVE').length) },
        { key: zh ? zhText(locale, '已結束') : 'Closed', value: count(events.filter((event) => event.status === 'CLOSED').length) },
        { key: zh ? zhText(locale, '上次計算') : 'Last calc', value: snapshotStamp(result.snapshot?.computedAt) },
      ]}
    >
      <SnapshotNotice title={zh ? zhText(locale, '無法載入事件歷史') : 'Event history unavailable'} results={[result]} />
      <div className="flex shrink-0 gap-2 border-b border-rule-2 bg-panel px-3 py-2">
        <button className={research ? 'iv' : 'iv on'} aria-pressed={!research} onClick={() => setResearch(false)}>{zh ? '事件' : 'Events'}</button>
        <button className={research ? 'iv on text-amber' : 'iv'} aria-pressed={research} onClick={() => setResearch(true)}>{locale === 'en' ? 'Fib / R Backtest' : locale === 'zh-TW' ? 'Fib / R 統計與回測' : 'Fib / R 统计与回测'}</button>
      </div>
      {research ? <FibResearch events={events} /> : <Panel className="compact:shrink-0" title={direct ? (zh ? zhText(locale, '近期壓力事件') : 'Recent stress event') : zh ? zhText(locale, '保存的市場壓力事件') : 'Stored Market Stress Events'} note={direct ? (zh ? zhText(locale, '僅列出近 499 根已收盤 K 線中最近一次事件，重新整理後會重新計算') : 'Latest detection within 499 closed bars. No persistent archive.') : zh ? zhText(locale, '選擇已儲存的事件，查看當時的輪動排行與市場地圖') : 'Backend-persisted snapshots; open an event in Rotation or Market Map'}>
        <EventCards events={events} result={result} empty={empty} />
        <div className="m-hide min-h-0 flex-1 overflow-auto">
          <table className="rt w-full">
            <colgroup>{[128,76,124,122,122,122,64,80,86,168].map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
            <thead><tr>{(zh
              ? ['事件', zhText(locale, '狀態'), zhText(locale, '行情階段'), zhText(locale, '開始 (UTC)'), zhText(locale, '偵測 (UTC)'), zhText(locale, '結束 (UTC)'), zhText(locale, '標的'), zhText(locale, '跌幅中位數'), zhText(locale, '收復率中位數'), '操作']
              : ['Event', 'Status', 'Regime', 'Started (UTC)', 'Detected (UTC)', 'Closed (UTC)', 'Universe', 'Median DD', 'Median Rec', 'Actions']
            ).map((label, index) => <th key={label} className={index === 0 ? 'l' : undefined}>{label}</th>)}</tr></thead>
            <tbody>
              {events.map((event) => (
                <tr key={event.id}>
                  <td className="l text-ink-hi" title={event.id}>{event.id}</td>
                  <td><Badge variant={event.status === 'ACTIVE' ? 'b-rot' : 'b-none'}>{event.closeReason === 'HISTORY_LIMIT' ? (zh ? zhText(locale, '已過期') : 'Expired') : enumLabel(event.status, locale)}</Badge></td>
                  <td><Badge variant={regimeClass(event.regime)}>{tr(regimeLabel(event.regime))}</Badge></td>
                  <td className="n">{utcFull(event.startedAt)}</td>
                  <td className="n">{utcFull(event.eventDetectedAt)}</td>
                  <td className="n">{utcFull(event.closedAt)}</td>
                  <td className="n">{event.universeSize}</td>
                  <td className="n">{pct(event.medianDrawdownPct, 1)}</td>
                  <td className="n">{pct(event.medianRecoveryPct)}</td>
                  <td className="!py-[2px]"><div className="flex justify-end gap-1"><button className="btn !h-6" type="button" aria-label={`${zh ? zhText(locale, '輪動') : 'Rotation'} ${event.id}`} onClick={() => navigate(`/rotation?event=${encodeURIComponent(event.id)}`)}>{zh ? zhText(locale, '輪動') : 'Rotation'}</button><button className="btn !h-6" type="button" aria-label={`${zh ? zhText(locale, '地圖') : 'Map'} ${event.id}`} onClick={() => navigate(`/map?event=${encodeURIComponent(event.id)}`)}>{zh ? zhText(locale, '地圖') : 'Map'}</button></div></td>
                </tr>
              ))}
              {events.length === 0 ? <EmptyRow colSpan={10} result={result} empty={empty} /> : null}
            </tbody>
          </table>
        </div>
      </Panel>}
    </AppShell>
  )
}
