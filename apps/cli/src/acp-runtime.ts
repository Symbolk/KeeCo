import type { AppConfig } from '@keeco/config';
import {
  AgentRunService,
  AnthropicMessagesModelAdapter,
  EchoModelAdapter,
  InMemoryRunStore,
  IsolatedProcessTarget,
  LocalTrustedTarget,
  OpenAIChatModelAdapter,
  PgRunStore,
  STDIO_PROFILE_ID,
  STDIO_PROFILE_VERSION,
  builtinTestCapabilities,
  createOsIsolatedAgentHost,
  createRunHistoryReader,
  type CredentialInjector,
  type IsolationProfileRequest,
  type ModelClient,
  type OsIsolatedAgentHostPort,
  type RunStore
} from '@keeco/agent-runtime';
import {
  InMemoryAcpProtocolStore,
  PgAcpProtocolStore,
  acpHostFromOsIsolatedPort,
  executionPrincipalFromTransport,
  type AcpAuthorizationPort,
  type AcpExternalAgentConfig,
  type AcpExternalAgentRegistry,
  type AcpProtocolStore
} from '@keeco/protocol-acp';
import { createPool } from '@keeco/storage';
import { createAcpServeRole, type AcpServeRole } from './acp.js';

/**
 * Production ACP CLI runtime (P25c / P07-L functional round).
 *
 * Configuration is the already-validated YAML object — this module reads
 * neither the process environment nor the disk. Isolation host construction
 * is fail-closed: unsupported platforms and memoryBytes-class requests are
 * refused by `createOsIsolatedAgentHost`, never caught and downgraded.
 */

export const ACP_CLI_USAGE =
  'Usage: acp serve [--config file]\n' +
  '       acp connect --peer <peerId> [--config file]\n' +
  '  serve   Agent role over process stdio (stdout = protocol only)\n' +
  '  connect spawn one approved untrusted peer through the OS-isolated host';

export function acpAuthorizationPort(): AcpAuthorizationPort {
  return {
    async authenticate() {
      // C4: metadata never resolves a principal. The host-minted admission
      // handle is the only trusted path for `acp serve`.
      return null;
    },
    async authorize() {
      return { allowed: true };
    },
    executionPrincipalOf: executionPrincipalFromTransport
  };
}

export function modelClientFromConfig(config: AppConfig): ModelClient {
  const provider = config.models?.default ?? null;
  if (!provider) return new EchoModelAdapter();
  return provider.protocol === 'anthropic.messages'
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
      });
}

function yamlCredentialInjector(values: Readonly<Record<string, string>>): CredentialInjector {
  return {
    async resolve(names) {
      const out: Record<string, string> = {};
      for (const name of names) {
        const value = values[name];
        if (value === undefined || value.length === 0)
          throw new Error(`isolation credential ${name} has no configured value`);
        out[name] = value;
      }
      return out;
    }
  };
}

export function isolationProfileFromConfig(
  isolation: NonNullable<NonNullable<AppConfig['acp']>['isolation']>
): IsolationProfileRequest {
  const limits = isolation.limits;
  const hasLimits =
    limits.cpuSeconds !== undefined ||
    limits.wallClockMs !== undefined ||
    limits.maxProcesses !== undefined;
  return {
    id: STDIO_PROFILE_ID,
    version: STDIO_PROFILE_VERSION,
    network: isolation.network === 'none' ? 'none' : { egress: isolation.network.egress },
    ...(hasLimits
      ? {
          limits: {
            ...(limits.cpuSeconds !== undefined ? { cpuSeconds: limits.cpuSeconds } : {}),
            ...(limits.wallClockMs !== undefined ? { wallClockMs: limits.wallClockMs } : {}),
            ...(limits.maxProcesses !== undefined ? { maxProcesses: limits.maxProcesses } : {})
          }
        }
      : {})
  };
}

export function createIsolationHostFromConfig(
  config: AppConfig,
  options: { onStderr?: (line: string) => void } = {}
): OsIsolatedAgentHostPort {
  const isolation = config.acp?.isolation;
  if (!isolation) {
    throw new Error(
      'Configure acp.isolation in YAML before spawning an untrusted ACP peer (OS isolation is required; a same-user subprocess is not a security boundary)'
    );
  }
  const credentialRefs = isolation.credentialRefs;
  return createOsIsolatedAgentHost({
    principal: {
      tenantId: config.runtime.tenantId,
      workspaceId: config.runtime.workspaceId,
      subject: `cli-acp:${config.acp?.serve?.subject.id ?? 'operator'}`,
      connectionId: 'cli-acp-host'
    },
    workspace: {
      root: isolation.workspaceRoot,
      ...(isolation.extraReadRoots.length > 0 ? { extraReadRoots: isolation.extraReadRoots } : {}),
      ...(isolation.extraWriteRoots.length > 0
        ? { extraWriteRoots: isolation.extraWriteRoots }
        : {})
    },
    profile: isolationProfileFromConfig(isolation),
    ...(credentialRefs.length > 0
      ? {
          credentialRefs,
          credentials: yamlCredentialInjector(isolation.credentials)
        }
      : {}),
    ...(isolation.allowedEnvKeys.length > 0 ? { allowedEnvKeys: isolation.allowedEnvKeys } : {}),
    ...(isolation.denyReadPaths.length > 0 ? { denyReadPaths: isolation.denyReadPaths } : {}),
    ...(options.onStderr ? { onStderr: options.onStderr } : {})
  });
}

export function peerRegistryFromConfig(config: AppConfig): AcpExternalAgentRegistry {
  const isolation = config.acp?.isolation ?? null;
  const peers: readonly AcpExternalAgentConfig[] = (config.acp?.peers ?? []).map((peer) => ({
    peerId: peer.peerId,
    name: peer.name,
    command: peer.command,
    args: peer.args,
    ...(Object.keys(peer.env).length > 0 ? { env: peer.env } : {}),
    ...(peer.cwd !== undefined ? { cwd: peer.cwd } : {}),
    trust: peer.trust,
    ...(isolation
      ? {
          isolation: {
            workspaceRoot: isolation.workspaceRoot,
            ...(isolation.extraReadRoots.length > 0
              ? { extraReadRoots: isolation.extraReadRoots }
              : {}),
            ...(isolation.extraWriteRoots.length > 0
              ? { extraWriteRoots: isolation.extraWriteRoots }
              : {}),
            ...(isolation.credentialRefs.length > 0
              ? { credentialRefs: isolation.credentialRefs }
              : {}),
            ...(isolation.denyReadPaths.length > 0
              ? { denyReadPaths: isolation.denyReadPaths }
              : {})
          }
        }
      : {})
  }));
  return {
    async get(peerId) {
      return peers.find((peer) => peer.peerId === peerId) ?? null;
    },
    async list() {
      return [...peers];
    }
  };
}

export interface AcpCliStores {
  readonly runStore: RunStore;
  readonly protocolStore: AcpProtocolStore;
  readonly pool: ReturnType<typeof createPool> | null;
}

export function createAcpCliStores(config: AppConfig, onLost: () => void): AcpCliStores {
  if (!config.database) {
    return {
      runStore: new InMemoryRunStore(),
      protocolStore: new InMemoryAcpProtocolStore(),
      pool: null
    };
  }
  const pool = createPool(config.database, onLost);
  return {
    runStore: new PgRunStore(pool),
    protocolStore: new PgAcpProtocolStore(pool, { schema: config.database.schema }),
    pool
  };
}

export interface AcpCliRuntime {
  readonly serve: AcpServeRole;
  readonly runService: AgentRunService;
  readonly stores: AcpCliStores;
  readonly isolationHost: OsIsolatedAgentHostPort | null;
  close(): Promise<void>;
}

export function createAcpCliRuntime(
  config: AppConfig,
  options: { diagnostics?: (line: string) => void; stores?: AcpCliStores } = {}
): AcpCliRuntime {
  const serveConfig = config.acp?.serve;
  if (!serveConfig) {
    throw new Error(
      'Configure acp.serve in YAML before `acp serve` (subject, agentInfo); a local process is not a principal'
    );
  }
  const diagnostics = options.diagnostics ?? (() => undefined);
  const stores =
    options.stores ?? createAcpCliStores(config, () => diagnostics('database connection lost'));
  const sandbox = config.sandbox
    ? new IsolatedProcessTarget({
        tools: config.sandbox.tools,
        timeoutMs: config.sandbox.timeoutMs,
        isolation: config.sandbox.isolation,
        readyTimeoutMs: config.sandbox.readyTimeoutMs,
        maxOutputBytes: config.sandbox.maxOutputBytes,
        denyReadPaths: config.sandbox.denyReadPaths,
        id: 'isolated-sandbox'
      })
    : null;
  const runService = new AgentRunService({
    store: stores.runStore,
    targets: [
      new LocalTrustedTarget(modelClientFromConfig(config), builtinTestCapabilities()),
      ...(sandbox ? [sandbox] : [])
    ],
    authority: config.runtime.authority,
    scope: { tenantId: config.runtime.tenantId, workspaceId: config.runtime.workspaceId },
    workerId: config.runtime.workerId,
    leaseTtlMs: config.runtime.leaseTtlMs,
    history: createRunHistoryReader(stores.runStore)
  });
  const serve = createAcpServeRole(
    {
      agentInfo: {
        name: serveConfig.agentInfo.name,
        version: serveConfig.agentInfo.version,
        ...(serveConfig.agentInfo.title !== undefined ? { title: serveConfig.agentInfo.title } : {})
      },
      profile: { agentKey: serveConfig.agentKey, tools: serveConfig.tools, agent: null },
      admissionTtlMs: serveConfig.admissionTtlMs,
      kickExecution: () => void runService.drain(50)
    },
    {
      authorization: acpAuthorizationPort(),
      runService,
      runStore: stores.runStore,
      protocolStore: stores.protocolStore,
      history: createRunHistoryReader(stores.runStore),
      executionScope: {
        tenantId: config.runtime.tenantId,
        workspaceId: config.runtime.workspaceId
      },
      observe: {
        observe: (event) => diagnostics(`acp: ${event.kind}`)
      }
    }
  );
  const isolationHost = config.acp?.isolation
    ? createIsolationHostFromConfig(config, { onStderr: diagnostics })
    : null;
  let closed = false;
  return {
    serve,
    runService,
    stores,
    isolationHost,
    async close() {
      if (closed) return;
      closed = true;
      await serve.role.close();
      if (isolationHost?.close) await isolationHost.close();
      if (stores.pool) await stores.pool.end();
    }
  };
}

export function isolationAdapterFromRuntime(runtime: AcpCliRuntime) {
  if (!runtime.isolationHost)
    throw new Error('acp.isolation is not configured; untrusted peers cannot be spawned');
  return acpHostFromOsIsolatedPort(runtime.isolationHost);
}
