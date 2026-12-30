import { readFileSync } from 'node:fs'

export function loadMarketModule(mode = process.env.AMT_COMPUTE_ENGINE ?? 'auto',
  path = new URL('./market_core.wasm', import.meta.url)): WebAssembly.Module | undefined {
  if (mode === 'ts') return
  if (mode !== 'auto' && mode !== 'wasm' && mode !== 'native') throw new Error('AMT_COMPUTE_ENGINE must be auto, native, ts or wasm')
  try {
    return new WebAssembly.Module(readFileSync(path))
  } catch (error) {
    if (mode === 'auto' && (error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
}
