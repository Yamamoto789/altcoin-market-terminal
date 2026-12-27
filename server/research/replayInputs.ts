import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import type { FactorEventAggregate } from './multiEventValidation.ts'

const directory = 'research/output/multi-event'
const reports = ['research-summary.json', 'events.csv', 'event-stress-diagnostics.csv', 'interaction-tests.csv']

// These three internal CSVs contain only identifiers, booleans and numeric values.
function parseRows(file: string, text: string, required: string[]): Record<string, string>[] {
  if (!text.trim()) return []
  const [header, ...lines] = text.trim().split(/\r?\n/)
  const columns = header.split(',')
  const missing = required.filter(name => !columns.includes(name))
  if (missing.length) throw new Error(`${file}: missing columns ${missing.join(', ')}`)
  return lines.map((line, index) => {
    const values = line.split(',')
    if (values.length !== columns.length) throw new Error(`${file}: malformed row ${index + 2}`)
    return Object.fromEntries(columns.map((key, i) => [key, values[i]]))
  })
}

/** Read and validate once, before creating an output directory or contacting Binance. */
export async function readDevelopmentReports(period: { from: number; to: number }) {
  const results = await Promise.allSettled(reports.map(file => readFile(path.join(directory, file), 'utf8')))
  const problems = results.flatMap((result, index) => result.status === 'rejected'
    ? [`  - ${directory}/${reports[index]} (${result.reason.code ?? 'unreadable'})`] : [])
  if (problems.length) throw new Error(`Missing or unreadable development reports. Restore the matching development run before replay:\n${problems.join('\n')}`)
  const [summary, events, diagnostics, interactions] = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
  const developmentSummary = JSON.parse(summary) as {
    dateRange: { from: number; to: number }; eventsDetected: number; eventsUsable: number; factorEventEqual: FactorEventAggregate[]
  }
  if (developmentSummary?.dateRange?.from !== period.from || developmentSummary.dateRange.to !== period.to) {
    throw new Error('research-summary.json: development date range does not match the frozen specification')
  }
  const developmentEvents = parseRows(reports[1], events, ['durationHours', 'detectedMedianDrawdownPct', 'universeSize'])
  const developmentDiagnostics = parseRows(reports[2], diagnostics, ['stressActive', 'medianDD'])
  const developmentInteractions = parseRows(reports[3], interactions, ['scope', 'hypothesis', 'evaluationHours', 'forwardHours', 'medianEventSpread'])
  if (!Array.isArray(developmentSummary.factorEventEqual) || !Number.isInteger(developmentSummary.eventsUsable)
    || developmentSummary.eventsUsable < 0 || developmentSummary.eventsUsable > developmentSummary.eventsDetected
    || developmentSummary.eventsDetected !== developmentEvents.length) {
    throw new Error('research-summary.json: invalid development results or inconsistent events.csv count')
  }
  if (!developmentDiagnostics.length) throw new Error('event-stress-diagnostics.csv: empty development diagnostics')
  if (developmentSummary.eventsUsable > 0 && !developmentInteractions.length) throw new Error('interaction-tests.csv: empty development interactions')
  return { developmentSummary, developmentEvents, developmentDiagnostics, developmentInteractions }
}

/** Inventory only. A non-empty directory cannot prove complete symbol or date coverage. */
export async function replayCacheInventory() {
  const roots = ['.cache/research/binance/15m', '.cache/research/data-vision/15m']
  return Promise.all(roots.map(async root => {
    try {
      const entries = await readdir(root, { recursive: true, withFileTypes: true })
      return { root, files: entries.filter(entry => entry.isFile() && entry.name.endsWith('.json')).length }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return { root, files: 0 }
    }
  }))
}
