import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
  name: string
  version: string
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}
assert.equal(packageJson.name, 'altcoin-market-terminal')
const workflow = readFileSync('.github/workflows/ci-release.yml', 'utf8')
assert.ok(workflow.includes('docker save "altcoin-market-terminal:$GITHUB_REF_NAME"'))
const dockerfile = readFileSync('Dockerfile', 'utf8')
const dockerignore = readFileSync('.dockerignore', 'utf8')
const deployment = readFileSync('docs/DEPLOYMENT.md', 'utf8')

assert.equal(packageJson.scripts?.start, 'node --import tsx server/index.ts')
assert.equal(packageJson.dependencies?.tsx, '^4.23.12', 'production TypeScript runner must survive npm ci --omit=dev')
assert.equal(packageJson.devDependencies?.tsx, undefined)
for (const contract of [
  'COPY --from=core /core/market_core.node ./server/compute/market_core.node',
  'cargo rustc --no-default-features --locked --offline --release --lib --crate-type staticlib',
  'cargo build --locked --offline --release --target wasm32-unknown-unknown',
  'COPY --from=core /core/target/wasm32-unknown-unknown/release/market_core.wasm ./server/compute/market_core.wasm',
  'FROM node:26-bookworm-slim', 'npm ci --omit=dev', 'NODE_ENV=production',
  'API_HOST=0.0.0.0', 'DATABASE_PATH=/app/data/deleveraging-monitor.sqlite',
  'USER node', 'VOLUME ["/app/data"]', 'HEALTHCHECK', '/api/health', '!b.storage?.enabled',
  'CMD ["node", "--import", "tsx", "server/index.ts"]',
]) assert.equal(dockerfile.includes(contract), true, `Dockerfile is missing ${contract}`)
for (const excluded of ['server/compute/*.node', '!rust/market-core/native/addon.c', '!rust/market-core/src/**', 'rust/market-core/target/', 'server/compute/*.wasm', '*', '!server/**', '!handoff/**', '!package-lock.json']) {
  assert.equal(dockerignore.includes(excluded), true, `.dockerignore is missing ${excluded}`)
}
for (const contract of ['npm ci', 'npm run dev', 'npm start', 'docker build', '/app/data', 'SIGTERM', '/api/system/operations']) {
  assert.equal(deployment.includes(contract), true, `deployment guide is missing ${contract}`)
}

for (const file of ['OPERATIONS.md', 'OPERATIONS_ZH.md', 'OPERATIONS_ZH_CN.md']) {
  const guide = readFileSync('docs/' + file, 'utf8')
  const expected = guide.split('\n').find(line => line.trimStart().startsWith("`softwareVersion`"))
  assert.ok(expected?.includes('`' + packageJson.version + '`'), file + ' must check the current release')
}

const tag = 'v' + packageJson.version
const notesFor = (value: string) => spawnSync(process.execPath, ['scripts/release-notes.mjs', value], { encoding: 'utf8' })
const release = notesFor(tag)
assert.equal(release.status, 0, release.stderr)
assert.ok(release.stdout.startsWith('## ' + tag))
assert.equal(release.stdout.match(/^## /gm)?.length, 1, 'only the selected version belongs in the release notes')
for (const invalid of ['v0.0.0-invalid', tag + '.1', 'v9999.9999.9999']) {
  assert.equal(notesFor(invalid).status, 1, 'invalid or mismatched release tag must fail')
}

console.log('Deployment verification passed: production runner, non-root image, bounded context, persistent volume, healthcheck, and operator guide.')
