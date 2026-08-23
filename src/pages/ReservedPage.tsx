/**
 * Reserved module. Navigation and the data contract exist; the logic does
 * not. Says so plainly rather than faking a screen.
 */

import { AppShell } from '@/components/shell/AppShell'
import { Badge, Label } from '@/components/primitives'
import { Icon } from '@/components/primitives/Icon'
import { useWatchlist } from '@/data/hooks'
import { INK } from '@/design/state'

const MODULES: Record<string, { title: string; blurb: string; needs: string[] }> = {
  'relative-value': {
    title: 'RELATIVE VALUE',
    blurb:
      'Pair construction from rotation output: long the absorbing side, short the losing side, beta-neutralised. Depends on factor validation of the rotation model before any pair is proposed.',
    needs: ['pair correlation matrix', 'beta vs BTC', 'borrow / funding cost'],
  },
  alerts: {
    title: 'ALERTS',
    blurb:
      'Threshold and state-transition alerts on the five axes — EMA200 reclaim, recovery percentile crossing, alpha z-score breach. Needs a persistence layer the mock repository does not have.',
    needs: ['alert store', 'evaluation on each model tick', 'delivery channel'],
  },
  'market-structure': { title: 'MARKET STRUCTURE', blurb: 'Cached OI, funding, liquidation and taker-flow contracts are connected through the typed repository seam.', needs: ['state distribution', 'quality-aware table', 'evidence panel'] },
  basis: { title: 'BASIS', blurb: 'Same-unit relative-value comparisons are available from the completed backend cache.', needs: ['pair-type controls', 'comparison table', 'unsupported ledger'] },
  funding: { title: 'FUNDING', blurb: 'Venue funding rates, intervals and timing remain separate and null-preserving.', needs: ['funding matrix', 'differential caveat', 'venue detail'] },
  'opportunity-detail': { title: 'OPPORTUNITY DETAIL', blurb: 'The selected scanner row owns its depth tiers, fees, slippage and gate status.', needs: ['depth ladder', 'edge waterfall', 'quality checklist'] },
  venues: { title: 'VENUE HEALTH', blurb: 'Venue, transport and capability health are read from cached operational endpoints.', needs: ['venue cards', 'capability matrix', 'transport table'] },
  operations: { title: 'OPERATIONS', blurb: 'Process-local counters expose collection, requests, storage and scanner health.', needs: ['process health', 'request telemetry', 'retention status'] },
  events: { title: 'EVENT HISTORY', blurb: 'Durable event snapshots remain available after restart.', needs: ['event archive', 'coverage', 'open event action'] },
}

export default function ReservedPage({ module }: { module: string }) {
  const { symbols } = useWatchlist()
  const spec = MODULES[module] ?? MODULES['relative-value']
  return (
    <AppShell
      module={spec.title}
      watchCount={symbols.length}
      status={[
        { key: 'Module', value: module },
        { key: 'State', value: 'contract-only' },
        { key: 'Target', value: 'Q4' },
      ]}
      keys={[{ key: 'R', action: 'Rotation' }]}
    >
      <div className="flex flex-1 items-center justify-center">
        <div className="max-w-[560px] px-8 text-center">
          <div className="mb-5 flex justify-center">
            <Icon name="split" size={34} color="#2F3946" width={1.2} />
          </div>
          <Badge variant="b-build" style={{ fontSize: 10, padding: '4px 7px' }}>
            PLANNED · Q4
          </Badge>
          <h1 className="mt-4 font-sans text-[19px] leading-none font-semibold tracking-[0.03em] text-ink-2">
            {spec.title}
          </h1>
          <p className="mt-4 font-sans text-[11px] leading-[1.6] text-ink-3">{spec.blurb}</p>
          <div className="mt-7 border-t border-rule pt-5 text-left">
            <Label className="mb-3 block">Data this module needs</Label>
            <div className="flex flex-col gap-[6px]">
              {spec.needs.map((n) => (
                <div key={n} className="flex items-center gap-[9px]">
                  <span className="block h-[3px] w-[3px]" style={{ background: INK.faint }} />
                  <span className="n text-[10.5px] text-ink-2">{n}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  )
}
