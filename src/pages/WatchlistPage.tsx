/**
 * Watchlist. The empty state seeds itself from what the event already knows
 * rather than explaining the feature.
 */

import { useMemo } from 'react'
import { useNavigate } from 'react-router-dom'
import { AppShell } from '@/components/shell/AppShell'
import { Badge, EmptyState, Label, Panel } from '@/components/primitives'
import { useActiveEvent, useOverview, useRotation, useWatchlist } from '@/data/hooks'
import {
  INK,
  crashClass,
  emaClass,
  emaShort,
  recoveryClass,
  recoveryColor,
  recoveryLabel,
  tone,
} from '@/design/state'
import { DASH, hours, pct, price as fmtPrice, signedPct } from '@/design/format'

export default function WatchlistPage() {
  const navigate = useNavigate()
  const { data: event } = useActiveEvent()
  const { symbols, toggle } = useWatchlist()
  const { data: overview } = useOverview(event?.id)
  const { data: rotation } = useRotation(
    event ? { eventId: event.id, sortKey: 'rotationRank', sortDir: 'asc' } : null,
  )

  const rows = useMemo(
    () => (rotation?.rows ?? []).filter((r) => symbols.includes(r.symbol)),
    [rotation, symbols],
  )

  const suggestions = useMemo(() => {
    const top = overview?.topAlpha.slice(0, 3) ?? []
    const worst = overview?.bottomAlpha.slice(0, 1) ?? []
    return [...top, ...worst]
  }, [overview])

  return (
    <AppShell
      module="Watchlist"
      watchCount={symbols.length}
      status={[
        { key: 'Event', value: event?.id ?? DASH },
        { key: 'Watched', value: String(symbols.length) },
      ]}
      keys={[
        { key: '↵', action: 'Detail' },
        { key: 'W', action: 'Remove' },
      ]}
    >
      <Panel title="Watchlist" note={`${symbols.length} symbols`} className="min-h-0 flex-1">
        {symbols.length === 0 ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <EmptyState
              icon="watch"
              title="Nothing on the watchlist"
              body={
                <>
                  Press <span className="kbd">W</span> on any row in Rotation, or start from the
                  current event leaders.
                </>
              }
            />
            <div className="px-[14px] pb-4">
              <Label className="mb-2 block">Suggested from {event?.id ?? 'this event'}</Label>
              {suggestions.map((a) => (
                <div
                  key={a.symbol}
                  className="flex h-8 items-center gap-[10px] border-b border-[#0F1318]"
                >
                  <span className="n w-20 text-[11.5px] font-medium text-ink-hi">{a.symbol}</span>
                  <Badge variant={emaClass(a.trend.state)}>{emaShort(a.trend.state)}</Badge>
                  <span
                    className="n text-[10.5px]"
                    style={{ color: a.relative.deleveragingAlphaPct > 0 ? INK.up : INK.down }}
                  >
                    {signedPct(a.relative.deleveragingAlphaPct)} alpha
                  </span>
                  <div className="flex-1" />
                  <button
                    type="button"
                    className="btn"
                    style={{ height: 22, padding: '0 9px', fontSize: 10 }}
                    onClick={() => toggle(a.symbol)}
                  >
                    + Add
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="min-h-0 flex-1 overflow-auto">
            <table className="rt w-full">
              <thead>
                <tr>
                  <th className="l" style={{ width: 110, cursor: 'default' }}>Symbol</th>
                  <th style={{ width: 90, cursor: 'default' }}>Price</th>
                  <th style={{ width: 70, cursor: 'default' }}>24H</th>
                  <th style={{ width: 80, cursor: 'default' }}>Drawdown</th>
                  <th style={{ width: 76, cursor: 'default' }}>Recovery</th>
                  <th style={{ width: 60, cursor: 'default' }}>T80</th>
                  <th style={{ width: 72, cursor: 'default' }}>Alpha</th>
                  <th style={{ width: 76, cursor: 'default' }}>Crash</th>
                  <th style={{ width: 92, cursor: 'default' }}>Recovery</th>
                  <th style={{ width: 108, cursor: 'default' }}>EMA State</th>
                  <th style={{ width: 60, cursor: 'default' }} />
                </tr>
              </thead>
              <tbody>
                {rows.map((a) => (
                  <tr key={a.symbol} onClick={() => navigate(`/symbol/${a.symbol}`)}>
                    <td className="l text-[11.5px] font-medium" style={{ color: INK.hi }}>
                      {a.symbol}
                    </td>
                    <td style={{ color: INK.hi }}>{fmtPrice(a.lastPrice)}</td>
                    <td className={tone(a.change24hPct)}>{signedPct(a.change24hPct)}</td>
                    <td className="dn">{signedPct(a.crash.drawdownPct)}</td>
                    <td style={{ color: recoveryColor(a.recovery.recoveryPct), fontWeight: 500 }}>
                      {pct(a.recovery.recoveryPct)}
                    </td>
                    <td>{hours(a.recovery.t80Hours)}</td>
                    <td className={tone(a.relative.deleveragingAlphaPct)}>
                      {signedPct(a.relative.deleveragingAlphaPct)}
                    </td>
                    <td>
                      <Badge variant={crashClass(a.crash.severity)}>{a.crash.severity}</Badge>
                    </td>
                    <td>
                      <Badge variant={recoveryClass(a.recovery.state)}>
                        {recoveryLabel(a.recovery.state)}
                      </Badge>
                    </td>
                    <td>
                      <Badge variant={emaClass(a.trend.state)}>{emaShort(a.trend.state)}</Badge>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn"
                        style={{ height: 20, padding: '0 7px', fontSize: 9.5 }}
                        onClick={(e) => {
                          e.stopPropagation()
                          toggle(a.symbol)
                        }}
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </AppShell>
  )
}
