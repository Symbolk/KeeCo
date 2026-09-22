import { CollaborationContextService, PgCollaborationStore } from '@keeco/collaboration';
import type { AutomationHost, AutomationExecutionPort } from '@keeco/automation';
import { NativeAutomationExecution } from './automation.js';
import { agentContextConfigSchema, compactAgentContext } from '@keeco/agent-context';
import { QuotaGuard, createPgRateWindows } from '@keeco/quota';
import { RedisNamespace, connectRedis, createRateLimiter } from '@keeco/redis';
import {
  PgUsageStore,
  PgUsageOutboxStore,
  ResilientUsageStore,
  UsageOutboxFlusher,
  UsageMeter
} from '@keeco/usage';
import { createGatewayTraceSink } from '@keeco/traces';
import { createGovernedDispatchModelClient } from './model-governance.js';
import { PgDocumentStore } from '@keeco/document';
import { ComputeHost } from '@keeco/office';
import { DocumentHostAttachments } from './document-attachments.js';
import {
  createOfficePluginExecutor,
  firstPartyOfficeAuthorizer,
  officeAttachmentsFromDocumentHost
} from './office.js';
import type { Pool } from 'pg';
import type { AppConfig } from '@keeco/config';
import { createPool } from '@keeco/storage';
import {
  AgentRunService,
  AnthropicMessagesModelAdapter,
  EchoModelAdapter,
  ExecutionBindingAuthority,
  IsolatedProcessTarget,
  LocalTrustedTarget,
  OpenAIChatModelAdapter,
  PgRunStore,
  builtinTestCapabilities,
  createPluginTarget,
  createRunHistoryReader,
  type ExecutionTarget,
  type ModelClient,
  type ServiceObservation
} from '@keeco/agent-runtime';
import {
  IdentityAuthorizationService,
  IdentityService,
  LoginThrottle,
  PgIdentityAuditWriter,
  PgIdentityStore,
  PgIdentityTransactor,
  PgRoleDirectoryStore,
  PgServiceAccountStore,
  ServiceAccountService,
  INSTALLED_MCP_ACTION_PERMISSIONS,
  STANDARD_ACTION_PERMISSIONS
} from '@keeco/identity';
import { SecretsBox } from '@keeco/secrets';
import {
  PgGatewayApiKeyStore,
  PgModelCatalogStore,
  ProviderCredentialResolver,
  TenantScopeModelAccessPolicy,
  type ModelCatalogStore,
  type ModelPrincipal
} from '@keeco/model-gateway';
import { PgSkillStore, SkillService } from '@keeco/skills';
import {
  PluginPlatformService,
  PgPluginPlatformStore,
  StandardPluginService,
  type StandardAuthority
} from '@keeco/plugin-platform';
import {
  InstalledMcpOwner,
  PgInstalledMcpStore,
  PgMcpIntentStore,
  createMcpPluginExecutorResolver,
  type InstalledMcpPolicy
} from '@keeco/protocol-mcp';
import {
  ArtifactService,
  FsBlobStore,
  PgArtifactMetaStore,
  S3ArtifactBlobStore
} from '@keeco/artifacts';
import {
  AgentLifecycleService,
  CandidateConfigurationService,
  PgAgentPlatformStore
} from '@keeco/agent-platform';
import {
  accountAuthorityOf,
  agentPinAuthorityOf,
  artifactsSkillAccess,
  modelAuthorityOf,
  serviceAccountLivenessAuthorityOf,
  skillAuthorityOf
} from './adapters.js';

/**
 * O06/P17 independent execution worker. The API process and this worker are
 * two run forms of the SAME domain service: identical store contract
 * (PgRunStore), identical admission semantics (ExecutionBindingAuthority over
 * the same read adapters), identical dispatch model rule
 * (createDispatchModelClient — final-resolution seal check before the wire),
 * identical bounded concurrency and lease-renewal behavior (O05). Nothing
 * here re-implements admission, recovery or metering rules; the worker only
 * assembles dependencies from the same YAML configuration.
 *
 * Honest profile boundaries:
 * - The worker ALWAYS requires a database: an execution worker without the
 *   shared ledger is not a worker, it is a second in-process runtime.
 * - First-party Office is registered when its Document/artifact dependencies
 *   exist. Standard MCP components are recovered through the same owner and
 *   executor as the API when artifacts, secrets and identity are composed.
 *   Unsupported plugins remain unavailable; an executor alone grants nothing.
 * - Catalog model calls use shared authorization, quota, usage and trace
 *   decorators, with history and context assembled by the same domain ports.
 */

export interface ExecutionWorkerOptions {
  config: AppConfig;
  /** Application bootstrap owns official plugin composition and Fiber disposal. */
  mountAutomation?: (execution: AutomationExecutionPort, pool: Pool) => Promise<AutomationHost>;
  /**
   * Test/dev seam mirroring the API's options.modelClient: replaces the
   * catalog dispatch client entirely. Never set in production composition.
   */
  modelClient?: ModelClient;
  /**
   * Documented single-operator profile WITHOUT the binding authority (the
   * worker equivalent of the API's no-identity trusted-local profile):
   * submissions carry no sealed binding and dispatch skips revalidation.
   * Never combine with an authenticated deployment.
   */
  trustedLocal?: boolean;
  /** Observation sink; defaults to stderr JSON lines via runExecutionWorker. */
  onObservation?: (observation: ServiceObservation) => void;
  /** Infrastructure log sink (pool errors, sandbox events). */
  onLog?: (message: string) => void;
}

export interface ExecutionWorker {
  readonly service: AgentRunService;
  readonly pool: Pool;
  readonly automation: AutomationHost | null;
  /** One recover + bounded-concurrent dispatch pass (awaits started work). */
  runOnce(): Promise<number>;
  /** Starts the recover+dispatch tick loop; no-op when already running. */
  start(): void;
  readonly running: boolean;
  /**
   * Graceful drain (O02 ordering): stops the tick loop (no new claims after
   * the in-flight pass), waits out the current pass — dispatchAll already
   * awaits every attempt it started — then closes the pool. Leases of
   * anything still unsettled expire and are recovered by any live worker.
   */
  close(): Promise<void>;
}

const resolveDefaultIdentifier = async (
  store: ModelCatalogStore,
  principal: ModelPrincipal
): Promise<string> => {
  const preference =
    (await store.getPreference(principal.tenantId, principal.userId, 'tenant')) ??
    (await store.getPreference(principal.tenantId, principal.userId, 'personal'));
  if (preference) return preference.defaultModelId;
  const models = await store.listModels(principal.tenantId, {
    ownerUserId: null,
    status: 'enabled'
  });
  const first = models[0];
  if (!first)
    throw new Error(
      'No enabled platform model in the database catalog; add one via the model catalog API'
    );
  return first.modelId;
};

export async function composeExecutionWorker(
  options: ExecutionWorkerOptions
): Promise<ExecutionWorker> {
  const { config } = options;
  if (!config.database)
    throw new Error(
      'The execution worker requires database configuration in YAML; without the shared ledger it would be a second in-process runtime, not a worker'
    );
  const log = options.onLog ?? (() => undefined);
  const pool = createPool(config.database, () => log('Database connection lost'));
  const runStore = new PgRunStore(pool);
  const scope = { tenantId: config.runtime.tenantId, workspaceId: config.runtime.workspaceId };

  // Model client: the SAME dispatch rule as the API — per-generate principal
  // from the trusted invocation context, one authorized resolution, seal
  // check at the final resolution before the wire. The YAML models.default
  // block stays the explicit dev override for catalog-less environments;
  // echo remains the labeled development stand-in.
  const secretsBox = config.secrets
    ? new SecretsBox({
        ...(config.secrets.masterKey !== undefined ? { masterKey: config.secrets.masterKey } : {}),
        previousMasterKeys: config.secrets.previousMasterKeys,
        allowDevFallback: config.secrets.allowDevFallback
      })
    : null;
  const catalogStore = secretsBox ? new PgModelCatalogStore(pool) : null;
  const catalogCredentials = secretsBox ? new ProviderCredentialResolver(secretsBox) : null;
  const modelPolicy = catalogStore ? new TenantScopeModelAccessPolicy(catalogStore) : null;
  const fallbackPrincipal: ModelPrincipal = {
    tenantId: config.runtime.tenantId,
    userId: config.runtime.workerId
  };
  const provider = catalogStore ? null : (config.models?.default ?? null);
  const redisConnection = config.redis
    ? await connectRedis({
        address: config.redis.address,
        ...(config.redis.password ? { password: config.redis.password } : {}),
        database: config.redis.database,
        tls: config.redis.tls,
        connectTimeoutMs: config.redis.connectTimeoutMs
      })
    : null;
  const quotaGuard = new QuotaGuard(
    redisConnection
      ? createRateLimiter(redisConnection, new RedisNamespace(config.redis!.keyPrefix))
      : createPgRateWindows(pool)
  );
  const usageOutbox = new PgUsageOutboxStore(pool);
  const usageLedger = new ResilientUsageStore(new PgUsageStore(pool), usageOutbox);
  const usageFlusher = new UsageOutboxFlusher(usageOutbox, usageLedger);
  const usageMeter = new UsageMeter(
    usageLedger,
    catalogStore
      ? {
          pricingFor: async ({ tenantId, modelCatalogId }) =>
            modelCatalogId
              ? ((await catalogStore.getModel(tenantId, modelCatalogId))?.pricing ?? null)
              : null
        }
      : null
  );
  const traceSink = createGatewayTraceSink(pool);
  const modelClient: ModelClient =
    options.modelClient ??
    (catalogStore && catalogCredentials && modelPolicy
      ? createGovernedDispatchModelClient({
          quotaGuard,
          usageMeter,
          traceSink,
          onError: log,
          store: catalogStore,
          policy: modelPolicy,
          credentials: catalogCredentials,
          fallbackPrincipal,
          resolveDefaultIdentifier
        })
      : provider
        ? provider.protocol === 'anthropic.messages'
          ? new AnthropicMessagesModelAdapter({
              baseUrl: provider.baseUrl,
              model: provider.model,
              apiKey: provider.apiKey,
              timeoutMs: provider.timeoutMs,
              maxTokens: provider.maxTokens,
              id: `provider:${provider.protocol}`
            })
          : new OpenAIChatModelAdapter({
              baseUrl: provider.baseUrl,
              model: provider.model,
              apiKey: provider.apiKey,
              timeoutMs: provider.timeoutMs,
              maxTokens: provider.maxTokens,
              id: `provider:${provider.protocol}`
            })
        : new EchoModelAdapter());

  // Tool code runs in an isolated child process, never in the worker itself —
  // same rule and same configuration surface as the API composition.
  const sandbox = config.sandbox
    ? new IsolatedProcessTarget({
        tools: config.sandbox.tools,
        timeoutMs: config.sandbox.timeoutMs,
        isolation: config.sandbox.isolation,
        readyTimeoutMs: config.sandbox.readyTimeoutMs,
        maxOutputBytes: config.sandbox.maxOutputBytes,
        denyReadPaths: config.sandbox.denyReadPaths,
        id: 'isolated-sandbox',
        onEvent: (name, message) => log(`sandbox ${name}: ${message}`)
      })
    : null;
  const artifactMeta = config.artifacts ? new PgArtifactMetaStore(pool) : null;
  const blobStore =
    config.artifacts === null
      ? null
      : config.artifacts.s3 !== null
        ? new S3ArtifactBlobStore(config.artifacts.s3)
        : config.artifacts.directory !== null
          ? new FsBlobStore(config.artifacts.directory)
          : null;
  const artifacts = artifactMeta && blobStore ? new ArtifactService(artifactMeta, blobStore) : null;
  const officeCompute = artifacts ? new ComputeHost() : null;
  const office =
    artifacts && artifactMeta && officeCompute
      ? createOfficePluginExecutor({
          store: new PgDocumentStore(pool),
          attachments: officeAttachmentsFromDocumentHost(
            new DocumentHostAttachments(artifacts, artifactMeta)
          ),
          compute: (job, signal) => officeCompute.run(job, signal),
          installationAuthorizer: firstPartyOfficeAuthorizer()
        })
      : null;
  const targets: ExecutionTarget[] = [
    new LocalTrustedTarget(modelClient, builtinTestCapabilities()),
    createPluginTarget(office ? [office.executor] : []),
    ...(sandbox ? [sandbox] : [])
  ];

  // Binding authority over the SAME read adapters as the API (O06 parity).
  let resolver: ExecutionBindingAuthority | null = null;
  let lifecycle: AgentLifecycleService | null = null;
  let installedMcp: InstalledMcpOwner | null = null;
  if (!options.trustedLocal) {
    const identityStore = new PgIdentityStore(pool);
    const identity = new IdentityService({
      store: identityStore,
      tenantId: config.runtime.tenantId,
      sessionTtlMs: config.identity.sessionTtlMs,
      rememberMeTtlMs: config.identity.rememberMeTtlMs,
      throttle: new LoginThrottle({
        maxAttempts: config.identity.maxLoginAttempts,
        lockoutMs: config.identity.lockoutMs
      }),
      legacyPasswordPepper: config.identity.legacyPasswordPepper
    });
    const identityTransactor = new PgIdentityTransactor(pool);
    const identityAudit = new PgIdentityAuditWriter();
    const userAuthorization = new IdentityAuthorizationService({
      users: identityStore,
      directory: new PgRoleDirectoryStore(pool),
      transactor: identityTransactor,
      audit: identityAudit
    });
    const serviceAccounts = new ServiceAccountService({
      store: new PgServiceAccountStore(pool),
      authorization: userAuthorization,
      transactor: identityTransactor,
      audit: identityAudit
    });
    if (artifacts && secretsBox) {
      const standardStore = new PgPluginPlatformStore(pool);
      const standardAuthority: StandardAuthority = {
        authorize: (actor, action, _target) =>
          userAuthorization
            .authorize({
              subjectId: actor.subjectId,
              subjectKind: actor.subjectKind,
              scope: { kind: 'tenant', tenantId: actor.tenantId },
              permission: STANDARD_ACTION_PERMISSIONS[action]
            })
            .then((decision) => decision.allowed)
      };
      const mcpPolicy: InstalledMcpPolicy = {
        activationPrincipal: (context) =>
          Promise.resolve({
            tenantId: context.actor.tenantId,
            workspaceId: scope.workspaceId,
            subjectId: context.actor.subjectId,
            subjectKind: context.actor.subjectKind,
            source: 'trusted-local'
          }),
        authorize: ({ principal, operation }) =>
          userAuthorization
            .authorize({
              subjectId: principal.subjectId,
              subjectKind: principal.subjectKind,
              scope: { kind: 'tenant', tenantId: principal.tenantId },
              permission: INSTALLED_MCP_ACTION_PERMISSIONS[operation]
            })
            .then((decision) => decision.allowed)
      };
      const standardPluginsRef: { current: StandardPluginService | null } = { current: null };
      installedMcp = new InstalledMcpOwner({
        store: new PgInstalledMcpStore(pool),
        platform: {
          inspect: (actor, id) => {
            const service = standardPluginsRef.current;
            if (!service) throw new Error('Standard plugin service is not assembled');
            return service.inspect(actor, id);
          },
          authorizeComponent: (actor, id, componentId, expected, digest) => {
            const service = standardPluginsRef.current;
            if (!service) throw new Error('Standard plugin service is not assembled');
            return service.authorizeComponent(actor, id, componentId, expected, digest);
          }
        },
        artifacts,
        policy: mcpPolicy,
        secrets: secretsBox,
        intents: new PgMcpIntentStore(pool),
        limits: { closeTimeoutMs: 5_000 },
        ownerLeaseTtlMs: 30_000,
        ownerLeaseRenewMs: 5_000,
        onOwnerDiagnostic: (event) =>
          log(`installed MCP ${event.name} (${event.bindingId}): ${event.message}`)
      });
      standardPluginsRef.current = new StandardPluginService(standardStore, {
        artifacts,
        authority: standardAuthority,
        owners: { 'mcp-server': installedMcp }
      });
      targets[1] = createPluginTarget(office ? [office.executor] : [], 'plugin-platform', [
        createMcpPluginExecutorResolver(installedMcp)
      ]);
    }
    const agentPlatformStore = new PgAgentPlatformStore(pool);
    lifecycle = new AgentLifecycleService(agentPlatformStore);
    const skills = new SkillService(
      new PgSkillStore(pool),
      undefined,
      artifacts ? artifactsSkillAccess(artifacts) : undefined
    );
    resolver = new ExecutionBindingAuthority({
      account: accountAuthorityOf(identity),
      services: serviceAccountLivenessAuthorityOf(
        serviceAccounts.authority,
        new PgGatewayApiKeyStore(pool)
      ),
      agents: agentPinAuthorityOf(lifecycle, new CandidateConfigurationService(agentPlatformStore)),
      // REQUIRED fail-closed: an authenticated worker without the catalog
      // authority refuses every submission — never degrades to echo.
      model:
        catalogStore && modelPolicy
          ? modelAuthorityOf(catalogStore, modelPolicy, catalogCredentials)
          : null,
      skills: skillAuthorityOf(skills),
      plugins: new PluginPlatformService(new PgPluginPlatformStore(pool)),
      targets,
      scope
    });
  }

  usageFlusher.start();
  const collaborationContext = new CollaborationContextService(new PgCollaborationStore(pool), {
    allowTrustedLocal: !resolver
  });
  const service = new AgentRunService({
    contextReader: collaborationContext,
    store: runStore,
    targets,
    authority: config.runtime.authority,
    scope,
    principalScope: true,
    skipUnserviceable: true,
    history: createRunHistoryReader(runStore),
    context: {
      assemble: async (request) => compactAgentContext(request, agentContextConfigSchema.parse({}))
    },
    workerId: config.runtime.workerId,
    leaseTtlMs: config.runtime.leaseTtlMs,
    maxConcurrentAttempts: config.runtime.maxConcurrentAttempts,
    ...(config.runtime.leaseRenewIntervalMs !== null
      ? { leaseRenewIntervalMs: config.runtime.leaseRenewIntervalMs }
      : {}),
    ...(resolver ? { resolver, revalidator: resolver, instructions: resolver } : {}),
    ...(options.onObservation ? { onObservation: options.onObservation } : {})
  });

  const automation =
    options.mountAutomation && resolver && lifecycle
      ? await options.mountAutomation(
          new NativeAutomationExecution({
            pool,
            ledger: runStore,
            runs: service,
            resolver,
            lifecycle,
            workspaceId: scope.workspaceId
          }),
          pool
        )
      : null;
  let interval: ReturnType<typeof setInterval> | null = null;
  let pass: Promise<void> = Promise.resolve();
  let closed = false;
  let closing: Promise<void> | null = null;
  const tickMs = Math.max(5_000, Math.floor(config.runtime.leaseTtlMs / 2));
  const enqueuePass = (): Promise<number> => {
    if (closed) return Promise.reject(new Error('Execution worker is closed'));
    const next = pass.then(async () => {
      const automationFailures: unknown[] = [];
      const schedule = async () => {
        try {
          await automation?.runOnce();
        } catch (error) {
          automationFailures.push(error);
        }
      };
      await schedule();
      if (installedMcp) {
        const resumed = await installedMcp.resumeRecoverable();
        for (const failure of resumed.failed)
          log(`installed MCP resume failed (${failure.id}): ${failure.code}`);
      }
      await service.recover();
      const dispatched = await service.dispatchAll();
      await schedule();
      if (automationFailures.length)
        throw new AggregateError(
          automationFailures,
          'Automation remains recoverable; native dispatch completed'
        );
      return dispatched;
    });
    pass = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  };
  // Single-flight ticks (same shape as the API pump): a slow pass never
  // stacks overlapping loops; one follow-up runs when a tick arrived
  // mid-pass. EVERY pass — interval or immediate — lands in `pass`, which is
  // what close() waits out before ending the pool.
  let ticking = false;
  let again = false;
  const kick = (): void => {
    if (closed) return;
    if (ticking) {
      again = true;
      return;
    }
    ticking = true;
    void (async () => {
      try {
        do {
          again = false;
          await enqueuePass();
        } while (again && !closed);
      } catch (error) {
        log(`worker tick failed: ${error instanceof Error ? error.message : 'unknown'}`);
      } finally {
        ticking = false;
      }
    })();
  };
  const worker: ExecutionWorker = {
    service,
    pool,
    automation,
    get running() {
      return interval !== null;
    },
    async runOnce() {
      return enqueuePass();
    },
    start() {
      if (interval !== null || closed) return;
      interval = setInterval(kick, tickMs);
      // An immediate first pass: submitted work must not wait one full tick.
      kick();
    },
    close() {
      if (closing) return closing;
      closing = (async () => {
        closed = true;
        if (interval !== null) {
          clearInterval(interval);
          interval = null;
        }
        // Wait out the in-flight pass; dispatchAll inside it has already
        // awaited every attempt it started (O05 drain semantics).
        await pass;
        const automationRelease = await Promise.allSettled([automation?.close()]);
        // MCP release persists a suspended binding and confirms transport
        // cleanup. The shared pool must stay open until that receipt settles.
        const mcpRelease = installedMcp ? await Promise.allSettled([installedMcp.close()]) : [];
        let flushFailure: unknown;
        try {
          await usageFlusher.close();
        } catch (error) {
          flushFailure = error;
        }
        // F4: the sandbox owns a child process tree — its close must confirm
        // containment and a failure must stay visible, never masked by (or
        // masking) the pool ending. Every owned resource reports its release.
        await reportResourceCleanup(
          [
            ...automationRelease.flatMap((result) =>
              result.status === 'rejected'
                ? [
                    {
                      name: 'automation',
                      close: async () => {
                        throw result.reason;
                      }
                    }
                  ]
                : []
            ),
            ...(flushFailure
              ? [
                  {
                    name: 'usage-flusher',
                    close: async () => {
                      throw flushFailure;
                    }
                  }
                ]
              : []),
            ...mcpRelease.flatMap((result) =>
              result.status === 'rejected'
                ? [
                    {
                      name: 'installed-mcp',
                      close: async () => {
                        throw result.reason;
                      }
                    }
                  ]
                : []
            ),
            ...(sandbox ? [{ name: 'sandbox', close: () => sandbox.close() }] : []),
            ...(office && officeCompute
              ? [
                  {
                    name: 'office',
                    close: async () => {
                      await reportResourceCleanup(
                        [
                          { name: 'office-service', close: () => office.close() },
                          { name: 'office-compute', close: () => officeCompute.dispose() }
                        ],
                        log
                      );
                    }
                  }
                ]
              : []),
            ...(redisConnection ? [{ name: 'redis', close: () => redisConnection.close() }] : []),
            { name: 'pool', close: () => pool.end() }
          ],
          log
        );
      })();
      return closing;
    }
  };
  return worker;
}

/**
 * F4 resource-release accounting: every owned resource's close is awaited,
 * every failure is reported by resource NAME and the aggregate failure
 * propagates — a cleanup failure is a visible fact, never a swallowed one.
 */
export async function reportResourceCleanup(
  resources: { name: string; close: () => Promise<unknown> }[],
  log: (message: string) => void
): Promise<void> {
  const results = await Promise.allSettled(resources.map((resource) => resource.close()));
  const failed: { name: string; reason: unknown }[] = [];
  results.forEach((result, index) => {
    if (result.status === 'rejected')
      failed.push({ name: resources[index]!.name, reason: result.reason });
  });
  if (failed.length === 0) return;
  for (const failure of failed)
    log(
      `resource cleanup failed (${failure.name}): ${
        failure.reason instanceof Error ? failure.reason.message : String(failure.reason)
      }`
    );
  throw new AggregateError(
    failed.map((failure) => failure.reason),
    `Resource cleanup failed: ${failed.map((failure) => failure.name).join(', ')}`
  );
}

/**
 * CLI entry: compose, start, and run until SIGINT/SIGTERM, then drain in the
 * O02 order (stop claiming → in-flight converges → infrastructure closes).
 * Returns the process exit code.
 */
export async function runExecutionWorker(options: ExecutionWorkerOptions): Promise<number> {
  const log = options.onLog ?? ((message: string) => console.error(message));
  const worker = await composeExecutionWorker({ ...options, onLog: log });
  worker.start();
  log(
    `execution worker started (workerId=${options.config.runtime.workerId}, tick=${Math.max(
      5_000,
      Math.floor(options.config.runtime.leaseTtlMs / 2)
    )}ms, concurrency=${options.config.runtime.maxConcurrentAttempts})`
  );
  return new Promise<number>((resolve) => {
    let stopping = false;
    const stop = (signal: string) => {
      if (stopping) return;
      stopping = true;
      log(`received ${signal}; draining in-flight attempts before exit`);
      void worker.close().then(
        () => {
          log('execution worker drained and stopped');
          resolve(0);
        },
        (error: unknown) => {
          log(`worker shutdown failed: ${error instanceof Error ? error.message : 'unknown'}`);
          resolve(1);
        }
      );
    };
    process.once('SIGINT', () => stop('SIGINT'));
    process.once('SIGTERM', () => stop('SIGTERM'));
  });
}
