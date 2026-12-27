import { readFileSync } from 'node:fs'

const tag = process.argv[2]
const version = JSON.parse(readFileSync('package.json', 'utf8')).version
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'))
if (!/^v\d+\.\d+\.\d+$/.test(tag) || tag !== `v${version}` ||
    lock.version !== version || lock.packages[''].version !== version) {
  throw new Error('Tag, package and lockfile versions must match')
}

const sections = readFileSync('CHANGELOG.md', 'utf8').split(/^## /m)
const notes = sections.filter(section => section.startsWith(tag + ' ') || section.startsWith(tag + '\n'))
if (notes.length !== 1 || !notes[0].trim().includes('\n')) {
  throw new Error('Expected exactly one nonempty changelog entry for ' + tag)
}
console.log('## ' + notes[0].trim())
