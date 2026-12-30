import { useState } from 'react'
import type { EvidenceSignal, MarketRegimeV2, PriceSignal, SupportingSignal } from '@contracts/regime'
import { DASH, pct, signedPct, snapshotStamp } from '@/design/format'
import { useI18n } from '@/i18n'

type Text = [string, string, string]
const labels: Record<PriceSignal | EvidenceSignal, Text> = {
  NEUTRAL: ['Neutral', '中性', '中性'],
  INSUFFICIENT_DATA: ['Insufficient data', '資料不足', '数据不足'],
  BROAD_SELLOFF: ['Broad selloff', '廣泛急跌', '广泛急跌'],
  IDIOSYNCRATIC_CRASH: ['Concentrated selloff', '局部急跌', '局部急跌'],
  RISK_ON: ['Broad strength', '普遍走強', '普遍走强'],
  RISK_OFF: ['Risk off', '風險偏好下降', '风险偏好下降'],
  BROAD_RECOVERY: ['Broad rebound', '普遍反彈', '普遍反弹'],
  BREAKOUT: ['High-volume breakout', '放量突破', '放量突破'],
  COMPRESSION: ['Range compression', '波幅收窄', '波幅收窄'],
  ALT_ROTATION: ['Alts leading BTC', '山寨幣領先 BTC', '山寨币领先 BTC'],
  SECTOR_ROTATION: ['Sector rotation', '板塊輪動', '板块轮动'],
  FOMO: ['Overheating', '放量過熱', '放量过热'],
  DELEVERAGING: ['Possible deleveraging', '疑似去槓桿', '疑似去杠杆'],
  LONG_LIQUIDATION_CASCADE: ['Long liquidation cluster', '多單集中清算', '多单集中清算'],
  SHORT_SQUEEZE: ['Possible short squeeze', '疑似軋空', '疑似轧空'],
  LEVERAGED_RALLY: ['Leveraged rally', '槓桿追漲', '杠杆追涨'],
  SPOT_LED_RALLY: ['Spot outperforming', '現貨領漲', '现货领涨'],
  LIQUIDITY_SHOCK: ['Liquidity shock', '流動性衝擊', '流动性冲击'],
  SHORT_COVERING: ['Possible short covering', '疑似空頭回補', '疑似空头回补'],
  RISK_REBUILD: ['Risk rebuilding', '風險重建', '风险重建'],
  FAILED_RECOVERY: ['Failed recovery', '反彈失敗', '反弹失败'],
}
const metric: Record<keyof SupportingSignal['metrics'], Text> = {
  pricePct: ['Price', '價格', '价格'], oiPct: ['OI', '持倉量', '持仓量'],
  fundingPct: ['Funding', '資金費率', '资金费率'], liquidationPct: ['Liq / volume', '清算額占比', '清算额占比'],
  depthPct: ['Depth', '深度', '深度'], spreadRatio: ['Spread', '價差', '价差'],
  spotPct: ['Spot', '現貨', '现货'], takerImbalance: ['Taker imbalance', '主動單失衡', '主动单失衡'],
}

export function MarketRegimePanel({ data, stale }: { data: MarketRegimeV2; stale: boolean }) {
  const { locale, tr } = useI18n()
  const text = (...values: Text) => values[locale === 'en' ? 0 : locale === 'zh-TW' ? 1 : 2]
  const [selected, select] = useState(1)
  const w = data.windows[selected]
  const e = data.evidence
  const title = text('Market regime', '市場狀態', '市场状态')
  return <section aria-label={title} data-regime-v2 className="shrink-0 border-b border-rule-2 bg-panel px-4 py-3 text-[12px] text-ink-2 compact:px-3">
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <h2 className="font-semibold text-ink-hi">{title} <span className="text-[#D1AB61]">V2</span></h2>
      <span className="n text-[11px]">{snapshotStamp(data.asOf)}</span>
      {stale && <strong className="text-[#D1AB61]">{text('Stale snapshot', '快照已過期', '快照已过期')}</strong>}
      <div className="grid grid-cols-4 gap-1 compact:order-last compact:w-full">
        {data.windows.map((item, i) => <button key={item.horizon} type="button" aria-pressed={selected === i} onClick={() => select(i)}
          className="flex items-center justify-center gap-2 border border-rule-2 px-3 py-1.5 aria-pressed:border-[#AD904F] aria-pressed:bg-[#231F18] aria-pressed:text-ink-hi compact:min-h-11 compact:flex-col compact:gap-0.5 compact:px-1">
          {item.horizon}<span className="n">{signedPct(item.medianPct, 2)}</span>
        </button>)}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 font-semibold text-ink-hi compact:w-full">
        {w.signals.map(signal => <span key={signal}>{text(...labels[signal])}{signal === 'SECTOR_ROTATION' && w.leadingSector && ' · ' + tr(w.leadingSector)}</span>)}
      </div>
    </div>
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px]">
      <span>{w.horizon} · {text('Coverage', '覆蓋', '覆盖')} {w.eligible}/{data.total}</span>
      <span>{text('Advancing', '上漲占比', '上涨占比')} {pct(w.advancingPct)}</span>
      <span>{text('Selloff share', '急跌占比', '急跌占比')} {pct(w.selloffPct)}</span>
      <span>{text('Median threshold', '門檻中位數', '阈值中位数')} {pct(w.thresholdPct, 2)}</span>
      <span>{text('Volume', '成交額', '成交额')} {w.volumeRatio === null ? DASH : w.volumeRatio.toFixed(2) + '×'}</span>
      <span>{text('Min. prior windows', '最少基準期數', '最少基准期数')} {w.baselineWindows ?? DASH}</span>
      <span>BTC {signedPct(w.btcPct, 2)}</span>
    </div>
    {!e || stale || !(e.structureCount || e.bookCount || e.spotCount)
      ? <p className="mt-2 text-[11px]">{text('Price and volume only · No aligned OI, liquidation, spot or L2 evidence', '僅依價量判讀 · 無同步持倉、清算、現貨或 L2 證據', '仅依价量判断 · 无同步持仓、清算、现货或 L2 证据')}</p>
      : <details className="mt-1">
        <summary className="cursor-pointer py-1 compact:min-h-11 compact:py-3">
          {text('Contract observations', '合約觀察', '合约观察')} ({e.signals.length}) · OI {e.structureCount} · {text('Liquidations', '清算', '清算')} {e.liquidationCount} · {text('Spot', '現貨', '现货')} {e.spotCount} · L2 {e.bookCount}
        </summary>
        <p>{snapshotStamp(e.evaluatedAt)} · {text('Separate windows per instrument. Counts show usable contracts.', '各合約獨立計時，數字為可評估合約數。', '各合约独立计时，数字为可评估合约数。')}</p>
        <ul className="max-h-52 overflow-auto">
          {e.signals.map(s => <li key={s.signal + s.symbol} className="flex flex-wrap gap-x-3 gap-y-1 border-t border-rule py-2">
            <strong className="text-ink-hi">{s.symbol} · {text(...labels[s.signal])}</strong>
            <span>{snapshotStamp(s.at)} · {Math.round(s.windowMs / 1000)}s</span>
            {(Object.keys(s.metrics) as (keyof typeof metric)[]).map(k => {
              const v = s.metrics[k]!
              return <span key={k}>{text(...metric[k])} {k === 'spreadRatio' ? v.toFixed(2) + '×' : k === 'takerImbalance' ? v.toFixed(3) : pct(v, k === 'fundingPct' ? 4 : 2)}</span>
            })}
          </li>)}
        </ul>
      </details>}
  </section>
}
