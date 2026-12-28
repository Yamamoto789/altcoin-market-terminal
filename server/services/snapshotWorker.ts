import { unpackCandles } from './candleTransfer.ts'
import { parentPort, workerData } from 'node:worker_threads'
import { computeSnapshot as compute } from '../domain/computeSnapshot.ts'

export type WorkerResult = ReturnType<typeof compute>
const buffers: Map<string, ArrayBuffer> = workerData.input.candles
const candles = new Map([...buffers].map(([symbol, buffer]) => [symbol, unpackCandles(buffer)]))
parentPort!.postMessage(compute({ ...workerData.input, candles }, workerData.config))
