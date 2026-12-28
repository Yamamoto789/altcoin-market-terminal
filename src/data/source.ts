export type DataSource = 'live' | 'mock' | 'public'

/**
 * Mock data is strictly opt-in. A missing, empty or misspelt setting resolves
 * to the live backend, so a build can never show invented figures by omission.
 */
export function resolveDataSource(value: string | undefined): DataSource {
  return value?.trim().toLowerCase() === 'mock' ? 'mock' : 'live'
}
