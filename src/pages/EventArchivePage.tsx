import { zhText } from '@/i18n/labels'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, Panel } from '@/components/primitives'
import { EmptyRow, SnapshotNotice } from '@/components/SnapshotNotice'
import { usePollingSnapshot } from '@/data/hooks'
import { useRepository } from '@/data/repository'
import { useI18n } from '@/i18n'
import { DASH, pct, snapshotStamp, utcFull } from '@/design/format'
import { regimeClass, regimeLabel } from '@/design/state'
import { enumLabel } from '@/i18n/display'

export default function EventArchivePage() {
  const repo = useRepository()
  const direct = Boolean(repo.tape)
  const navigate = useNavigate()
  const { locale, tr } = useI18n()
  const result = usePollingSnapshot(() => repo.listEvents(100), 'event-archive', 60_000)
  const events = result.data ?? []
  const zh = locale !== 'en'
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
      <Panel title={direct ? (zh ? zhText(locale, '近期壓力事件') : 'Recent stress event') : zh ? zhText(locale, '保存的市場壓力事件') : 'Stored Market Stress Events'} note={direct ? (zh ? zhText(locale, '僅列出近 499 根已收盤 K 線中最近一次事件，重新整理後會重新計算') : 'Latest detection within 499 closed bars. No persistent archive.') : zh ? zhText(locale, '選擇已儲存的事件，查看當時的輪動排行與市場地圖') : 'Backend-persisted snapshots; open an event in Rotation or Market Map'}>
        <div className="min-h-0 flex-1 overflow-auto">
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
              {events.length === 0 ? <EmptyRow colSpan={10} result={result} empty={direct ? (zh ? zhText(locale, '近期未偵測到符合條件的事件。') : 'No event available in the current sample.') : zh ? zhText(locale, '尚無保存事件。') : 'No stored events.'} /> : null}
            </tbody>
          </table>
        </div>
      </Panel>
    </AppShell>
  )
}
