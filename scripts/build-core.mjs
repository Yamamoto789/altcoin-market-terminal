import { execFileSync } from 'node:child_process'
import { readFileSync, renameSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const root = fileURLToPath(new URL('../rust/market-core/', import.meta.url))
const target = 'wasm32-unknown-unknown'

function build(name, venues) {
  const destination = fileURLToPath(new URL('../server/compute/' + name, import.meta.url))
  const dir = venues ? 'target' : 'target/browser'
  const args = ['build', '--locked', '--offline', '--target-dir', dir, '--release', '--target', target]
  if (!venues) args.push('--no-default-features')
  execFileSync('cargo', args, { cwd: root, stdio: 'inherit' })
  const bytes = readFileSync(join(root, dir, target, 'release/market_core.wasm'))
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes))
  if (exports.abi_version() !== 1 || typeof exports.ema_suffix !== 'function'
    || (typeof exports.venue_scan === 'function') !== venues) throw new Error('Unexpected market-core ABI')
  const temp = destination + '.' + process.pid
  writeFileSync(temp, bytes)
  renameSync(temp, destination)
  console.log('Built ' + name + ' (' + bytes.length + ' bytes)')
}

build('market_core.wasm', true)
build('market_browser.wasm', false)
