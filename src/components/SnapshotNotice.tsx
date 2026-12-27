import { ErrorBanner, StaleRibbon } from '@/components/primitives'
import type { AsyncResult } from '@/data/hooks'
import { DASH, snapshotStamp } from '@/design/format'
import { useI18n } from '@/i18n'

type Notifiable = Pick<AsyncResult<unknown>, 'snapshot' | 'error' | 'refreshing' | 'reload'>

/** What a view shows in place of its data, and why there is none. */
export function EmptyText({ result, empty }: { result: Pick<AsyncResult<unknown>, 'data' | 'error' | 'loading'>; empty: string }) {
  const { t } = useI18n()
  if (result.data !== null) return empty
  return result.error ? t('common.readFailed') : result.loading ? t('common.loading') : DASH
}

/** The same, as the only row of a table. */
export function EmptyRow({ colSpan, ...text }: { colSpan: number } & Parameters<typeof EmptyText>[0]) {
  return (
    <tr className="tall">
      <td colSpan={colSpan} className="wrap !py-8 !text-center !text-ink-3">
        <EmptyText {...text} />
      </td>
    </tr>
  )
}

/** Retry control shared by every error surface. It stays focusable while busy. */
export function RetryButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  const { t } = useI18n()
  return (
    <button type="button" className="btn" aria-disabled={busy} onClick={busy ? undefined : onClick}>
      {busy ? t('common.retrying') : t('common.retry')}
    </button>
  )
}

/**
 * Says what is wrong with the figures below it: a failed read (and how old the
 * snapshot left on screen is), or a snapshot the backend itself marks stale.
 * Renders nothing when everything is current.
 */
export function SnapshotNotice({ title, results }: { title: string; results: Notifiable[] }) {
  const { t } = useI18n()
  const failed = results.filter((result) => result.error)
  const oldest = (rows: Notifiable[]) =>
    rows.reduce<number | null>((min, { snapshot }) =>
      snapshot && (min === null || snapshot.computedAt < min) ? snapshot.computedAt : min, null)

  if (failed.length) {
    const frozen = oldest(failed)
    const messages = [...new Set(failed.map((result) => result.error!.message))]
    return (
      <ErrorBanner
        title={title}
        detail={[...messages, frozen === null ? null : `${t('shell.frozenAt')} ${snapshotStamp(frozen)}`]
          .filter(Boolean)
          .join(' · ')}
        action={
          <RetryButton
            busy={failed.some((result) => result.refreshing)}
            onClick={() => failed.forEach((result) => result.reload())}
          />
        }
      />
    )
  }
  const stale = oldest(results.filter((result) => result.snapshot?.stale))
  return stale === null ? null : <StaleRibbon since={snapshotStamp(stale)} />
}
