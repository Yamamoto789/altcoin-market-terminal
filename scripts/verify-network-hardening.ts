import assert from 'node:assert/strict'
import { FetchJsonTransport, VenueCircuitOpenError, VenueHttpError, venueHttpConfigFromEnv } from '../server/venues/http.ts'

const json = (value: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(value), {
  status: 200, headers: { 'content-type': 'application/json' }, ...init,
})

let at = 1_000
const waits: number[] = []
let retryCalls = 0
const retryTransport = new FetchJsonTransport({
  timeoutMs: 1_000, retryLimit: 2, retryBaseMs: 100, retryMaxMs: 1_000, jitterRatio: 0,
}, {
  now: () => at,
  sleep: async (milliseconds) => { waits.push(milliseconds); at += milliseconds },
  random: () => 0.5,
  fetch: (async () => {
    retryCalls += 1
    if (retryCalls === 1) return json({ error: true }, { status: 429, headers: { 'retry-after': '0.05' } })
    if (retryCalls === 2) return json({ error: true }, { status: 503 })
    return json({ ok: true })
  }) as typeof fetch,
})
const retried = await retryTransport.request<{ ok: boolean }>({ url: 'https://venue.test/data' })
assert.equal(retried.data.ok, true)
assert.equal(retryCalls, 3)
assert.deepEqual(waits, [50, 200], '429 should honor Retry-After, then use bounded exponential backoff')
assert.equal(retryTransport.status()[0].circuit, 'CLOSED')
assert.equal(retryTransport.status()[0].consecutiveFailures, 0)
assert.deepEqual({
  requests: retryTransport.status()[0].totalRequests,
  attempts: retryTransport.status()[0].totalAttempts,
  successes: retryTransport.status()[0].totalSuccesses,
  failures: retryTransport.status()[0].totalFailures,
  retries: retryTransport.status()[0].totalRetries,
}, { requests: 1, attempts: 3, successes: 1, failures: 0, retries: 2 })

for (const status of [418, 429]) {
  let clock = 0, calls = 0
  const limited = new FetchJsonTransport({
    timeoutMs: 1_000, retryLimit: 2, retryMaxMs: 500, defaultOriginPolicy: { concurrency: 1 },
  }, {
    now: () => clock,
    sleep: async () => { throw new Error('long bans must not pin the request queue') },
    fetch: (async () => {
      calls += 1
      return calls === 1 ? json({}, { status, headers: { 'retry-after': '3600' } }) : json({ ok: true })
    }) as typeof fetch,
  })
  await Promise.all([
    assert.rejects(limited.request({ url: 'https://limited.test/data' }), VenueHttpError),
    assert.rejects(limited.request({ url: 'https://limited.test/queued' }), VenueCircuitOpenError),
  ])
  assert.equal(calls, 1)
  assert.equal(limited.status()[0].circuit, 'OPEN')
  await limited.request({ url: 'https://other.test/data' })
  clock = 3_600_000
  await limited.request({ url: 'https://limited.test/recovery' })
  assert.equal(calls, 3)
}

let quotaClock = 0, quotaCalls = 0
const quota = new FetchJsonTransport({ timeoutMs: 1000, retryLimit: 0, defaultOriginPolicy: { concurrency: 1 } }, {
  now: () => quotaClock,
  sleep: async ms => { quotaClock += ms },
  fetch: (async () => ++quotaCalls === 1 ? json({}, { status: 429, headers: { 'retry-after': '0.25' } }) : json({})) as typeof fetch,
})
await Promise.all([
  assert.rejects(quota.request({ url: 'https://quota.test/first' }), VenueHttpError),
  quota.request({ url: 'https://quota.test/second' }),
])
assert.equal(quotaClock, 250, 'Retry-After applies to queued peers even with no retries')

let permanentCalls = 0
const permanent = new FetchJsonTransport({ timeoutMs: 1_000, retryLimit: 3, circuitFailureThreshold: 1 }, {
  fetch: (async () => { permanentCalls += 1; return json({}, { status: 400 }) }) as typeof fetch,
  sleep: async () => undefined,
})
await assert.rejects(() => permanent.request({ url: 'https://permanent.test/data' }), (error) => error instanceof VenueHttpError && error.status === 400)
assert.equal(permanentCalls, 1, 'permanent 4xx must fail without retry')
assert.equal(permanent.status()[0].circuit, 'CLOSED', 'permanent request errors are not venue outages')

let circuitAt = 2_000, circuitCalls = 0, recover = false
const circuit = new FetchJsonTransport({
  timeoutMs: 1_000, retryLimit: 0, circuitFailureThreshold: 2, circuitCooldownMs: 100,
}, {
  now: () => circuitAt,
  sleep: async (milliseconds) => { circuitAt += milliseconds },
  fetch: (async () => { circuitCalls += 1; return recover ? json({ ok: true }) : json({}, { status: 503 }) }) as typeof fetch,
})
await assert.rejects(() => circuit.request({ url: 'https://circuit.test/data' }))
await assert.rejects(() => circuit.request({ url: 'https://circuit.test/data' }))
assert.equal(circuit.status()[0].circuit, 'OPEN')
await assert.rejects(() => circuit.request({ url: 'https://circuit.test/data' }), VenueCircuitOpenError)
assert.equal(circuitCalls, 2, 'open circuit must not call fetch')
assert.equal(circuit.status()[0].circuitRejections, 1)
circuitAt += 100
assert.equal(circuit.status()[0].circuit, 'HALF_OPEN')
recover = true
assert.equal((await circuit.request<{ ok: boolean }>({ url: 'https://circuit.test/data' })).data.ok, true)
assert.equal(circuit.status()[0].circuit, 'CLOSED')

let inFlight = 0, maxInFlight = 0
const releases: (() => void)[] = []
const concurrency = new FetchJsonTransport({
  timeoutMs: 10_000, retryLimit: 0, defaultOriginPolicy: { concurrency: 2, minIntervalMs: 0 },
}, {
  fetch: (() => new Promise<Response>((resolve) => {
    inFlight += 1
    maxInFlight = Math.max(maxInFlight, inFlight)
    releases.push(() => { inFlight -= 1; resolve(json({ ok: true })) })
  })) as typeof fetch,
})
const concurrent = [1, 2, 3].map((id) => concurrency.request({ url: `https://bounded.test/${id}` }))
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(maxInFlight, 2)
assert.equal(concurrency.status()[0].queued, 1)
releases.shift()!()
await new Promise((resolve) => setTimeout(resolve, 0))
assert.equal(maxInFlight, 2)
while (releases.length) releases.shift()!()
await Promise.all(concurrent)

let intervalAt = 0
const intervalWaits: number[] = []
const interval = new FetchJsonTransport({
  timeoutMs: 1_000, retryLimit: 0, defaultOriginPolicy: { concurrency: 2, minIntervalMs: 50 },
}, {
  now: () => intervalAt,
  sleep: async (milliseconds) => { intervalWaits.push(milliseconds); intervalAt += milliseconds },
  fetch: (async () => json({ ok: true })) as typeof fetch,
})
await interval.request({ url: 'https://paced.test/1' })
await interval.request({ url: 'https://paced.test/2' })
assert.deepEqual(intervalWaits, [50])

const config = venueHttpConfigFromEnv({ timeoutMs: 10_000, retryLimit: 2 }, {
  VENUE_HTTP_CONCURRENCY: '3', VENUE_HTTP_CONCURRENCY_OKX: '1', VENUE_HTTP_MIN_INTERVAL_MS_OKX: '75',
  VENUE_HTTP_JITTER_RATIO: '0.1', VENUE_HTTP_CIRCUIT_FAILURES: '4',
})
assert.equal(config.defaultOriginPolicy?.concurrency, 3)
assert.equal(config.originPolicies?.['https://www.okx.com'].concurrency, 1)
assert.equal(config.originPolicies?.['https://www.okx.com'].minIntervalMs, 75)
assert.equal(config.circuitFailureThreshold, 4)

console.log('Network verification passed: concurrency, pacing, Retry-After, backoff, permanent errors, circuit open, and recovery.')
