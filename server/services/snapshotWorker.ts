import { parentPort, workerData } from 'node:worker_threads'
import { createMath } from '../compute/native.ts'
import { IncrementalMarket } from '../compute/incremental.ts'
import { encodeSnapshot } from '../storage/snapshotCodec.ts'
import { computeSnapshot } from '../domain/computeSnapshot.ts'
import type { AnalysisInput } from '../domain/analysis.ts'
import type { CandlePatch } from './candleTransfer.ts'
import type { RecoveryModelConfig } from '../config/model.ts'

export interface SnapshotJob {
  input: Omit<AnalysisInput, 'candles'>
  config: RecoveryModelConfig
  patches: Map<string, CandlePatch>
}
export type WorkerResult = ReturnType<typeof computeSnapshot>
export interface SnapshotReply {
  result: WorkerResult
  stats: ReturnType<IncrementalMarket['begin']>['stats']
}

const backend = createMath(workerData.engine)
const market = new IncrementalMarket()
parentPort!.on('message', ({ input, config, patches }: SnapshotJob) => {
  const { candles, math, stats } = market.begin(patches, backend)
  const result = computeSnapshot({ ...input, candles }, config, encodeSnapshot, math)
  parentPort!.postMessage({ result, stats } satisfies SnapshotReply)
})
