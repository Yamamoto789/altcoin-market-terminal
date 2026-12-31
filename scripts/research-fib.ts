import { readFile } from 'node:fs/promises'
import { BinanceClient } from '../server/binance/client.ts'
import { modelConfig } from '../server/config/model.ts'
import { MAX_HOURS, parseFibBundle, type FibBundle } from '../server/domain/fibReplay.ts'
import { parseArgs, reserveReplayOutput, timestampArg } from '../server/research/cli.ts'
import { replayLedgers, writeFibReports } from '../server/research/fibResearch.ts'

const args = parseArgs()
const input = args.get('input')
const offline = input ? parseFibBundle(await readFile(input,'utf8')) : null
const hours = Number(args.get('hours') ?? offline?.hours ?? 24), cost = Number(args.get('cost-bps') ?? offline?.costBps ?? 10)
if (!Number.isInteger(hours) || hours < 1 || hours > MAX_HOURS || !Number.isFinite(cost) || cost < 0 || cost > 1000) {
  throw new Error('Use --hours 1..168 and --cost-bps 0..1000 (each side)')
}
const splitAt = timestampArg(args.get('split'), offline?.splitAt ?? NaN)
if (!Number.isSafeInteger(splitAt)) throw new Error('Supply --split as a fixed UTC holdout boundary')
const prefix = await reserveReplayOutput(args.get('run-id'))
const source = args.get('source') ?? 'research/output/multi-event'
const asOf = Date.now()
const data = offline ?? await replayLedgers(source, new BinanceClient({ timeoutMs: modelConfig.requestTimeoutMs,
  retryLimit: modelConfig.retryLimit }), modelConfig, hours, asOf)
const bundle: FibBundle = { version:'fib-v1', splitAt, hours, costBps:cost, events:data.events }
const summary = await writeFibReports(prefix,bundle,hours,cost,offline ? {source:'offline paths'} : {
  source, asOf, failures: 'failures' in data ? data.failures : [],
  preCrashLookbackHours:modelConfig.preCrashLookbackHours, minSymbolDrawdownPct:modelConfig.minSymbolDrawdownPct,
  structuralLowConfirmBars:modelConfig.structuralLowConfirmBars,
})
console.log(JSON.stringify({prefix, hours, costBps: cost, splitAt, events: summary.events}))
if (!bundle.events.some(e => e.paths.length)) throw new Error('No eligible paths. See summary.json for coverage.')
