import { encodeSnapshot } from '../storage/snapshotCodec.ts'
import { unpackCandles } from './candleTransfer.ts'
import { parentPort, workerData } from 'node:worker_threads'
import { computeSnapshot as compute } from '../domain/computeSnapshot.ts'

export type WorkerResult = ReturnType<typeof compute>
const buffers: Map<string, ArrayBuffer> = workerData.input.candles
const candles = new Map<string, ReturnType<typeof unpackCandles>>()
for (const [symbol, buffer] of buffers) {
  candles.set(symbol, unpackCandles(buffer))
  buffers.delete(symbol)
}
parentPort!.postMessage(compute({ ...workerData.input, candles }, workerData.config, encodeSnapshot))
