import type { FastifyInstance } from 'fastify';
import {
  systemStatusSchema,
  type MonitorSnapshot,
  type RuntimeEvent,
  type SystemStatus
} from '@keeco/contracts';

export type SystemDatabaseStatus = 'disabled' | 'ready' | 'unavailable' | 'migration-required';

type MonitorObservation = Omit<RuntimeEvent, 'id' | 'sequence' | 'time'>;

/** The diagnostics port this surface needs; MonitorService satisfies it. */
export interface SystemSurfaceMonitor {
  readonly instanceId: string;
  readonly subscriberCount: number;
  snapshot(): MonitorSnapshot;
  subscribe(listener: () => void): () => void;
  record(observation: MonitorObservation): void;
}

/**
 * Facts the Web composition root resolves while wiring the platform. The
 * system surface owns presentation only: every capability state is decided by
 * the caller, so this module never branches on storage engines or host kind.
 */
export interface SystemSurfaceDeps {
  readonly monitor: SystemSurfaceMonitor;
  readonly database: () => Promise<SystemDatabaseStatus>;
  readonly publication: {
    readonly scope: string;
    readonly publishedCompositionId?: string;
    readonly head: (scope: string) => Promise<{ publicationId: string | null }>;
    /** Resolved at call time: the admission object is assigned late in startup. */
    readonly admission: () => {
      ownerFor(scope: string, publicationId: string): Promise<unknown>;
    } | null;
  };
  readonly releaseIdentity: () => Promise<string>;
  readonly cordisVersion: string;
  readonly compositionRevisionId: string;
  readonly ui: 'bundled' | 'not-imported' | 'dev-proxy';
  readonly startedAt: string;
  readonly startedAtMs: number;
  readonly hasPool: boolean;
  readonly model: {
    readonly databaseClient: boolean;
    readonly provider: { readonly protocol: string; readonly model: string } | null;
  };
  readonly modelCatalog: boolean;
  readonly gateway: {
    readonly keys: boolean;
    readonly usageLedger: boolean;
    readonly usageMeter: boolean;
  };
  readonly redis: boolean;
  readonly artifacts: { readonly configured: boolean; readonly description: string };
  readonly agentPlatform: boolean;
  readonly workflowAuthoring: boolean;
  readonly session: boolean;
  readonly sandbox: {
    readonly osIsolationActive: boolean;
    readonly remoteToolCount?: number;
    readonly configured?: { readonly toolCount: number; readonly isolation: string };
  };
  readonly identity: boolean;
  readonly documentHost: boolean;
  readonly officeHost: { readonly present: boolean; readonly released: boolean };
}

export async function buildSystemStatus(deps: SystemSurfaceDeps): Promise<SystemStatus> {
  const database = await deps.database();
  let admissionReady = true;
  if (database === 'ready') {
    const head = await deps.publication.head(deps.publication.scope);
    admissionReady = deps.publication.publishedCompositionId
      ? head.publicationId === deps.publication.publishedCompositionId &&
        Boolean(
          await deps.publication
            .admission()
            ?.ownerFor(deps.publication.scope, deps.publication.publishedCompositionId)
        )
      : head.publicationId === null;
  }
  const memory = process.memoryUsage();
  return systemStatusSchema.parse({
    name: 'KeeCo',
    version: await deps.releaseIdentity(),
    profile: 'foundation',
    ui: deps.ui,
    ready: (database === 'ready' || database === 'disabled') && admissionReady,
    startedAt: deps.startedAt,
    uptimeSeconds: (performance.now() - deps.startedAtMs) / 1000,
    nodeVersion: process.versions.node,
    cordisVersion: deps.cordisVersion,
    compositionRevisionId: deps.compositionRevisionId,
    instanceId: deps.monitor.instanceId,
    memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed },
    database,
    components: [
      {
        id: 'api',
        name: 'Platform API',
        state: 'active',
        description: 'HTTP / JSON · request identity · health'
      },
      {
        id: '@keeco/cordis',
        name: 'Cordis Runtime',
        state: 'active',
        description: 'Vendored Cordis kernel (local identity) · activation scope · cleanup'
      },
      {
        id: 'monitor',
        name: 'Runtime Monitor',
        state: 'active',
        description: 'Bounded diagnostics · SSE · L4 / L5'
      },
      {
        id: 'storage',
        name: 'PostgreSQL',
        state:
          database === 'ready' ? 'active' : database === 'disabled' ? 'disabled' : 'unavailable',
        description: 'Connection pool · forward-only migrations'
      },
      {
        id: 'harness',
        name: 'Native Harness',
        state: 'active',
        description: 'Run ledger · driver loop · local execution · recovery'
      },
      {
        id: 'model',
        name: 'Model Provider',
        state: deps.model.databaseClient || deps.model.provider ? 'active' : 'disabled',
        description: deps.model.databaseClient
          ? 'Database catalog · authorized per-call resolution · sealed credentials'
          : deps.model.provider
            ? `${deps.model.provider.protocol} · ${deps.model.provider.model} · YAML dev override`
            : 'Echo fallback · no provider configured'
      },
      {
        id: 'model-catalog',
        name: 'Model Catalog',
        state: deps.modelCatalog ? 'active' : 'disabled',
        description: deps.modelCatalog
          ? 'Database providers/models/routes/grants · masked write-only credentials'
          : deps.hasPool
            ? 'Disabled: secrets.masterKey not configured'
            : 'No database configured'
      },
      {
        id: 'gateway-admin',
        name: 'Gateway Admin',
        state: deps.gateway.keys && deps.gateway.usageLedger ? 'active' : 'disabled',
        description:
          deps.gateway.keys && deps.gateway.usageLedger
            ? 'API key lifecycle · usage ledger queries · tenant-scoped'
            : 'No database configured'
      },
      {
        id: 'metering',
        name: 'Usage Metering',
        state: deps.gateway.usageMeter ? 'active' : 'disabled',
        description: deps.gateway.usageMeter
          ? 'Metered model calls · durable outbox · backoff replay'
          : 'No database configured'
      },
      {
        id: 'quota',
        name: 'Gateway Quota',
        state: 'active',
        description: deps.redis
          ? 'Redis fixed windows · multi-instance safe'
          : 'In-memory windows · single-process only (redis not configured)'
      },
      {
        id: 'artifacts',
        name: 'Artifact Storage',
        state: deps.artifacts.configured ? 'active' : 'disabled',
        description: deps.artifacts.configured
          ? `Content-addressed blobs · idempotent upload · ${deps.artifacts.description}`
          : 'No database or artifacts backend configured'
      },
      {
        id: 'agent-platform',
        name: 'Agent Authoring',
        state: deps.agentPlatform ? 'active' : 'disabled',
        description: deps.agentPlatform
          ? 'Drafts CAS · editor view · revisions · admission/release lifecycle'
          : 'No database configured'
      },
      {
        id: 'workflow-authoring',
        name: 'Workflow Authoring',
        state: deps.workflowAuthoring ? 'active' : 'disabled',
        description: deps.workflowAuthoring
          ? 'Workflow drafts CAS · editor view · revision pins · agent binding'
          : 'No database configured'
      },
      {
        id: 'session',
        name: 'Session',
        state: deps.session ? 'active' : 'disabled',
        description: 'Conversation identity · membership · inputs · events'
      },
      {
        id: 'sandbox',
        name: 'Isolated Tool Host',
        state: deps.sandbox.osIsolationActive ? 'active' : 'disabled',
        description:
          deps.sandbox.remoteToolCount !== undefined
            ? `OpenSandbox · ${deps.sandbox.remoteToolCount} tools · denied egress`
            : deps.sandbox.configured
              ? `${deps.sandbox.configured.toolCount} tool(s) · isolation: ${deps.sandbox.configured.isolation} · scrubbed env`
              : 'No out-of-process tools configured'
      },
      {
        id: 'imports',
        name: 'Ecosystem Imports',
        state: 'active',
        description: 'DSH / Skills / MCP · static inspection · ledger records'
      },
      {
        id: 'identity',
        name: 'Identity',
        state: deps.identity ? 'active' : 'disabled',
        description: deps.identity
          ? 'Session-cookie auth · PG users/sessions · login throttling'
          : 'No database configured · auth endpoints report unavailable'
      },
      {
        id: 'document',
        name: 'Document',
        state: deps.documentHost ? 'active' : 'planned',
        description: deps.documentHost
          ? 'Host callbacks /host/v1 · revisions · proposals · receipts · attachments'
          : 'Content / revisions · proposals · receipts'
      },
      {
        id: 'office-cordis',
        name: 'Office Cordis Service',
        state: deps.officeHost.present && !deps.officeHost.released ? 'active' : 'disabled',
        description: deps.officeHost.present
          ? 'Trusted Cordis scope · Document-backed service · owned bounded compute'
          : 'Document or artifact authority unavailable'
      }
    ]
  });
}

export interface SystemSurfaceRoutesDeps {
  readonly status: () => Promise<SystemStatus>;
  readonly monitor: SystemSurfaceMonitor;
  /** Live SSE connections; the composition root closes them during preClose. */
  readonly streams: Set<() => void>;
}

export function registerSystemSurfaceRoutes(
  app: FastifyInstance,
  deps: SystemSurfaceRoutesDeps
): void {
  app.get('/health/live', async () => ({ status: 'alive' }));
  app.get('/health/ready', async (_request, reply) => {
    const current = await deps.status();
    return reply
      .code(current.ready ? 200 : 503)
      .send({ ready: current.ready, database: current.database, release: current.version });
  });
  app.get('/api/v1/system', async (request) => {
    deps.monitor.record({
      layer: 'L5',
      level: 'info',
      component: 'api',
      name: 'system.inspected',
      message: 'Platform status requested',
      requestId: request.id
    });
    return deps.status();
  });
  app.get('/api/v1/monitor/events', async () => deps.monitor.snapshot());
  app.get('/api/v1/monitor/stream', (request, reply) => {
    if (deps.streams.size >= 32 || deps.monitor.subscriberCount >= 32)
      return reply.code(503).send({
        error: {
          code: 'STREAM_LIMIT',
          message: 'Monitor stream limit reached',
          requestId: request.id
        }
      });
    reply.hijack();
    reply.raw.writeHead(200, {
      'content-type': 'text/event-stream',
      'cache-control': 'no-store',
      'x-accel-buffering': 'no',
      'x-request-id': request.id
    });
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let closed = false;
    let unsubscribe: () => void = () => {};
    const close = () => {
      if (closed) return;
      closed = true;
      if (heartbeat) clearInterval(heartbeat);
      unsubscribe();
      deps.streams.delete(close);
      reply.raw.end();
    };
    const send = () => {
      if (closed) return;
      const snapshot = deps.monitor.snapshot();
      // Each message replaces the diagnostic window. No claim of durable event replay.
      if (
        !reply.raw.write(
          `event: snapshot\nid: ${snapshot.cursor}\ndata: ${JSON.stringify(snapshot)}\n\n`
        )
      )
        close();
    };
    deps.streams.add(close);
    unsubscribe = deps.monitor.subscribe(send);
    reply.raw.on('close', close);
    send();
    if (!closed) {
      heartbeat = setInterval(() => {
        if (!reply.raw.write(': heartbeat\n\n')) close();
      }, 15000);
      heartbeat.unref();
    }
  });
}

export interface SystemSurfaceWarningFacts {
  readonly hasPool: boolean;
  readonly hasSecrets: boolean;
  readonly yamlModelOverride: boolean;
  readonly modelConfigured: boolean;
}

/** Startup diagnostics for composition facts the status document cannot show. */
export function recordSystemSurfaceWarnings(
  monitor: SystemSurfaceMonitor,
  facts: SystemSurfaceWarningFacts
): void {
  if (!facts.hasPool)
    monitor.record({
      layer: 'L3',
      level: 'warn',
      component: 'agent-runtime',
      name: 'store.memory_local',
      message: 'Run ledger is in-memory (no database configured): single local node only'
    });
  if (facts.hasPool && !facts.hasSecrets)
    monitor.record({
      layer: 'L3',
      level: 'warn',
      component: 'model-gateway',
      name: 'catalog.disabled_no_secrets',
      message:
        'Database configured but secrets.masterKey is not: the model catalog surface and database model resolution are disabled'
    });
  if (facts.yamlModelOverride)
    monitor.record({
      layer: 'L3',
      level: 'warn',
      component: 'model-gateway',
      name: 'model.yaml_override_ignored',
      message:
        'models.default is set but the database catalog is the model authority; the YAML block is ignored (dev override for catalog-less environments only)'
    });
  if (!facts.modelConfigured)
    monitor.record({
      layer: 'L3',
      level: 'warn',
      component: 'agent-runtime',
      name: 'model.not_configured',
      message:
        'No model provider configured: model execution is unavailable until a model is connected'
    });
}
