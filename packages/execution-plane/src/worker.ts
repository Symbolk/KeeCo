import { createBudgetPlugin } from './budget-plugin.js';
import {
  CollaborationContextService,
  PgCollaborationStore,
  createCollaborationOutputPublisher
} from '@keeco/collaboration';
import type { AutomationHost, AutomationExecutionPort } from '@keeco/automation';
import { NativeAutomationExecution } from './automation.js';
import { agentContextConfigSchema, agentContextPlugin } from '@keeco/agent-context';
import { agentMemoryContributor } from './agent-memory-context.js';
import { createWorkerMemory } from './worker-memory.js';
import { createNativeAgentToolsPlugin } from './native-agent-tools.js';
import { createAgentDriverPlugin, createAgentLoopPlugin } from './agent-run-plugin.js';
import {
  BoundCredentialCodec,
  PgPolicyStore,
  PgWebSearchAudit,
  createWebSearchPlugin,
  createWebSearchUsageAdapter
} from '@keeco/websearch';
import { createPgRateWindows } from '@keeco/quota';
import { RedisNamespace, connectRedis, createRateLimiter } from '@keeco/redis';
import { PgUsageStore, PgUsageOutboxStore } from '@keeco/usage';
import { createGatewayTraceSink } from '@keeco/traces';
import { createGovernedDispatchModelClient } from './model-governance.js';
import { createCollaborationOfficeTarget } from './collaboration-office.js';
import { createDocumentPlugin, PgDocumentStore } from '@keeco/document';
import type { OfficeHost, OfficePluginOptions } from '@keeco/office';
import { DocumentHostAttachments } from './document-attachments.js';
import {
  createOfficePluginExecutorForHost,
  firstPartyOfficeAuthorizer,
  officeAttachmentsFromDocumentHost
} from './office.js';
import type { Pool } from 'pg';
import type { AppConfig } from '@keeco/config';
import type { Context, Fiber, Plugin } from 'cordis';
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
  runMatchesComposition,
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
import { createExecutionScopedTarget } from './execution-plugin-scope.js';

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
  /** Root Context belongs to application bootstrap, including programmatic hosts. */
  context: Context;
  config: AppConfig;
  /** Exact locally prepared publication; null is the unpublished static profile. */
  compositionAdmission?: { scope: string; localPublicationId: string | null };
  /** Bootstrap checks its exact local composition against the durable pointer. */
  beforePass?: (pool: Pool) => Promise<void>;
  /** Production bootstrap mounts trusted worker capabilities through its checked Loader profile. */
  mountCapability?: (
    scope: Context,
    registration: { name: string; plugin: Plugin; config?: unknown }
  ) => Promise<Fiber>;
  /** Application bootstrap owns official plugin composition and Fiber disposal. */
  mountAutomation?: (execution: AutomationExecutionPort, pool: Pool) => Promise<AutomationHost>;
  /** Production bootstrap mounts the trusted Cordis Office service and owns its Fiber. */
  mountOffice?: (options: OfficePluginOptions) => Promise<{
    host: OfficeHost;
    release(): Promise<void>;
  }>;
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
  const databaseConfig = config.database;
  if (config.artifacts && !options.mountOffice)
    throw new Error('Execution worker requires the application Cordis Office mount');
  if (!options.context) throw new Error('Execution worker requires the application Cordis Context');
  const log = options.onLog ?? (() => undefined);
  const pool = createPool(config.database, () => log('Database connection lost'));
  const runStore = new PgRunStore(pool, options.compositionAdmission);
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
  const budgetScope = options.context.isolate('budget').isolate('document');
  const budgetPlugin = createBudgetPlugin({
    windows: redisConnection
      ? createRateLimiter(redisConnection, new RedisNamespace(config.redis!.keyPrefix))
      : createPgRateWindows(pool),
    usage: { store: new PgUsageStore(pool), outbox: new PgUsageOutboxStore(pool) },
    pricing: catalogStore
      ? {
          pricingFor: async ({ tenantId, modelCatalogId }) =>
            modelCatalogId
              ? ((await catalogStore.getModel(tenantId, modelCatalogId))?.pricing ?? null)
              : null
        }
      : null,
    onError: log
  });
  const budgetFiber = options.mountCapability
    ? await options.mountCapability(budgetScope, {
        name: '@keeco/execution-plane/budget',
        plugin: budgetPlugin
      })
    : budgetScope.plugin(budgetPlugin);
  await budgetFiber;
  const budgetHost = budgetScope.budget;
  const quotaGuard = budgetHost.quota;
  const usageMeter = budgetHost.meter;
  const documentPlugin = createDocumentPlugin(new PgDocumentStore(pool));
  const documentFiber = options.mountCapability
    ? await options.mountCapability(budgetScope, {
        name: '@keeco/document',
        plugin: documentPlugin
      })
    : budgetScope.plugin(documentPlugin);
  await documentFiber;
  const documentHost = budgetScope.document;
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
  const officeOptions =
    artifacts && artifactMeta
      ? {
          store: documentHost.store,
          attachments: officeAttachmentsFromDocumentHost(
            new DocumentHostAttachments(artifacts, artifactMeta)
          ),
          installationAuthorizer: firstPartyOfficeAuthorizer()
        }
      : null;
  const officeMount = officeOptions ? await options.mountOffice!(officeOptions) : null;
  const office = officeMount ? createOfficePluginExecutorForHost(officeMount.host) : null;
  const collaborationOfficeTarget = officeOptions
    ? createCollaborationOfficeTarget({
        pool,
        invoke: async (context, operation, body, key) => {
          const mounted = await options.mountOffice!(officeOptions);
          let result: unknown;
          let invocationFailure: unknown;
          try {
            result = await mounted.host.invokeWithContext(context, operation, body, key);
          } catch (cause) {
            invocationFailure = cause;
          }
          let releaseFailure: unknown;
          try {
            await mounted.release();
            if (!mounted.host.released)
              throw new Error('Collaboration Office Cordis scope was not released');
          } catch (cause) {
            releaseFailure = cause;
          }
          if (invocationFailure && releaseFailure)
            throw new AggregateError(
              [invocationFailure, releaseFailure],
              'Collaboration Office invocation and scope release failed'
            );
          if (invocationFailure) throw invocationFailure;
          if (releaseFailure) throw releaseFailure;
          return result;
        }
      })
    : null;
  const targets: ExecutionTarget[] = [
    new LocalTrustedTarget(modelClient, builtinTestCapabilities()),
    createPluginTarget(office ? [office.executor] : []),
    ...(collaborationOfficeTarget ? [collaborationOfficeTarget] : []),
    ...(sandbox ? [sandbox] : [])
  ];

  // Binding authority over the SAME read adapters as the API (O06 parity).
  let resolver: ExecutionBindingAuthority | null = null;
  let lifecycle: AgentLifecycleService | null = null;
  let installedMcp: InstalledMcpOwner | null = null;
  let webAuthorization: IdentityAuthorizationService | null = null;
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
    webAuthorization = userAuthorization;
    const serviceAccounts = new ServiceAccountService({
      store: new PgServiceAccountStore(pool),
      authorization: userAuthorization,
      transactor: identityTransactor,
      audit: identityAudit
    });
    const pluginPlatformStore = new PgPluginPlatformStore(pool);
    if (artifacts && secretsBox) {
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
      standardPluginsRef.current = new StandardPluginService(pluginPlatformStore, {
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
      plugins: pluginPlatformStore,
      targets,
      scope
    });
  }

  // Execution-side Cordis composition root: every plugin dispatch composes an
  // isolated Fiber subtree scoped by the sealed binding digest and disposes it
  // after the attempt (docs/plans/2026-09-24-plugin-revision-cordis-design.md).
  // The application owns the root; this worker releases only its own fibers.
  const executionRoot = budgetScope;
  targets[1] = createExecutionScopedTarget({
    root: executionRoot,
    inner: targets[1]!,
    onScopeEvent: (event) =>
      log(
        `execution plugin scope ${event.kind}: ${event.scope} ${event.capabilityId}` +
          (event.message ? ` (${event.message})` : '')
      )
  });

  const collaborationStore = new PgCollaborationStore(pool);
  const collaborationContext = new CollaborationContextService(collaborationStore, {
    allowTrustedLocal: !resolver
  });
  const contextScope = executionRoot
    .isolate('agentContext')
    .isolate('nativeAgentTools')
    .isolate('agentRuns')
    .isolate('agentDriver')
    .isolate('websearch');
  const contextConfig = agentContextConfigSchema.parse(config.runtime.context);
  const contextFiber = options.mountCapability
    ? await options.mountCapability(contextScope, {
        name: '@keeco/agent-context',
        plugin: agentContextPlugin,
        config: contextConfig
      })
    : contextScope.plugin(agentContextPlugin, contextConfig);
  await contextFiber;
  const memory = options.trustedLocal ? null : createWorkerMemory(pool);
  if (memory) {
    contextFiber.ctx.effect(
      () =>
        contextScope.agentContext.addContributor(
          agentMemoryContributor(memory, collaborationStore)
        ),
      'worker-memory-context'
    );
    contextFiber.ctx.effect(
      () => async () => {
        memory.close();
        await memory.drain();
      },
      'worker-memory'
    );
  }
  const nonModelUsage = budgetHost.nonModel!;
  const webFiber =
    secretsBox && webAuthorization
      ? await (async () => {
          const plugin = createWebSearchPlugin({
            store: new PgPolicyStore(pool, databaseConfig.schema),
            audit: new PgWebSearchAudit(pool, databaseConfig.schema),
            credentials: new BoundCredentialCodec(secretsBox),
            usage: createWebSearchUsageAdapter(nonModelUsage.meter),
            rate: quotaGuard,
            authorization: {
              async authorize(actor, operation) {
                const decision = await webAuthorization!.authorize({
                  subjectId: actor.subject.id,
                  subjectKind: actor.subject.kind,
                  scope: { kind: 'tenant', tenantId: actor.tenantId },
                  permission:
                    operation === 'websearch.manage' ? 'websearch.manage' : 'workspace.access'
                });
                return decision.allowed;
              }
            }
          });
          return options.mountCapability
            ? options.mountCapability(contextScope, { name: '@keeco/websearch', plugin })
            : contextScope.plugin(plugin);
        })()
      : null;
  if (webFiber) await webFiber;
  const nativeToolPlugin = createNativeAgentToolsPlugin({
    store: runStore,
    memoryContexts: collaborationStore,
    ...(memory ? { memory: () => memory } : {}),
    ...(webFiber ? { web: () => contextScope.websearch.service } : {}),
    ...(resolver ? { instructions: () => resolver } : {})
  });
  const nativeToolFiber = options.mountCapability
    ? await options.mountCapability(contextScope, {
        name: '@keeco/execution-plane/native-tools',
        plugin: nativeToolPlugin
      })
    : contextScope.plugin(nativeToolPlugin);
  await nativeToolFiber;
  targets.push(contextScope.nativeAgentTools.target);
  const driverPlugin = createAgentDriverPlugin();
  const driverFiber = options.mountCapability
    ? await options.mountCapability(contextScope, {
        name: '@keeco/execution-plane/agent-driver',
        plugin: driverPlugin
      })
    : contextScope.plugin(driverPlugin);
  await driverFiber;
  const agentRunPlugin = createAgentLoopPlugin({
    contextReader: collaborationContext,
    store: runStore,
    targets,
    authority: config.runtime.authority,
    scope,
    principalScope: true,
    skipUnserviceable: true,
    history: createRunHistoryReader(runStore),
    ...(options.compositionAdmission
      ? {
          canServeRun: (run) =>
            runMatchesComposition(run, options.compositionAdmission!.localPublicationId)
        }
      : {}),
    workerId: config.runtime.workerId,
    leaseTtlMs: config.runtime.leaseTtlMs,
    maxConcurrentAttempts: config.runtime.maxConcurrentAttempts,
    ...(config.runtime.leaseRenewIntervalMs !== null
      ? { leaseRenewIntervalMs: config.runtime.leaseRenewIntervalMs }
      : {}),
    ...(resolver ? { resolver, revalidator: resolver, instructions: resolver } : {}),
    ...(options.onObservation ? { onObservation: options.onObservation } : {}),
    onModelDelta: createCollaborationOutputPublisher(collaborationStore)
  });
  const agentRunFiber = options.mountCapability
    ? await options.mountCapability(contextScope, {
        name: '@keeco/execution-plane/agent-runs',
        plugin: agentRunPlugin
      })
    : contextScope.plugin(agentRunPlugin);
  await agentRunFiber;
  const agentRunHost = contextScope.agentRuns;
  const service = agentRunHost.runs;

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
      let admitNewWork = true;
      try {
        await options.beforePass?.(pool);
      } catch {
        admitNewWork = false;
      }
      const automationFailures: unknown[] = [];
      const schedule = async () => {
        try {
          await automation?.runOnce();
        } catch (error) {
          automationFailures.push(error);
        }
      };
      if (admitNewWork) await schedule();
      if (admitNewWork && installedMcp) {
        const resumed = await installedMcp.resumeRecoverable();
        for (const failure of resumed.failed)
          log(`installed MCP resume failed (${failure.id}): ${failure.code}`);
      }
      await service.recover();
      const dispatched = await service.dispatchAll();
      if (admitNewWork) await schedule();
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
        // Borrowers release before the shared pool. A failed borrower must
        // remain visible but must not skip the pool's own release.
        let borrowerFailure: unknown;
        try {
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
              {
                name: 'agent-runs',
                close: async () => {
                  await agentRunFiber.dispose();
                  if (!agentRunHost.released) throw new Error('Agent run cleanup not confirmed');
                }
              },
              { name: 'native-agent-tools', close: () => nativeToolFiber.dispose() },
              { name: 'agent-context', close: () => contextFiber.dispose() },
              { name: 'agent-driver', close: () => driverFiber.dispose() },
              ...(webFiber ? [{ name: 'websearch', close: () => webFiber.dispose() }] : []),

              ...(officeMount
                ? [
                    {
                      name: 'office-cordis-fiber',
                      close: async () => {
                        await officeMount.release();
                        if (!officeMount.host.released)
                          throw new Error('Office Cordis resource release was not acknowledged');
                      }
                    }
                  ]
                : [])
            ],
            log
          );
        } catch (error) {
          borrowerFailure = error;
        }
        try {
          await reportResourceCleanup(
            [
              {
                name: 'document',
                close: async () => {
                  await documentHost.close();
                  await documentFiber.dispose();
                }
              },
              {
                name: 'budget',
                close: async () => {
                  await budgetHost.close();
                  await budgetFiber.dispose();
                }
              },
              ...(redisConnection ? [{ name: 'redis', close: () => redisConnection.close() }] : [])
            ],
            log
          );
        } catch (error) {
          borrowerFailure = borrowerFailure
            ? new AggregateError([borrowerFailure, error], 'Capability cleanup failed')
            : error;
        }
        let poolFailure: unknown;
        try {
          await reportResourceCleanup([{ name: 'pool', close: () => pool.end() }], log);
        } catch (error) {
          poolFailure = error;
        }
        if (borrowerFailure || poolFailure)
          throw new AggregateError(
            [borrowerFailure, poolFailure].filter((error) => error !== undefined),
            'Execution worker resource cleanup failed'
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
