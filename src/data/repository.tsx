/**
 * The single seam between the UI and the data.
 *
 * Components reach data ONLY through `useRepository()`. Swapping
 * `MockRotationRepository` for a live one is a one-line change in main.tsx —
 * no component knows which is mounted, and none may import an exchange SDK,
 * a fetch wrapper, or a websocket client. The one thing the UI must know is
 * whether the figures are invented; that is `useDataSource()`.
 */

import { createContext, use, useEffect, useState, type ReactNode } from 'react'
import type { FeedStatus, RotationRepository } from '@contracts/types'
import type { TerminalRepositoryMethods } from './terminal-types'
import type { DataSource } from './source'
import type { PublicFeed } from './public-feed'
import type { Candle } from '@contracts/types'
import { sessionTime } from './freshness'

export type TerminalRepository = RotationRepository & Partial<TerminalRepositoryMethods> & {
  getFibEvent?: (id: string) => Promise<import('@contracts/types').Snapshot<import('../../server/domain/fibReplay').FibEvent>>
  tape?: Pick<PublicFeed, 'read' | 'subscribe'>
  hasDetail?: (symbol: string) => boolean
  candles?: (symbol: string) => Candle[] | undefined
}

const RepositoryContext = createContext<TerminalRepository | null>(null)
const DataSourceContext = createContext<DataSource>('live')

export function RepositoryProvider({
  repository,
  source = 'live',
  children,
}: {
  repository: TerminalRepository
  source?: DataSource
  children: ReactNode
}) {
  return (
    <DataSourceContext value={source}>
      <RepositoryContext value={repository}>{children}</RepositoryContext>
    </DataSourceContext>
  )
}

export function useRepository(): TerminalRepository {
  const repo = use(RepositoryContext)
  if (!repo) {
    throw new Error('useRepository must be used inside <RepositoryProvider>')
  }
  return repo
}

export function useDataSource(): DataSource {
  return use(DataSourceContext)
}

/**
 * Transport health, straight from the repository's subscription. `null` until
 * the repository has actually heard from the backend — the UI must not claim
 * a connection it has not made.
 */
export function useFeedStatus(): FeedStatus | null {
  const repo = useRepository()
  const [status, setStatus] = useState<FeedStatus | null>(null)
  useEffect(() => repo.subscribeFeedStatus(setStatus), [repo])
  return status
}

/** Wall-clock time, re-read on every tick so a throttled tab cannot drift. */
export function useNow(intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), intervalMs)
    return () => window.clearInterval(id)
  }, [intervalMs])
  return now
}

/** See `sessionTime` for why live and mock clocks differ. */
export function useClock(anchor: number | null, intervalMs = 1_000): number | null {
  const source = useDataSource()
  const now = useNow(intervalMs)
  const [base, setBase] = useState({ anchor, at: now })
  if (base.anchor !== anchor) setBase({ anchor, at: now })
  return sessionTime(source, anchor, base.anchor === anchor ? base.at : now, now)
}
