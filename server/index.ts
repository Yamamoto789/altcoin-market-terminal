import Fastify from 'fastify'
import { BinanceClient } from './binance/client.ts'
import { modelConfig } from './config/model.ts'
import { registerRoutes } from './api/routes.ts'
import { MarketDataCache } from './services/marketDataCache.ts'
import { SnapshotService } from './services/snapshotService.ts'
import { StorageDatabase, StorageInitializationError, createStorageRepositories, storageConfigFromEnv } from './storage/index.ts'
import { BinanceMarketStructureService, marketStructureConfigFromEnv } from './services/marketStructureService.ts'
import { FetchJsonTransport, venueHttpConfigFromEnv } from './venues/http.ts'
import { createVenueAdapters } from './venues/registry.ts'
import { MultiVenueFeedManager, multiVenueFeedConfigFromEnv } from './venues/feedManager.ts'
import { OpportunityService } from './services/opportunityService.ts'
import { StorageMaintenanceService } from './services/storageMaintenanceService.ts'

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
const cache = new MarketDataCache(client, modelConfig, repositories)
const marketStructure = new BinanceMarketStructureService(client, cache, repositories, marketStructureConfigFromEnv())
const service = new SnapshotService(cache, modelConfig, repositories, marketStructure)
const venueHttp = new FetchJsonTransport(venueHttpConfigFromEnv({ timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit }))
const venueFeeds = new MultiVenueFeedManager(createVenueAdapters(venueHttp), repositories, multiVenueFeedConfigFromEnv())
const opportunities = new OpportunityService(venueFeeds, repositories)
const maintenance = new StorageMaintenanceService(repositories)

await registerRoutes(app, service, repositories, venueFeeds, opportunities)

const shutdown = async () => {
  service.stop()
  opportunities.stop()
  venueFeeds.stop()
  maintenance.stop()
  await app.close()
  database?.close()
  process.exit(0)
}
process.on('SIGINT', () => void shutdown())
process.on('SIGTERM', () => void shutdown())

await app.listen({ port, host })
console.log(`[api] listening on http://${host}:${port}`)
void service.start()
void venueFeeds.start().catch((error: unknown) => console.error(`[venue-feeds] startup failed: ${error instanceof Error ? error.message : String(error)}`))
opportunities.start()
maintenance.start()
