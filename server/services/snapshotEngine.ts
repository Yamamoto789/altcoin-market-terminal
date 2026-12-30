import { setImmediate as yieldToIO } from 'node:timers/promises'
import { Worker } from 'node:worker_threads'
import type { RecoveryModelConfig } from '../config/model.ts'
import type { AnalysisInput } from '../domain/analysis.ts'
import { selectEngine } from '../compute/native.ts'
import { candlePatch, packCandles, type CandlePatch } from './candleTransfer.ts'
import type { SnapshotJob, SnapshotReply, WorkerResult } from './snapshotWorker.ts'

// One request in flight. A failed worker loses its baseline, so the next
// request always resends the complete history to its replacement.
export class SnapshotEngine {
  readonly engine = selectEngine()
  private worker?: Worker
  private baseline?: Map<string, Float64Array>
  private starts = 0
  private stats?: SnapshotReply['stats']
  private active?: Promise<WorkerResult>
  private closing?: Promise<number>

  status() {
    return { engine: this.engine, workerStarts: this.starts, running: Boolean(this.worker), lastBatch: this.stats ?? null }
  }

  private discard(worker: Worker) {
    if (this.worker !== worker) return
    this.baseline = undefined
    this.worker = undefined
    this.closing = worker.terminate()
  }

  async stop() {
    const worker = this.worker
    // The caller of run receives calculation errors. Shutdown just drains it.
    if (this.active) await this.active.catch(() => undefined)
    if (worker) this.discard(worker)
    await this.closing
  }

  async run(input: AnalysisInput, config: RecoveryModelConfig): Promise<WorkerResult> {
    if (this.active) throw new Error('Snapshot worker already in use')
    this.active = this.compute(input, config)
    try { return await this.active }
    finally { this.active = undefined }
  }

  private async compute({ candles, ...input }: AnalysisInput, config: RecoveryModelConfig): Promise<WorkerResult> {
    try {
      const worker = this.worker ??= this.start()
      const baseline = new Map<string, Float64Array>()
      const patches = new Map<string, CandlePatch>()
      const transfer: ArrayBuffer[] = []
      let deadline = performance.now() + 6
      for (const [symbol, rows] of candles) {
        const previous = this.baseline?.get(symbol)
        const packed = new Float64Array(packCandles(rows, !previous))
        const patch = candlePatch(previous, packed)
        baseline.set(symbol, packed)
        patches.set(symbol, patch)
        if (patch.tail instanceof ArrayBuffer) transfer.push(patch.tail)
        if (performance.now() >= deadline) {
          await yieldToIO()
          deadline = performance.now() + 6
        }
      }
      if (worker !== this.worker) throw new Error('Snapshot worker lost during transfer')
      const reply = await new Promise<SnapshotReply>((resolve, reject) => {
        const cleanup = () => {
          worker.off('message', done)
          worker.off('error', fail)
          worker.off('exit', exited)
        }
        function done(message: SnapshotReply) { cleanup(); resolve(message) }
        function fail(error: Error) { cleanup(); reject(error) }
        function exited(code: number) { fail(new Error('Snapshot worker exited with code ' + code)) }
        worker.once('message', done).once('error', fail).once('exit', exited)
        worker.ref()
        try {
          worker.postMessage({ input, config, patches } satisfies SnapshotJob, transfer)
        } catch (error) {
          cleanup()
          reject(error)
        }
      })
      this.baseline = baseline
      this.stats = reply.stats
      worker.unref()
      return reply.result
    } catch (error) {
      if (this.worker) this.discard(this.worker)
      throw error
    }
  }

  private start() {
    this.starts++
    const worker = new Worker(new URL('./snapshotWorker.ts', import.meta.url), {
      workerData: { engine: this.engine }, execArgv: [],
    })
    const reset = () => {
      if (this.worker === worker) {
        this.worker = undefined
        this.baseline = undefined
      }
    }
    worker.on('error', reset).on('exit', reset)
    return worker
  }
}
