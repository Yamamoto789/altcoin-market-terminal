interface StatusProvider { status(): unknown }
interface OperationalProvider { operationalStatus(): unknown }

export interface OperationsDependencies {
  snapshot: StatusProvider & Partial<OperationalProvider>
  venueFeeds: { snapshot(): { venues: unknown[] }; operationalStatus?(): unknown } | null
  transport: StatusProvider | null
  opportunities: StatusProvider | null
  maintenance: StatusProvider | null
}

export class OperationsService {
  private readonly startedAt: number
  private shuttingDown = false
  private shutdownSignal: string | null = null

  constructor(private readonly dependencies: OperationsDependencies, private readonly now: () => number = Date.now) {
    this.startedAt = now()
  }

  beginShutdown(signal: string): void {
    this.shuttingDown = true
    this.shutdownSignal = signal
  }

  snapshot() {
    const at = this.now()
    const memory = process.memoryUsage()
    return {
      computedAt: at,
      process: {
        startedAt: this.startedAt, uptimeMs: Math.max(0, at - this.startedAt),
        pid: process.pid, nodeVersion: process.version,
        memoryBytes: { rss: memory.rss, heapUsed: memory.heapUsed, heapTotal: memory.heapTotal, external: memory.external },
        shuttingDown: this.shuttingDown, shutdownSignal: this.shutdownSignal,
      },
      snapshot: {
        health: this.dependencies.snapshot.status(),
        operations: this.dependencies.snapshot.operationalStatus?.() ?? null,
      },
      collection: this.dependencies.venueFeeds?.operationalStatus?.() ?? null,
      venues: this.dependencies.venueFeeds?.snapshot().venues ?? [],
      requests: this.dependencies.transport?.status() ?? [],
      opportunities: this.dependencies.opportunities?.status() ?? null,
      storageMaintenance: this.dependencies.maintenance?.status() ?? null,
      semantics: {
        countersResetOnRestart: true,
        errorsSanitized: true,
        containsCredentials: false,
        apiReadsTriggerExchangeRequests: false,
      },
    }
  }
}
