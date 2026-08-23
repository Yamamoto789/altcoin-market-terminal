import Fastify from 'fastify'
import { BinanceClient } from './binance/client.ts'
import { modelConfig } from './config/model.ts'
import { registerRoutes } from './api/routes.ts'
import { MarketDataCache } from './services/marketDataCache.ts'
import { SnapshotService } from './services/snapshotService.ts'
import { StorageDatabase, StorageInitializationError, createStorageRepositories, storageConfigFromEnv } from './storage/index.ts'

const port = Number(process.env.API_PORT ?? 8787)
const host = process.env.API_HOST ?? '127.0.0.1'
const app = Fastify({ logger: false })
const client = new BinanceClient({ timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit })
let database: StorageDatabase | null = null
try {
  database = new StorageDatabase(storageConfigFromEnv())
  console.log(`[storage] ready path=${database.path} schema=${database.schemaVersion}`)
} catch (error) {
  const message = error instanceof StorageInitializationError ? error.message : String(error)
  console.error(`[storage] disabled: ${message}`)
}
const repositories = database ? createStorageRepositories(database) : null
const service = new SnapshotService(new MarketDataCache(client, modelConfig, repositories), modelConfig, repositories)

await registerRoutes(app, service, repositories)

const shutdown = async () => {
  service.stop()
  await app.close()
  database?.close()
  process.exit(0)
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())

await app.listen({ port, host })
console.log(`[api] listening on http://${host}:${port}`)
void service.start()
