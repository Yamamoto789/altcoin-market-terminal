// The public route loads the full venue engine lazily, independently of the
// small analytics module on the overview. A source-only build still works.
const modules = import.meta.glob<string>('../../server/compute/market_core*.wasm',
  { eager: true, query: '?url&inline', import: 'default' })
const url = modules['../../server/compute/market_core.wasm']
let wasm: WebAssembly.Module | undefined
if (url && typeof WebAssembly !== 'undefined') {
  try {
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), c => c.charCodeAt(0))
    wasm = await WebAssembly.compile(bytes)
  } catch { /* TypeScript fallback */ }
}
export const loadMarketModule = () => wasm
export const bookMode = () => wasm ? 'wasm' : 'ts'

// Public Hyperliquid uses the uncompressed l2Book snapshot channel only.
export function inflateDepth(): never { throw new Error('Unsupported compressed depth') }

// Bitfinex checksums contain only ASCII digits, punctuation and exponents.
const table = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0)
  return n
})
export function crc32(text: string) {
  let crc = -1
  for (let i = 0; i < text.length; i++) crc = (crc >>> 8) ^ table[(crc ^ text.charCodeAt(i)) & 255]
  return ~crc
}
