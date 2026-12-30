import './config/environment.ts'
import Fastify from 'fastify'
import { BinanceClient } from './binance/client.ts'
import { modelConfig } from './config/model.ts'
import { registerBookRoutes } from './api/bookRoutes.ts'
import { OrderArchive } from './storage/orderArchive.ts'
import { DepthArchive } from './storage/depthArchive.ts'
import { externalOrderSources } from './venues/orderSources.ts'
import { l3Symbols, RawOrderStream } from './venues/l3Stream.ts'
import { registerRoutes } from './api/routes.ts'
import { MarketDataCache } from './services/marketDataCache.ts'
import { SnapshotService } from './services/snapshotService.ts'
import { StorageDatabase, StorageInitializationError, createStorageRepositories, storageConfigFromEnv } from './storage/index.ts'
import { BinanceMarketStructureService, marketStructureConfigFromEnv } from './services/marketStructureService.ts'
import { FetchJsonTransport, venueHttpConfigFromEnv } from './venues/http.ts'
import { createVenueAdapters } from './venues/registry.ts'
import { MultiVenueFeedManager, multiVenueFeedConfigFromEnv } from './venues/feedManager.ts'
import { OpportunityService } from './services/opportunityService.ts'
import { StorageMaintenanceService, storageMaintenanceConfigFromEnv } from './services/storageMaintenanceService.ts'
import { OperationsService } from './services/operationsService.ts'
import { operationalLog } from './observability/operationalLog.ts'

const port = Number(process.env.API_PORT ?? 8787)
const host = process.env.API_HOST ?? '127.0.0.1'
const app = Fastify({ logger: false })
const venueHttp = new FetchJsonTransport(venueHttpConfigFromEnv({ timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit }))
const client = new BinanceClient({ transport: venueHttp, timeoutMs: modelConfig.requestTimeoutMs, retryLimit: modelConfig.retryLimit })
let database: StorageDatabase | null = null
try {
  database = new StorageDatabase(storageConfigFromEnv())
  operationalLog('INFO', 'storage.ready', { path: database.path, schemaVersion: database.schemaVersion })
} catch (error) {
  const message = error instanceof StorageInitializationError ? error.message : String(error)
  operationalLog('ERROR', 'storage.disabled', { error: message })
}
const repositories = database ? createStorageRepositories(database) : null
const cache = new MarketDataCache(client, modelConfig, repositories)
const marketStructure = new BinanceMarketStructureService(client, cache, repositories, marketStructureConfigFromEnv())
const service = new SnapshotService(cache, modelConfig, repositories, marketStructure)
operationalLog('INFO', 'compute.ready', { engine: service.computeEngine })
const feedConfig = multiVenueFeedConfigFromEnv()
const symbols = l3Symbols()
const sources = externalOrderSources()
let orderArchive: OrderArchive | null = null
let archive: DepthArchive | null = null
if (database) {
  const reserve = storageMaintenanceConfigFromEnv().minFreeBytes
  try {
    const path = database.path === ':memory:' ? database.path : database.path + '.l3.sqlite'
    orderArchive = new OrderArchive(path, (symbols.length > 0 || sources.some(s => s.url)) && process.env.VENUE_L3_RECORD !== 'false',
      Number(process.env.VENUE_L3_ARCHIVE_MIB), reserve)
  } catch { operationalLog('ERROR', 'orders.archive_unavailable', {}) }
  try {
    const path = database.path === ':memory:' ? database.path : database.path + '.l2.sqlite'
    archive = new DepthArchive(path, feedConfig.l2 && process.env.VENUE_L2_RECORD !== 'false',
      Number(process.env.VENUE_L2_ARCHIVE_MIB), reserve)
    feedConfig.record = archive.enabled ? archive.record : undefined
  } catch { operationalLog('ERROR', 'depth.archive_unavailable', {}) }
}
const recordOrders = orderArchive?.enabled ? orderArchive.record : undefined
const orders = [
  ...symbols.map(symbol => new RawOrderStream(symbol, undefined, Date.now, recordOrders)),
  ...sources.map(source => new RawOrderStream(source.market, undefined, Date.now, recordOrders, source)),
]
const venueFeeds = new MultiVenueFeedManager(createVenueAdapters(venueHttp), repositories, feedConfig)
const opportunities = new OpportunityService(venueFeeds, repositories)
const maintenance = new StorageMaintenanceService(repositories)
const operations = new OperationsService({ snapshot: service, venueFeeds, transport: venueHttp, opportunities, maintenance })

registerBookRoutes(app, archive, orders, orderArchive)
await registerRoutes(app, service, repositories, venueFeeds, opportunities, operations)

let shuttingDown = false
let snapshotStartup: Promise<void> | null = null
let venueFeedStartup: Promise<void> | null = null
const shutdown = async (signal: string) => {
  if (shuttingDown) return
  shuttingDown = true
  operations.beginShutdown(signal)
  operationalLog('INFO', 'server.shutdown.started', { signal })
  service.stop()
  opportunities.stop()
  venueFeeds.stop()
  for (const feed of orders) feed.stop()
  maintenance.stop()
  await app.close()
  await Promise.allSettled([
    snapshotStartup ?? Promise.resolve(), venueFeedStartup ?? Promise.resolve(), service.settle(),
  ])
  orderArchive?.close()
  archive?.close()
  database?.close()
  operationalLog('INFO', 'server.shutdown.completed', { signal })
  process.exitCode = 0
}
process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

await app.listen({ port, host })
operationalLog('INFO', 'server.listening', { host, port, storageEnabled: repositories !== null })
for (const feed of orders) feed.start()
snapshotStartup = service.start()
venueFeedStartup = venueFeeds.start().catch((error: unknown) => operationalLog('ERROR', 'venue_feeds.startup_failed', {
  error: error instanceof Error ? error.message : String(error),
}))
opportunities.start()
maintenance.start()
