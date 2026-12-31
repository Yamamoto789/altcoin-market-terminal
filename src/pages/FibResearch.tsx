import { useMemo, useState } from 'react'
import type { MarketEvent } from '@contracts/types'
import { useRepository } from '@/data/repository'
import { usePollingSnapshot } from '@/data/hooks'
import { useI18n } from '@/i18n'
import { DASH, pct, price, signedPct, utcFull } from '@/design/format'
import { BAR_MS, fibStudy, grid, parseFibBundle, partitions, type FibBundle } from '../../server/domain/fibReplay'
import { fibBreadth } from '../../server/domain/fibStats'

const percent = (n: number | null) => pct(n, 1)
const ratio = (n: number, d: number) => d ? `${n}/${d} · ${percent(100*n/d)}` : DASH

function Results({ columns, rows }: { columns: string[], rows: (string | number)[][] }) {
  return (
    <div className="max-h-[60dvh] max-w-full overflow-auto">
      <table className="rt n m-pin w-full table-auto whitespace-nowrap">
        <thead><tr>{columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>{rows.map((row,i) => <tr key={i}>{row.map((cell,j) =>
          <td key={j} className={j === 0 ? 'text-amber' : ''}>{cell}</td>)}</tr>)}</tbody>
      </table>
    </div>
  )
}

export function FibResearch({ events }: { events: MarketEvent[] }) {
  const repo = useRepository()
  const { locale } = useI18n()
  const l = (en: string, tw: string, cn: string) => locale === 'en' ? en : locale === 'zh-TW' ? tw : cn
  const [archive, setArchive] = useState<FibBundle | null>(null)
  const [error, setError] = useState(false)
  const [selected, setSelected] = useState('')
  const [hours, setHours] = useState(4)
  const [cost, setCost] = useState(10)
  const [sector, setSector] = useState('')
  const [sample, setSample] = useState<'train'|'test'>('test')
  const [tab, setTab] = useState(0)
  const id = selected || events[0]?.id
  const result = usePollingSnapshot(repo.getFibEvent && id ? () => repo.getFibEvent!(id) : undefined,
    'fib:' + id, 60_000, !archive && !!id && !!repo.getFibEvent)
  const split = useMemo(() => archive && partitions(archive.events, archive.splitAt, hours), [archive, hours])
  const cohort = useMemo(() => split ? split[sample] : result.data ? [result.data] : [], [split, sample, result.data])
  const all = useMemo(() => cohort.flatMap(e => e.paths), [cohort])
  const paths = useMemo(() => all.filter(p => !sector || p.sector === sector), [all, sector])
  const study = useMemo(() => fibStudy(paths, hours, cost), [paths, hours, cost])
  const { stats, trades, strategies } = study
  const at = result.snapshot?.computedAt
  const latest = !archive && at ? paths.filter(p => p.knownAt + (p.closes.length - 1)*BAR_MS === at) : []
  const breadth = archive ? study.breadth : fibBreadth(latest)
  const tabs = [l('Levels','價位統計','价位统计'), l('Transitions','條件機率','条件概率'), l('Backtest','回測比較','回测比较'), l('Trades','交易明細','交易明细')]
  const level = l('Level','價位','价位')
  const control = 'n min-w-0 max-w-full border border-rule-2 bg-panel px-2 py-1 text-ink-hi compact:min-h-10 compact:text-base'
  const label = 'flex min-w-0 flex-col gap-1 text-ink-2'
  const read = async (file: File) => {
    try {
      if (file.size > 32 * 1024 * 1024) throw new Error('size')
      const data = parseFibBundle(await file.text())
      setArchive(data)
      setHours(data.hours ?? 24)
      setCost(data.costBps ?? 10)
      setSector('')
      setSample('test')
      setError(false)
    } catch { setError(true) }
  }
  return (
    <section data-fib-study className="min-w-0 shrink-0 border-b border-rule-2 bg-panel px-3 py-3 text-xs compact:text-[13px]">
      <div className="flex flex-wrap items-end gap-3">
        {archive ? <>
          <label className={label}>{l('Split','分組','分组')} · {utcFull(archive.splitAt)} UTC
            <select className={control} value={sample} onChange={e => { setSample(e.target.value as 'train'|'test'); setSector('') }}>
              <option value="train">{l('Development','樣本內','样本内')} ({split?.train.length})</option>
              <option value="test">{l('Holdout','樣本外','样本外')} ({split?.test.length})</option>
            </select>
          </label>
          <button className="btn" onClick={() => { setArchive(null); setSector(''); setError(false) }}>{l('Return to events','返回事件','返回事件')}</button>
        </> : <label className={label}>{l('Event','事件','事件')}
          <select className={control} value={id ?? ''} onChange={e => { setSelected(e.target.value); setSector('') }}>
            {!events.length && <option value="">{DASH}</option>}
            {events.map(e => <option key={e.id} value={e.id}>{e.id}</option>)}
          </select>
        </label>}
        <label className={label}>{l('Sector','板塊','板块')}
          <select className={control} value={sector} onChange={e => setSector(e.target.value)}>
            <option value="">{l('All','全部','全部')}</option>
            {[...new Set(all.map(p => p.sector))].sort().map(s => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className={label}>{l('Window','觀察窗','观察窗')}
          <select className={control} value={hours} onChange={e => setHours(Number(e.target.value))}>
            {[...new Set([1,4,6,12,24,48,72,168,hours])].sort((a,b) => a-b).map(h => <option key={h} value={h}>{h}h</option>)}
          </select>
        </label>
        <label className={label}>{l('Cost / side','單邊成本','单边成本')}
          <select className={control} value={cost} onChange={e => setCost(Number(e.target.value))}>
            {[...new Set([0,5,10,20,50,cost])].sort((a,b) => a-b).map(n => <option key={n} value={n}>{n} bp</option>)}
          </select>
        </label>
        <label className={label}>{l('Local replay · paths.json','本機回放 · paths.json','本地回放 · paths.json')}
          <input type="file" accept=".json" className="w-48 max-w-full compact:text-base" onChange={e => {
            const file = e.target.files?.[0]
            if (file) void read(file)
            e.target.value = ''
          }} />
        </label>
      </div>
      {error && <p role="alert">{l('Invalid paths.json or over 32 MiB','檔案格式錯誤或超過 32 MiB','文件格式错误或超过 32 MiB')}</p>}
      {!archive && result.error && <p role="alert">{l('Event data unavailable','事件資料無法載入','事件数据无法载入')}</p>}
      <div className="my-3 space-y-1 leading-relaxed text-ink-2">
        {split ? <p>{l('Local file · overlapping / boundary events excluded','本機檔案 · 排除重疊／跨界事件','本地文件 · 排除重叠／跨界事件')} {split.overlaps.length} / {split.purged.length}</p>
          : <p>{l('Snapshot members only · descriptive, no holdout. Import paths.json for multi-event tests.','快照成分僅供回顧。匯入 paths.json 可做多事件樣本外回測。','快照成分仅供回顾。导入 paths.json 可做多事件样本外回测。')} {at && utcFull(at)+' UTC'}</p>}
        <p>{l('Eligible / requested','符合條件／原始樣本','符合条件／原始样本')} {all.length}/{cohort.reduce((n,e) => n+e.requested,0)} · {l('Complete / selected','完整／已選','完整／已选')} {stats.complete}/{stats.total} · {l('Incomplete','觀察不足','观察不足')} {stats.total-stats.complete}</p>
        <p>{l('Anchors freeze at first confirmation within 6h of detection. Fixed-window rates exclude incomplete paths.','偵測後 6 小時內首次符合條件即固定高低點。固定期間統計排除觀察不足的樣本。','检测后 6 小时内首次符合条件即固定高低点。固定期间统计排除观察不足的样本。')}</p>
      </div>
      {!paths.length ? <p className="py-3 text-amber">{!archive && id && result.loading ? l('Loading…','載入中…','加载中…') :
        l('No eligible paths in this sample.','這組樣本沒有可用的價格路徑。','这组样本没有可用的价格路径。')}</p> : <>
        <div className="mb-2 flex flex-wrap gap-1">{tabs.map((name,i) =>
          <button key={name} className={tab === i ? 'iv on text-amber' : 'iv'} aria-pressed={tab === i} onClick={() => setTab(i)}>{name}</button>)}</div>
        {tab === 0 && <Results columns={[level, archive ? l('At end','期末站上','期末站上') : l('Latest','最新站上','最新站上'), l('Reached','曾達標','曾达标'), l('At freeze','確認時已達','确认时已达'),l('Median h','首次中位 h','首次中位 h'),l('Lost / reached','跌回／達標','跌回／达标'),l('Reclaim / lost','再收復／跌回','再收复／跌回')]}
          rows={stats.levels.map((s,i) => [grid(s.pct)+' '+s.pct+'%',ratio(breadth[i].above,archive ? stats.complete : latest.length),ratio(s.reached,stats.complete),s.reachedAtKnown,s.medianHours ?? DASH,ratio(s.lost,s.reached),ratio(s.reclaimed,s.lost)])} />}
        {tab === 1 && <Results columns={[level, l('Later hits / eligible','後續達標／符合條件','后续达标／符合条件'),l('Same bar excluded','排除同根跨越','排除同根跨越')]}
          rows={stats.transitions.map(t => [t.from+'% → '+t.to+'%',ratio(t.hits,t.eligible),t.sameBar])} />}
        {tab >= 2 && <p className="mb-2 text-ink-2">{l('One long per level at next open after first qualifying close. Exit at window end. Equal-event returns include idle cash at 0%. Funding excluded.','每層首次收盤達標後於下一根開盤做多一次，期末收盤退出。事件等權含未交易的現金，報酬記 0%。不含資金費。','每层首次收盘达标后于下一根开盘做多一次，期末收盘退出。事件等权含未交易的现金，收益记 0%。不含资金费。')}</p>}
        {tab === 2 && <Results columns={[level,l('Trades','筆數','笔数'),l('Win rate','勝率','胜率'),l('Mean net','每筆淨報酬','每笔净收益'),l('Equal event','事件等權','事件等权'),l('Mean close MAE','平均收盤逆向幅度','平均收盘逆向幅度')]}
          rows={strategies.map(s => [s.grid+' '+s.pct+'%',s.trades,percent(s.winPct),signedPct(s.meanNetPct,2),signedPct(s.equalEventPct,2),signedPct(s.meanAdverseClosePct,2)])} />}
        {tab === 2 && <>
          <h3 className="my-3 font-medium text-ink-hi">{l('Paired event returns · Fib minus R','同事件報酬差 · Fib 減 R','同事件收益差 · Fib 减 R')}</h3>
          <Results columns={['Fib','R',l('Mean Δ (pp)','平均差（百分點）','平均差（百分点）'),l('Fib wins / events','Fib 勝出／事件數','Fib 胜出／事件数'),l('Ties','持平','持平')]}
            rows={study.comparisons.map(c => [c.fib+'%', c.r+'%', c.meanSpreadPp?.toFixed(3) ?? DASH, ratio(c.wins,c.events), c.ties])} />
        </>}
        {tab === 3 && (trades.length ? <Results columns={[l('Symbol','標的','标的'),level,l('Entry UTC','進場 UTC','进场 UTC'),l('Entry','進場價','进场价'),l('Exit UTC','出場 UTC','出场 UTC'),l('Exit','出場價','出场价'),l('Net','淨報酬','净收益'),l('Event','事件','事件')]}
          rows={trades.map(t => [t.symbol,t.pct+'%',utcFull(t.entryAt),price(t.entry),utcFull(t.exitAt),price(t.exit),signedPct(t.netPct,2),t.eventId])} /> : <p>{l('No fills','無成交','无成交')}</p>)}
      </>}
    </section>
  )
}
