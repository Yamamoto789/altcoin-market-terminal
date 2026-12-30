// Node implementation of the small runtime boundary shared by both book streams.
import { inflateRawSync } from 'node:zlib'
export { crc32 } from 'node:zlib'
export { loadMarketModule } from './loadModule.ts'
export const bookMode = () => process.env.AMT_COMPUTE_ENGINE
export const inflateDepth = (raw: string) =>
  inflateRawSync(Buffer.from(raw, 'base64'), { maxOutputLength: 128 * 1024 }).toString('utf8')
