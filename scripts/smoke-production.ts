import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const directory = mkdtempSync(path.join(tmpdir(), 'deleveraging-production-'))
const port = 18_000 + Math.floor(Math.random() * 1_000)
const child = spawn(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'server/index.ts'], {
  cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, NODE_ENV: 'production', API_HOST: '127.0.0.1', API_PORT: String(port),
    DATABASE_PATH: path.join(directory, 'production.sqlite'), VENUE_HTTP_TIMEOUT_MS: '1000', VENUE_HTTP_RETRY_LIMIT: '0' },
})
let output = ''
child.stdout.on('data', (chunk) => { output += String(chunk) })
child.stderr.on('data', (chunk) => { output += String(chunk) })
try {
  const deadline = Date.now() + 20_000
  let response: Response | null = null
  while (Date.now() < deadline) {
    try { response = await fetch(`http://127.0.0.1:${port}/api/health`); break } catch { await delay(100) }
  }
  assert.ok(response, `production API did not listen:\n${output}`)
  assert.equal(response.status, 200)
  const health = await response.json() as { storage?: { enabled?: boolean } }
  assert.equal(health.storage?.enabled, true)
  child.kill('SIGTERM')
  const exitCode = await new Promise<number | null>((resolve) => child.once('exit', resolve))
  assert.equal(exitCode, 0, `production process did not exit cleanly:\n${output}`)
  assert.equal(output.includes('server.shutdown.completed'), true)
  console.log('Production smoke passed: API listened, SQLite initialized, health responded, and SIGTERM completed cleanly.')
} finally {
  if (child.exitCode === null) child.kill('SIGKILL')
  rmSync(directory, { recursive: true, force: true })
}
