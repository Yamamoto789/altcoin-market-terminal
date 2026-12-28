import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as { scripts: Record<string, string> }
const verify = packageJson.scripts.verify
const deterministic = [
  'test:model', 'test:lifecycle', 'test:market-state', 'test:market-structure', 'test:market-structure-state',
  'test:storage', 'test:event-history', 'test:alerts', 'test:research-cache', 'test:research-v2',
  'test:venues', 'test:venue-feeds', 'test:relative-value', 'test:opportunities', 'test:api',
  'test:data-quality', 'test:network', 'test:retention', 'test:observability', 'test:deployment', 'test:security',
]
for (const script of deterministic) {
  assert.ok(packageJson.scripts[script], `missing deterministic script ${script}`)
  assert.ok(verify.includes(`npm run ${script}`), `${script} is not in npm run verify`)
}
for (const live of ['smoke:binance', 'smoke:market-structure', 'smoke:venues', 'smoke:venue-feeds', 'smoke:relative-value', 'smoke:opportunities', 'smoke:production']) {
  assert.ok(packageJson.scripts[live], `missing explicit live smoke ${live}`)
  assert.equal(verify.includes(live), false, `${live} must remain outside deterministic verify`)
}
assert.equal(/research:oos|sensitivity/.test(verify), false, 'ordinary verification must not run OOS or sensitivity')

for (const file of [
  'README.md', 'README_ZH.md', 'README_ZH_CN.md', 'docs/OPERATIONS_ZH.md', 'docs/OPERATIONS_ZH_CN.md', 'CHANGELOG.md', '.env.example', 'docs/ARCHITECTURE.md',
  'docs/MODEL.md', 'docs/RESEARCH.md', 'docs/API.md', 'docs/STORAGE.md',
  'docs/MARKET_STRUCTURE.md', 'docs/RESEARCH_V2.md', 'docs/VENUES.md', 'docs/STREAMING.md',
  'docs/RELATIVE_VALUE.md', 'docs/ARBITRAGE.md', 'docs/DATA_QUALITY.md', 'docs/NETWORK.md',
  'docs/PERFORMANCE.md', 'docs/OBSERVABILITY.md', 'docs/DEPLOYMENT.md', 'docs/SECURITY.md',
  'docs/BACKEND_COMPLETION_STATUS.md', 'server/README.md',
]) assert.equal(existsSync(file), true, `missing completion document ${file}`)

const routes = readFileSync('server/api/routes.ts', 'utf8')
assert.equal(routes.includes("reply.code(501)"), false, 'backend API must not retain blanket 501 routes')
assert.equal(routes.includes('/api/system/operations'), true)
assert.equal(routes.includes('/api/data-quality'), true)
assert.equal(routes.includes('/api/opportunities'), true)

const frozen = readFileSync('research/specs/frozen-v1.json')
const frozenHash = createHash('sha256').update(frozen).digest('hex')
assert.equal(frozenHash, 'aa2b8cb51a06b963a0c609c169ec913d0a8f65a6b3ec02f736ac433a8274ccb6')

console.log('Backend completion verification passed: deterministic matrix, separate live smokes, documentation, API surface, and Frozen V1 hash.')
