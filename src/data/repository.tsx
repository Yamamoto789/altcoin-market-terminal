/**
 * The single seam between the UI and the data.
 *
 * Components reach data ONLY through `useRepository()`. Swapping
 * `MockRotationRepository` for a live one is a one-line change in main.tsx —
 * no component knows which is mounted, and none may import an exchange SDK,
 * a fetch wrapper, or a websocket client.
 */

import { createContext, use, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { FeedStatus, RotationRepository } from '@contracts/types'
import type { TerminalRepositoryMethods } from './terminal-types'

export type TerminalRepository = RotationRepository & Partial<TerminalRepositoryMethods>

const RepositoryContext = createContext<TerminalRepository | null>(null)

export function RepositoryProvider({
  repository,
  children,
}: {
  repository: TerminalRepository
  children: ReactNode
}) {
  return <RepositoryContext value={repository}>{children}</RepositoryContext>
}

export function useRepository(): TerminalRepository {
  const repo = use(RepositoryContext)
  if (!repo) {
    throw new Error('useRepository must be used inside <RepositoryProvider>')
  }
  return repo
}

/**
 * Feed health, straight from the repository's subscription. The mock reports
 * a healthy connection and never changes; a live repository will drive the
 * STALE ribbon and the reconnect countdown through the same channel.
 */
export function useFeedStatus(): FeedStatus {
  const repo = useRepository()
  const [status, setStatus] = useState<FeedStatus>(() => ({
    state: 'CONNECTED',
    latencyMs: 0,
    lastMessageAt: Date.now(),
  }))
  useEffect(() => repo.subscribeFeedStatus(setStatus), [repo])
  return status
}

/**
 * The session clock. The mock's data is pinned to a fixed instant, so the
 * displayed clock advances from the repository's own `computedAt` rather than
 * from wall-clock time — otherwise the header drifts away from the data.
 */
export function useClock(anchor: number | null): number | null {
  const [offsetMs, setOffset] = useState(0)
  useEffect(() => {
    const id = window.setInterval(() => setOffset((o) => o + 1000), 1000)
    return () => window.clearInterval(id)
  }, [])
  // No wall-clock fallback: with no anchor there is no data to timestamp, and
  // inventing a time here would put the header ahead of the figures it labels.
  return useMemo(() => (anchor === null ? null : anchor + offsetMs), [anchor, offsetMs])
}
