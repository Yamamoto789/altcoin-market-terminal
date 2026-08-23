import { median } from '../domain/statistics.ts'
import type { EmaStateSummary, FactorObservation, FactorSummary } from './factorValidation.ts'

const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const pct = (count: number, total: number) => total ? count / total * 100 : 0
const numeric = <T extends Record<string, unknown>>(rows: T[], key: keyof T) => rows.flatMap((row) => typeof row[key] === 'number' ? [row[key] as number] : [])

export interface FactorEventAggregate extends Record<string, unknown> {
  evaluationHours: number
  forwardHours: number
  factor: string
  factorKey: string
  direction: string
  target: string
  eventCount: number
  medianEventIC: number | null
  meanEventIC: number | null
  positiveEventICPct: number | null
  negativeEventICPct: number | null
  medianTopBottomSpread: number | null
  positiveSpreadEventPct: number | null
  medianFinalAnalysisSample: number
  totalFinalAnalysisSample: number
}

export function aggregateFactorEvents(rows: FactorSummary[]): FactorEventAggregate[] {
  const groups = [...new Set(rows.map((row) => `${row.evaluationHours}:${row.forwardHours}:${row.factorKey}:${row.target}`))]
  return groups.map((group) => {
    const [evaluationText, forwardText, factorKey, target] = group.split(':')
    const members = rows.filter((row) => row.evaluationHours === Number(evaluationText) && row.forwardHours === Number(forwardText) && row.factorKey === factorKey && row.target === target)
    const icRows = members.filter((row) => row.orientedSpearman !== null)
    const spreadRows = members.filter((row) => row.medianSpread !== null)
    return {
      evaluationHours: Number(evaluationText), forwardHours: Number(forwardText), factor: members[0].factor,
      factorKey, direction: members[0].direction, target, eventCount: icRows.length,
      medianEventIC: icRows.length ? median(icRows.map((row) => row.orientedSpearman!)) : null,
      meanEventIC: icRows.length ? average(icRows.map((row) => row.orientedSpearman!)) : null,
      positiveEventICPct: icRows.length ? pct(icRows.filter((row) => row.orientedSpearman! > 0).length, icRows.length) : null,
      negativeEventICPct: icRows.length ? pct(icRows.filter((row) => row.orientedSpearman! < 0).length, icRows.length) : null,
      medianTopBottomSpread: spreadRows.length ? median(spreadRows.map((row) => row.medianSpread!)) : null,
      positiveSpreadEventPct: spreadRows.length ? pct(spreadRows.filter((row) => row.medianSpread! > 0).length, spreadRows.length) : null,
      medianFinalAnalysisSample: median(members.map((row) => row.finalAnalysisSample)), totalFinalAnalysisSample: members.reduce((sum, row) => sum + row.finalAnalysisSample, 0),
    }
  })
}

export interface EmaEventAggregate extends Record<string, unknown> {
  evaluationHours: number
  forwardHours: number
  emaCategory: string
  eventCount: number
  medianEventForwardVsBtcPct: number
  positiveMedianVsBtcEventPct: number
  medianHitRateVsEventEligiblePct: number
  medianHitRateVsPointInTimeUniversePct: number
  /** @deprecated Compatibility alias for medianHitRateVsEventEligiblePct. */
  medianHitRateVsUniversePct: number
  medianHitRateVsBtcPct: number
  medianHitRateVsEthPct: number
  medianHitRateVsSectorPct: number
  medianEventMAEPct: number
  medianEventMaxDrawdownPct: number
  medianSampleCount: number
}

export function aggregateEmaEvents(rows: EmaStateSummary[]): EmaEventAggregate[] {
  const groups = [...new Set(rows.map((row) => `${row.evaluationHours}:${row.forwardHours}:${row.emaCategory}`))]
  return groups.map((group) => {
    const [evaluationText, forwardText, emaCategory] = group.split(':')
    const members = rows.filter((row) => row.evaluationHours === Number(evaluationText) && row.forwardHours === Number(forwardText) && row.emaCategory === emaCategory)
    return {
      evaluationHours: Number(evaluationText), forwardHours: Number(forwardText), emaCategory, eventCount: new Set(members.map((row) => row.eventId)).size,
      medianEventForwardVsBtcPct: median(members.map((row) => row.medianForwardVsBtcPct)),
      positiveMedianVsBtcEventPct: pct(members.filter((row) => row.medianForwardVsBtcPct > 0).length, members.length),
      medianHitRateVsEventEligiblePct: median(members.map((row) => row.hitRateVsEventEligiblePct)),
      medianHitRateVsPointInTimeUniversePct: median(members.map((row) => row.hitRateVsPointInTimeUniversePct)),
      medianHitRateVsUniversePct: median(members.map((row) => row.hitRateVsEventEligiblePct)), medianHitRateVsBtcPct: median(members.map((row) => row.hitRateVsBtcPct)),
      medianHitRateVsEthPct: median(members.map((row) => row.hitRateVsEthPct)), medianHitRateVsSectorPct: median(members.map((row) => row.hitRateVsSectorPct)),
      medianEventMAEPct: median(members.map((row) => row.medianForwardMAEPct)), medianEventMaxDrawdownPct: median(members.map((row) => row.medianForwardMaxDrawdownPct)),
      medianSampleCount: median(members.map((row) => row.sampleCount)),
    }
  })
}

const RETENTION_BUCKETS = [
  { label: '>=0.90', test: (value: number) => value >= 0.9 },
  { label: '0.75-0.90', test: (value: number) => value >= 0.75 && value < 0.9 },
  { label: '0.50-0.75', test: (value: number) => value >= 0.5 && value < 0.75 },
  { label: '<0.50', test: (value: number) => value < 0.5 },
]

export function retentionBuckets(observations: FactorObservation[]): Record<string, unknown>[] {
  const groups = [...new Set(observations.map((row) => `${row.eventId}:${row.evaluationHours}:${row.forwardHours}`))]
  return groups.flatMap((group) => {
    const [eventId, evaluationText, forwardText] = group.split(':')
    const rows = observations.filter((row) => row.eventId === eventId && row.evaluationHours === Number(evaluationText) && row.forwardHours === Number(forwardText) && row.recoveryRetention !== null && row.forwardReturnPct !== null)
    const eventEligibleMedian = rows.find((row) => typeof row.eventEligibleMedianForwardReturn === 'number')?.eventEligibleMedianForwardReturn
      ?? median(numeric(rows, 'forwardReturnPct'))
    const pointInTimeUniverseMedian = rows.find((row) => typeof row.pointInTimeUniverseMedianForwardReturn === 'number')?.pointInTimeUniverseMedianForwardReturn ?? null
    return RETENTION_BUCKETS.map((bucket) => {
      const members = rows.filter((row) => bucket.test(row.recoveryRetention!))
      return {
        eventId, evaluationHours: Number(evaluationText), forwardHours: Number(forwardText), retentionBucket: bucket.label, sampleCount: members.length,
        medianForwardVsBtcPct: median(numeric(members, 'forwardVsBtcPct')), medianForwardVsSectorPct: median(numeric(members, 'forwardVsSectorPct')),
        hitRateVsEventEligiblePct: pct(members.filter((row) => row.forwardReturnPct! > eventEligibleMedian).length, members.length),
        hitRateVsPointInTimeUniversePct: pointInTimeUniverseMedian === null ? null
          : pct(members.filter((row) => row.forwardReturnPct! > pointInTimeUniverseMedian).length, members.length),
        hitRateVsUniversePct: pct(members.filter((row) => row.forwardReturnPct! > eventEligibleMedian).length, members.length),
        hitRateVsBtcPct: pct(members.filter((row) => (row.forwardVsBtcPct ?? Number.NEGATIVE_INFINITY) > 0).length, members.length),
        hitRateVsSectorPct: pct(members.filter((row) => (row.forwardVsSectorPct ?? Number.NEGATIVE_INFINITY) > 0).length, members.length),
        medianForwardCloseMAEPct: median(numeric(members, 'forwardCloseMAEPct')),
        medianForwardIntrabarMAEPct: median(numeric(members, 'forwardIntrabarMAEPct')),
        medianForwardMAEPct: median(numeric(members, 'forwardCloseMAEPct')),
      }
    })
  })
}

export function milestoneAttainment(observations: FactorObservation[]): Record<string, unknown>[] {
  const groups = [...new Set(observations.map((row) => `${row.eventId}:${row.evaluationHours}:${row.forwardHours}`))]
  return groups.flatMap((group) => {
    const [eventId, evaluationText, forwardText] = group.split(':')
    const rows = observations.filter((row) => row.eventId === eventId && row.evaluationHours === Number(evaluationText) && row.forwardHours === Number(forwardText) && row.forwardVsBtcPct !== null)
    return ([25, 50, 80] as const).map((milestone) => {
      const key = `reachedT${milestone}` as 'reachedT25' | 'reachedT50' | 'reachedT80'
      const reached = rows.filter((row) => row[key]), notReached = rows.filter((row) => !row[key])
      const reachedMedian = median(numeric(reached, 'forwardVsBtcPct')), notReachedMedian = median(numeric(notReached, 'forwardVsBtcPct'))
      return {
        eventId, evaluationHours: Number(evaluationText), forwardHours: Number(forwardText), milestone: `T${milestone}`,
        reachedCount: reached.length, notReachedCount: notReached.length, reachedMedianForwardVsBtcPct: reachedMedian,
        notReachedMedianForwardVsBtcPct: notReachedMedian, medianSpread: reached.length && notReached.length ? reachedMedian - notReachedMedian : null,
        reachedHitRateVsBtcPct: pct(reached.filter((row) => row.forwardVsBtcPct! > 0).length, reached.length),
      }
    })
  })
}

const HYPOTHESES = [
  { id: 'A_RETENTION_AND_POSITIVE_VELOCITY', test: (row: FactorObservation, _medians: GroupMedians) => row.recoveryRetention !== null && row.recoveryRetention >= 0.75 && (row.recoveryVelocitySinceLow ?? 0) > 0 },
  { id: 'B_RETENTION_AND_EMA_HOLD', test: (row: FactorObservation, _medians: GroupMedians) => row.recoveryRetention !== null && row.recoveryRetention >= 0.75 && row.emaResearchCategory === 'RECLAIM_AND_HOLD' },
  { id: 'C_LOW_GIVEBACK_AND_PATH', test: (row: FactorObservation, medians: GroupMedians) => row.giveBackPct <= medians.giveBack && row.pathEfficiency >= medians.path },
  { id: 'D_EXCESS_AND_RETENTION', test: (row: FactorObservation, _medians: GroupMedians) => row.excessRecoveryPct > 0 && row.recoveryRetention !== null && row.recoveryRetention >= 0.75 },
] as const
interface GroupMedians { giveBack: number; path: number }

export function interactionTests(observations: FactorObservation[]): Record<string, unknown>[] {
  const groups = [...new Set(observations.map((row) => `${row.eventId}:${row.evaluationHours}:${row.forwardHours}`))]
  const eventRows = groups.flatMap((group) => {
    const [eventId, evaluationText, forwardText] = group.split(':')
    const rows = observations.filter((row) => row.eventId === eventId && row.evaluationHours === Number(evaluationText) && row.forwardHours === Number(forwardText) && row.forwardVsBtcPct !== null)
    const medians = { giveBack: median(rows.map((row) => row.giveBackPct)), path: median(rows.map((row) => row.pathEfficiency)) }
    return HYPOTHESES.map((hypothesis) => {
      const selected = rows.filter((row) => hypothesis.test(row, medians)), comparison = rows.filter((row) => !hypothesis.test(row, medians))
      const selectedMedian = median(numeric(selected, 'forwardVsBtcPct')), comparisonMedian = median(numeric(comparison, 'forwardVsBtcPct'))
      return {
        scope: 'EVENT', eventId, evaluationHours: Number(evaluationText), forwardHours: Number(forwardText), hypothesis: hypothesis.id,
        selectedCount: selected.length, comparisonCount: comparison.length, selectedMedianForwardVsBtcPct: selectedMedian,
        comparisonMedianForwardVsBtcPct: comparisonMedian, medianSpread: selected.length && comparison.length ? selectedMedian - comparisonMedian : null,
        selectedHitRateVsBtcPct: pct(selected.filter((row) => row.forwardVsBtcPct! > 0).length, selected.length),
      }
    })
  })
  const aggregateGroups = [...new Set(eventRows.map((row) => `${row.evaluationHours}:${row.forwardHours}:${row.hypothesis}`))]
  const aggregateRows = aggregateGroups.map((group) => {
    const [evaluationText, forwardText, hypothesis] = group.split(':')
    const members = eventRows.filter((row) => row.evaluationHours === Number(evaluationText) && row.forwardHours === Number(forwardText) && row.hypothesis === hypothesis && row.medianSpread !== null)
    return {
      scope: 'EVENT_EQUAL', eventId: '', evaluationHours: Number(evaluationText), forwardHours: Number(forwardText), hypothesis,
      eventCount: members.length, medianEventSpread: median(numeric(members, 'medianSpread')),
      positiveSpreadEventPct: pct(members.filter((row) => (row.medianSpread as number) > 0).length, members.length),
    }
  })
  return [...eventRows, ...aggregateRows]
}
