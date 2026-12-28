import { readFileSync } from 'node:fs'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }

// Change independently of the app release when recovery calculation semantics change.
// Frozen research protocols keep their own specId and specHash.
export const analysisVersions = Object.freeze({
  softwareVersion: manifest.version,
  modelVersion: 'recovery-1',
})
export const apiVersion = 1
