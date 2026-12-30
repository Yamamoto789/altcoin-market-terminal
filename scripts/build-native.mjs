import { execFileSync } from 'node:child_process'
import { existsSync, renameSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'

const cwd = fileURLToPath(new URL('../rust/market-core/', import.meta.url))
const headers = process.env.NODE_INCLUDE_DIR || resolve(dirname(process.execPath), '../include/node')
if (!existsSync(join(headers, 'node_api.h'))) throw new Error('Set NODE_INCLUDE_DIR to the directory containing node_api.h')
if (!['linux', 'darwin'].includes(process.platform)) throw new Error('Native builds support Linux and macOS. Use npm run build:core for Wasm.')
const destination = fileURLToPath(new URL('../server/compute/market_core.node', import.meta.url))
const temp = join(cwd, 'target', 'release', 'market-core-' + process.pid + '.node')
const flags = process.platform === 'darwin' ? ['-bundle', '-undefined', 'dynamic_lookup'] : ['-shared', '-ldl', '-lm', '-lpthread']
const options = { cwd, stdio: 'inherit' }
execFileSync('cargo', ['rustc', '--no-default-features', '--locked', '--offline', '--target-dir', 'target', '--release', '--lib', '--crate-type', 'staticlib'], options)
execFileSync('cc', ['-O3', '-fPIC', '-Wall', '-Werror', '-I', headers, 'native/addon.c', 'target/release/libmarket_core.a', ...flags, '-o', temp], options)
const probe = new Float64Array([4, 8, 0, 0])
if (!createRequire(import.meta.url)(temp).run(2, probe, 2, 0) || probe[3] !== 6) throw new Error('Native EMA probe failed')
renameSync(temp, destination)
console.log('Built and loaded native market_core.node')
