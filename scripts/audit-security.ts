import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' })
const files = listed.split('\0').filter(Boolean)
const findings: string[] = []
const secretRules: Array<[string, RegExp]> = [
  ['private-key', /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/],
  ['aws-access-key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['github-token', /\bgh[pousr]_[A-Za-z0-9_]{20,}\b/],
  ['openai-key', /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ['slack-token', /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/],
  ['google-api-key', /\bAIza[0-9A-Za-z_-]{30,}\b/],
]
const textFiles = new Map<string, string>()
for (const file of files) {
  if (file !== '.env.example' && (/(^|\/)\.env(?:\.|$)/.test(file) || /\.(?:pem|key|p12|pfx|jks)$/i.test(file) || /(^|\/)id_(?:rsa|ed25519)$/.test(file))) {
    findings.push(`tracked-sensitive-file:${file}`)
    continue
  }
  let content: string
  try { content = readFileSync(file, 'utf8') } catch { continue }
  if (content.includes('\0')) continue
  textFiles.set(file, content)
  for (const [rule, pattern] of secretRules) if (pattern.test(content)) findings.push(`${rule}:${file}`)
  if (file === '.env.example') {
    for (const line of content.split(/\r?\n/)) {
      const assignment = /^#?\s*([A-Z0-9_]*(?:KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL)[A-Z0-9_]*)=(.+)$/i.exec(line)
      if (assignment?.[2].trim()) findings.push(`nonempty-sensitive-example:${file}:${assignment[1]}`)
    }
  }
}

const allowedVite = new Set(['VITE_API_BASE_URL', 'VITE_DATA_SOURCE', 'VITE_PROXY_TARGET'])
for (const [file, content] of textFiles) {
  for (const match of content.matchAll(/\bVITE_[A-Z0-9_]+\b/g)) {
    if (!allowedVite.has(match[0])) findings.push(`frontend-env:${file}:${match[0]}`)
  }
}

const venueContract = readFileSync('server/venues/types.ts', 'utf8')
const routes = readFileSync('server/api/routes.ts', 'utf8')
const venueNetwork = files.filter((file) => file.startsWith('server/venues/') || file === 'server/binance/client.ts')
  .map((file) => textFiles.get(file) ?? '').join('\n')
for (const forbidden of ['placeOrder', 'cancelOrder', 'createOrder', 'submitOrder', 'privateStream', 'listenKey']) {
  if (venueContract.includes(forbidden) || routes.includes(forbidden)) findings.push(`execution-surface:${forbidden}`)
}
if (/\/api\/(?:orders?|positions?|accounts?|execution|trade)(?:\/|['"`])/.test(routes)) findings.push('execution-route:server/api/routes.ts')
if (/(?:Authorization|X-MBX-APIKEY|API_SECRET|SECRET_KEY)/i.test(venueNetwork)) findings.push('authenticated-venue-request:server/venues')

const dockerfile = readFileSync('Dockerfile', 'utf8')
if (/^COPY\s+\.\s+/m.test(dockerfile)) findings.push('docker-broad-copy:Dockerfile')
const gitignore = readFileSync('.gitignore', 'utf8')
assert.match(gitignore, /^\.env$/m)
assert.match(gitignore, /^\.env\.\*$/m)
assert.deepEqual(findings, [], `Security audit findings (values suppressed):\n${findings.join('\n')}`)

console.log(`Security audit passed: ${files.length} repository files checked; no credential signature, private key, frontend secret env, authenticated venue method, or execution surface found.`)
