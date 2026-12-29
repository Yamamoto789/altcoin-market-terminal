import { constants, zstdCompressSync, zstdDecompressSync } from 'node:zlib'

// Small records and legacy JSON stay readable. Large charts are encoded in
// the analysis worker before crossing the thread boundary.
export function encodeSnapshot(json: string): string {
  if (json.length < 4096) return json
  const compressed = zstdCompressSync(json, { params: { [constants.ZSTD_c_compressionLevel]: 1 } })
  const envelope = JSON.stringify({ amtZstd1: compressed.toString('base64') })
  return envelope.length < json.length ? envelope : json
}

export function decodeSnapshot(json: string): unknown {
  const value = JSON.parse(json)
  if (typeof value?.amtZstd1 !== 'string' || Object.keys(value).length !== 1) return value
  return JSON.parse(zstdDecompressSync(Buffer.from(value.amtZstd1, 'base64')).toString('utf8'))
}
