import { observationGroups, numeric, observedHitRate, observedMedian } from './observationStats.ts'
import { median } from '../domain/statistics.ts'
import type { EmaStateSummary, FactorObservation, FactorSummary } from './factorValidation.ts'

const average = (values: number[]) => values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0
const pct = (count: number, total: number) => total ? count / total * 100 : 0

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
  medianEventForwardVsBtcPct: number | null
  positiveMedianVsBtcEventPct: number | null
  medianHitRateVsEventEligiblePct: number
  medianHitRateVsPointInTimeUniversePct: number | null
  /** @deprecated Compatibility alias for medianHitRateVsEventEligiblePct. */
  medianHitRateVsUniversePct: number
  medianHitRateVsBtcPct: number | null
  medianHitRateVsEthPct: number | null
  medianHitRateVsSectorPct: number | null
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
      medianEventForwardVsBtcPct: observedMedian(numeric(members, 'medianForwardVsBtcPct')),
      positiveMedianVsBtcEventPct: observedHitRate(numeric(members, 'medianForwardVsBtcPct')),
      medianHitRateVsEventEligiblePct: median(members.map((row) => row.hitRateVsEventEligiblePct)),
      medianHitRateVsPointInTimeUniversePct: observedMedian(numeric(members, 'hitRateVsPointInTimeUniversePct')),
      medianHitRateVsUniversePct: median(members.map((row) => row.hitRateVsEventEligiblePct)), medianHitRateVsBtcPct: observedMedian(numeric(members, 'hitRateVsBtcPct')),
      medianHitRateVsEthPct: observedMedian(numeric(members, 'hitRateVsEthPct')), medianHitRateVsSectorPct: observedMedian(numeric(members, 'hitRateVsSectorPct')),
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
  return observationGroups(observations).flatMap((group) => {
    const { eventId, evaluationHours, forwardHours } = group[0]
    const rows = group.filter((row) => row.recoveryRetention !== null && row.forwardReturnPct !== null)
    const eventEligibleMedian = rows.find((row) => typeof row.eventEligibleMedianForwardReturn === 'number')?.eventEligibleMedianForwardReturn
      ?? median(numeric(rows, 'forwardReturnPct'))
    const pointInTimeUniverseMedian = rows.find((row) => typeof row.pointInTimeUniverseMedianForwardReturn === 'number')?.pointInTimeUniverseMedianForwardReturn ?? null
    return RETENTION_BUCKETS.map((bucket) => {
      const members = rows.filter((row) => bucket.test(row.recoveryRetention!))
      return {
        eventId, evaluationHours, forwardHours, retentionBucket: bucket.label, sampleCount: members.length,
        medianForwardVsBtcPct: observedMedian(numeric(members, 'forwardVsBtcPct')), medianForwardVsSectorPct: observedMedian(numeric(members, 'forwardVsSectorPct')),
        hitRateVsEventEligiblePct: observedHitRate(numeric(members, 'forwardReturnPct'), eventEligibleMedian),
        hitRateVsPointInTimeUniversePct: pointInTimeUniverseMedian === null ? null
          : observedHitRate(numeric(members, 'forwardReturnPct'), pointInTimeUniverseMedian),
        hitRateVsUniversePct: observedHitRate(numeric(members, 'forwardReturnPct'), eventEligibleMedian),
        hitRateVsBtcPct: observedHitRate(numeric(members, 'forwardVsBtcPct')),
        hitRateVsSectorPct: observedHitRate(numeric(members, 'forwardVsSectorPct')),
        medianForwardCloseMAEPct: observedMedian(numeric(members, 'forwardCloseMAEPct')),
        medianForwardIntrabarMAEPct: observedMedian(numeric(members, 'forwardIntrabarMAEPct')),
        medianForwardMAEPct: observedMedian(numeric(members, 'forwardCloseMAEPct')),
      }
    })
  })
}

export function milestoneAttainment(observations: FactorObservation[]): Record<string, unknown>[] {
  return observationGroups(observations).flatMap((group) => {
    const { eventId, evaluationHours, forwardHours } = group[0]
    const rows = group.filter((row) => row.forwardVsBtcPct !== null)
    return ([25, 50, 80] as const).map((milestone) => {
      const key = `reachedT${milestone}` as 'reachedT25' | 'reachedT50' | 'reachedT80'
      const reached = rows.filter((row) => row[key]), notReached = rows.filter((row) => !row[key])
      const reachedMedian = observedMedian(numeric(reached, 'forwardVsBtcPct')), notReachedMedian = observedMedian(numeric(notReached, 'forwardVsBtcPct'))
      return {
        eventId, evaluationHours, forwardHours, milestone: `T${milestone}`,
        reachedCount: reached.length, notReachedCount: notReached.length, reachedMedianForwardVsBtcPct: reachedMedian,
        notReachedMedianForwardVsBtcPct: notReachedMedian, medianSpread: reachedMedian !== null && notReachedMedian !== null ? reachedMedian - notReachedMedian : null,
        reachedHitRateVsBtcPct: observedHitRate(numeric(reached, 'forwardVsBtcPct')),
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
  const eventRows = observationGroups(observations).flatMap((group) => {
    const { eventId, evaluationHours, forwardHours } = group[0]
    const rows = group.filter((row) => row.forwardVsBtcPct !== null)
    const medians = { giveBack: median(rows.map((row) => row.giveBackPct)), path: median(rows.map((row) => row.pathEfficiency)) }
    return HYPOTHESES.map((hypothesis) => {
      const selected = rows.filter((row) => hypothesis.test(row, medians)), comparison = rows.filter((row) => !hypothesis.test(row, medians))
      const selectedMedian = observedMedian(numeric(selected, 'forwardVsBtcPct')), comparisonMedian = observedMedian(numeric(comparison, 'forwardVsBtcPct'))
      return {
        scope: 'EVENT', eventId, evaluationHours, forwardHours, hypothesis: hypothesis.id,
        selectedCount: selected.length, comparisonCount: comparison.length, selectedMedianForwardVsBtcPct: selectedMedian,
        comparisonMedianForwardVsBtcPct: comparisonMedian, medianSpread: selectedMedian !== null && comparisonMedian !== null ? selectedMedian - comparisonMedian : null,
        selectedHitRateVsBtcPct: observedHitRate(numeric(selected, 'forwardVsBtcPct')),
      }
    })
  })
  const aggregateGroups = [...new Set(eventRows.map((row) => `${row.evaluationHours}:${row.forwardHours}:${row.hypothesis}`))]
  const aggregateRows = aggregateGroups.map((group) => {
    const [evaluationText, forwardText, hypothesis] = group.split(':')
    const members = eventRows.filter((row) => row.evaluationHours === Number(evaluationText) && row.forwardHours === Number(forwardText) && row.hypothesis === hypothesis && row.medianSpread !== null)
    return {
      scope: 'EVENT_EQUAL', eventId: '', evaluationHours: Number(evaluationText), forwardHours: Number(forwardText), hypothesis,
      eventCount: members.length, medianEventSpread: observedMedian(numeric(members, 'medianSpread')),
      positiveSpreadEventPct: observedHitRate(numeric(members, 'medianSpread')),
    }
  })
  return [...eventRows, ...aggregateRows]
}
