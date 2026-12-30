import { useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { OrderPanel, ReplayPanel } from '@/components/BookHistory'
import { VenueBookPanel } from '@/components/VenueBookPanel'
import { AppShell } from '@/components/shell/AppShell'
import { RepositoryProvider, useRepository } from '@/data/repository'
import { bookMethods, captureStatus, openBooks, toggleCapture } from '@/data/public-books'
import { useI18n } from '@/i18n'
import './books.css'

const modes = ['l2', 'l3', 'l2-replay', 'l3-replay']
export default function PublicBooksPage() {
  const base = useRepository()
  const repository = useMemo(() => ({ ...base, ...bookMethods }), [base])
  const { locale } = useI18n()
  const txt = (en: string, tw: string, cn: string) => locale === 'en' ? en : locale === 'zh-TW' ? tw : cn
  const [params, setParams] = useSearchParams()
  const mode = params.get('view') ?? 'l2'
  const selected = Math.max(0, modes.indexOf(mode))
  const [state, update] = useState(captureStatus)
  const tabs = [txt('L2 Depth', 'L2 深度', 'L2 深度'), txt('L3 Orders', 'L3 逐單', 'L3 逐单'),
    txt('L2 Replay', 'L2 回放', 'L2 回放'), txt('L3 Replay', 'L3 回放', 'L3 回放')]
  useEffect(() => {
    const stop = openBooks()
    const timer = setInterval(() => update(captureStatus()), 1000)
    return () => { clearInterval(timer); stop() }
  }, [])
  const recording = state.active && state.recording
  return <AppShell ownFeed module={txt('Order Books', '訂單簿', '订单簿')} keys={[]} status={[]}>
    <RepositoryProvider repository={repository} source="public">
      <section className="public-books">
        <div className="book-tabs">
          {tabs.map((tab, i) => <button key={i} aria-pressed={i === selected} onClick={() => setParams({ view: modes[i] })}>{tab}</button>)}
        </div>
        <div className="book-capture">
          <b className={recording ? 'text-emerald-400' : 'text-ink-3'}>
            {recording ? txt('● Recording', '● 錄製中', '● 录制中') : txt('Paused', '已暫停', '已暂停')}
          </b>
          <span>{state.persistent ? txt('On this device', '保存在此裝置', '保存在此设备') : txt('Tab only', '僅本分頁', '仅本标签页')}</span>
          <button className="btn" onClick={() => update(toggleCapture())}>{state.recording
            ? txt('Pause recording', '暫停錄製', '暂停录制') : txt('Resume recording', '繼續錄製', '继续录制')}</button>
          <span>{txt('Selected L2 and L3 feeds · only while this page is visible', '僅在此頁可見時，記錄已選的 L2 和 L3 行情', '仅在此页可见时，记录已选的 L2 和 L3 行情')}</span>
        </div>
        {selected === 0 ? <VenueBookPanel /> : selected === 1 ? <OrderPanel />
          : <ReplayPanel key={mode} level={selected === 2 ? 'L2' : 'L3'} />}
      </section>
    </RepositoryProvider>
  </AppShell>
}
