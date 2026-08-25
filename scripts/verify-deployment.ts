import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
  scripts?: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
}
const dockerfile = readFileSync('Dockerfile', 'utf8')
const dockerignore = readFileSync('.dockerignore', 'utf8')
const deployment = readFileSync('docs/DEPLOYMENT.md', 'utf8')

assert.equal(packageJson.scripts?.start, 'tsx server/index.ts')
assert.equal(packageJson.dependencies?.tsx, '^4.23.12', 'production TypeScript runner must survive npm ci --omit=dev')
assert.equal(packageJson.devDependencies?.tsx, undefined)
for (const contract of [
  'FROM node:26-bookworm-slim', 'npm ci --omit=dev', 'NODE_ENV=production',
  'API_HOST=0.0.0.0', 'DATABASE_PATH=/app/data/deleveraging-monitor.sqlite',
  'USER node', 'VOLUME ["/app/data"]', 'HEALTHCHECK', '/api/health',
  'CMD ["./node_modules/.bin/tsx", "server/index.ts"]',
]) assert.equal(dockerfile.includes(contract), true, `Dockerfile is missing ${contract}`)
for (const excluded of ['*', '!server/**', '!handoff/**', '!package-lock.json']) {
  assert.equal(dockerignore.includes(excluded), true, `.dockerignore is missing ${excluded}`)
}
for (const contract of ['npm ci', 'npm run dev', 'npm start', 'docker build', '/app/data', 'SIGTERM', '/api/system/operations']) {
  assert.equal(deployment.includes(contract), true, `deployment guide is missing ${contract}`)
}

console.log('Deployment verification passed: production runner, non-root image, bounded context, persistent volume, healthcheck, and operator guide.')
