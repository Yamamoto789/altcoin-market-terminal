import assert from 'node:assert/strict'
import { BAR_MS as step, buildFibEvent, fibStudy, freezePath, parseFibBundle, partitions } from '../server/domain/fibReplay.ts'
import { resolveModelConfig } from '../server/config/modelSettings.ts'

const config = { ...resolveModelConfig({}), preCrashLookbackHours: 1 }
const onset = Date.UTC(2026, 0, 10)
const event = {id:'TEST',eventOnsetAt:onset,eventDetectedAt:onset+step-1}
const bars = [99,98,98,98,50,52,55,75,63,80,90,20,22,24].map((c,i) => ({
  t:onset+(i-4)*step, o:i===8 ? 70 : c, c, h:Math.max(c+1,i<4 ? 100 : 71), l:c-1,
}))
const path = freezePath(event,'TESTUSDT','AI',bars,config,bars.at(-1)!.t+step-1)!
assert.equal(path.knownAt, onset+3*step-1)
assert.deepEqual([path.high,path.low],[100,50], 'late lower lows must not redraw prior anchors')
assert.equal(freezePath(event,'A','AI',bars,config,path.knownAt-1),null)
const prefix = freezePath(event,'TESTUSDT','AI',bars,config,path.knownAt+4*step)!
assert.deepEqual(fibStudy([path],1,10),fibStudy([prefix],1,10),'future closes cannot affect the horizon')
const half = fibStudy([path],1,10).trades.find(t => t.pct===50)!
assert.equal(half.signalAt,path.knownAt+step)
assert.equal(half.entryAt,half.signalAt+1)
assert.equal(half.entry,70)
assert.equal(half.exit,90)
assert.ok(Math.abs(half.netPct - (90*.999/(70*1.001)-1)*100)<1e-9)
assert.ok(half.adverseClosePct < 0)
const skipped = {...prefix, symbol:'IDLE',closes:[55,55,55,55,75]}
const study = fibStudy([path,skipped],1,10)
assert.equal(study.stats.levels.find(l => l.pct===50)?.reached,2)
const strategy = study.strategies.find(s => s.pct===50)!
assert.equal(strategy.trades,1,'last close cannot fill before the exit')
assert.equal(strategy.equalEventPct, half.netPct/2)
const pair = study.comparisons.find(c => c.fib === 61.8)!
assert.equal(pair.events,1)
assert.equal(pair.meanSpreadPp,study.strategies.find(s => s.pct===61.8)!.equalEventPct! - half.netPct/2)
assert.equal(fibStudy([],1,10).comparisons[0].meanSpreadPp,null)
const cut = freezePath(event,'TESTUSDT','AI',bars.filter((_,i) => i!==8),config,path.knownAt+7*step)!
assert.equal(cut.closes.length,2)
assert.equal(fibStudy([cut],1,10).strategies[0].equalEventPct,null)
assert.equal(freezePath(event,'TESTUSDT','AI',bars.slice(1),config,path.knownAt),null)
const late = {...event,eventDetectedAt:path.knownAt+step}
assert.equal(freezePath(late,'TESTUSDT','AI',bars,config,path.knownAt+step)?.knownAt,late.eventDetectedAt)
assert.throws(()=>fibStudy([path],1,-1))
assert.throws(()=>fibStudy([path],169,1))
const frozen = buildFibEvent(event,[{symbol:'TESTUSDT',sector:'AI'}],()=>bars,config,path.knownAt+4*step)
const earlier = {...frozen,detectedAt:onset-72*4*step}
const later = {...frozen,detectedAt:onset+72*4*step}
const sets = partitions([later,frozen,{...frozen,detectedAt:onset+3*step},earlier],onset+4*step,24)
assert.deepEqual(sets.train,[earlier])
assert.deepEqual(sets.test,[later])
assert.deepEqual(sets.purged,[frozen])
assert.equal(sets.overlaps.length,1)
const bundle = {version:'fib-v1',splitAt:onset,events:[frozen]}
assert.deepEqual(parseFibBundle(JSON.stringify(bundle)),bundle)
assert.throws(()=>parseFibBundle(JSON.stringify({...bundle,events:[frozen,frozen]})))
assert.throws(()=>parseFibBundle(JSON.stringify({...bundle,events:[{...frozen,paths:[{...path,opens:[]}]}]})))
console.log('Fib replay verified: causal anchors, no lookahead, missing bars, next open, costs, holdout and import')
