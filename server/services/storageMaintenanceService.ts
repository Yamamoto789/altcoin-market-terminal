import { operationalLog } from '../observability/operationalLog.ts'
import type { sampleCapacity } from '../storage/capacity.ts'
import type { RetentionPolicy, RetentionResult, StorageRepositories } from '../storage/types.ts'

export interface StorageMaintenanceConfig {
  minFreeBytes?: number
  intervalMs: number
  candleRetentionMs: number
  marketStructureRetentionMs: number
  liquidationRetentionMs: number
  venueHealthRetentionMs: number
  stressDiagnosticRetentionMs: number
  batchSize: number
}

const defaultReserve = 2 * 1024 ** 3
const day = 24 * 60 * 60_000

const positive = (value: string | undefined, fallback: number, minimum = 1) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= minimum ? parsed : fallback
}

export function storageMaintenanceConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StorageMaintenanceConfig {
  return {
    minFreeBytes: positive(env.STORAGE_MIN_FREE_BYTES, defaultReserve),
    intervalMs: positive(env.STORAGE_MAINTENANCE_INTERVAL_MS, 60 * 60_000, 60_000),
    candleRetentionMs: positive(env.CANDLE_RETENTION_MS, 30 * day),
    marketStructureRetentionMs: positive(env.MARKET_STRUCTURE_RETENTION_MS, 30 * day),
    liquidationRetentionMs: positive(env.LIQUIDATION_RETENTION_MS, 7 * day),
    venueHealthRetentionMs: positive(env.VENUE_HEALTH_RETENTION_MS, 30 * day),
    stressDiagnosticRetentionMs: positive(env.STRESS_DIAGNOSTIC_RETENTION_MS, 365 * day),
    batchSize: Math.floor(positive(env.STORAGE_RETENTION_BATCH_SIZE, 10_000)),
  }
}

export class StorageMaintenanceService {
  private capacity: (NonNullable<ReturnType<typeof sampleCapacity>> & {
    sampledAt: number; previousAt: number | null; changeBytes: number | null
    minFreeBytes: number; lowSpace: boolean
  }) | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private running = false
  private lastResult: RetentionResult | null = null
  private lastError: string | null = null
  private attempts = 0
  private successes = 0
  private failures = 0

  constructor(
    private readonly storage: StorageRepositories | null,
    private readonly config: StorageMaintenanceConfig = storageMaintenanceConfigFromEnv(),
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    if (!this.storage || this.timer) return
    this.run()
    this.timer = setInterval(() => this.run(), this.config.intervalMs)
    this.timer.unref?.()
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  run(): RetentionResult | null {
    if (!this.storage || this.running) return this.lastResult
    this.running = true
    this.attempts += 1
    const now = this.now()
    const policy: RetentionPolicy = {
      candleBefore: now - this.config.candleRetentionMs,
      marketStructureBefore: now - this.config.marketStructureRetentionMs,
      liquidationBefore: now - this.config.liquidationRetentionMs,
      venueHealthBefore: now - this.config.venueHealthRetentionMs,
      stressDiagnosticBefore: now - this.config.stressDiagnosticRetentionMs,
      batchSize: this.config.batchSize,
    }
    try {
      this.lastResult = this.storage.maintenance.prune(policy)
      this.lastError = null
      this.successes += 1
      return this.lastResult
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.failures += 1
      return this.lastResult
    } finally {
      this.running = false
      const sample = this.storage.maintenance.capacity()
      const previous = this.capacity
      const minFreeBytes = this.config.minFreeBytes ?? defaultReserve
      this.capacity = sample && {
        ...sample, sampledAt: now, previousAt: previous?.sampledAt ?? null,
        changeBytes: previous ? sample.databaseBytes + sample.walBytes - previous.databaseBytes - previous.walBytes : null,
        minFreeBytes, lowSpace: sample.availableBytes < minFreeBytes,
      }
      if (this.capacity?.lowSpace) operationalLog('WARN', 'storage.low_space', { ...this.capacity })
    }
  }

  status() {
    return { enabled: this.storage !== null, running: this.running, intervalMs: this.config.intervalMs,
      retentionMs: {
        candles: this.config.candleRetentionMs, marketStructure: this.config.marketStructureRetentionMs,
        liquidations: this.config.liquidationRetentionMs, venueHealth: this.config.venueHealthRetentionMs,
        stressDiagnostics: this.config.stressDiagnosticRetentionMs,
      }, batchSize: this.config.batchSize, attempts: this.attempts, successes: this.successes, failures: this.failures,
      capacity: this.capacity, lastResult: this.lastResult, lastError: this.lastError }
  }
}
