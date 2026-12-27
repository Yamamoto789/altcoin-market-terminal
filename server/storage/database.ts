import { mkdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { migrate } from './migrations.ts'

export interface StorageConfig {
  path: string
  busyTimeoutMs: number
}

export class StorageInitializationError extends Error {
  constructor(public readonly databasePath: string, cause: unknown) {
    super(`Unable to initialize durable storage at ${databasePath}: ${cause instanceof Error ? cause.message : String(cause)}`, { cause })
    this.name = 'StorageInitializationError'
  }
}

export function storageConfigFromEnv(): StorageConfig {
  return {
    path: process.env.DATABASE_PATH ?? path.resolve('.data/deleveraging-monitor.sqlite'),
    busyTimeoutMs: Number(process.env.DATABASE_BUSY_TIMEOUT_MS ?? 5_000),
  }
}

export class StorageDatabase {
  readonly path: string
  private readonly database: DatabaseSync
  readonly schemaVersion: number

  constructor(config: StorageConfig) {
    this.path = config.path === ':memory:' ? config.path : path.resolve(config.path)
    let database: DatabaseSync | null = null
    try {
      if (this.path !== ':memory:') mkdirSync(path.dirname(this.path), { recursive: true })
      database = new DatabaseSync(this.path)
      database.exec('PRAGMA foreign_keys = ON')
      database.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(config.busyTimeoutMs))}`)
      database.exec('PRAGMA synchronous = NORMAL')
      database.exec('PRAGMA journal_mode = WAL')
      const check = database.prepare('PRAGMA quick_check').get() as { quick_check: string } | undefined
      if (check?.quick_check !== 'ok') throw new Error(`SQLite quick_check failed: ${check?.quick_check ?? 'no result'}`)
      this.schemaVersion = migrate(database)
      this.database = database
    } catch (error) {
      try { database?.close() } catch { /* preserve the initialization error */ }
      throw new StorageInitializationError(this.path, error)
    }
  }

  connection(): DatabaseSync {
    return this.database
  }

  transaction<T>(operation: () => T): T {
    if (this.database.isTransaction) return operation()
    this.database.exec('BEGIN IMMEDIATE')
    try {
      const result = operation()
      this.database.exec('COMMIT')
      return result
    } catch (error) {
      this.database.exec('ROLLBACK')
      throw error
    }
  }

  close(): void {
    this.database.close()
  }
}
