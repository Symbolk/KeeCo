import type { PgRunStore } from '@keeco/agent-runtime';
import {
  capabilityForBinding,
  capabilityForContexts,
  type SystemCapability,
  type SystemCapabilitySource
} from './system-capability-catalog.js';
import { workManagementIds } from '@keeco/plugins/builtin/work-management';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import type { AccountParticipationService, IdentityAuthentication } from '@keeco/identity';
import { permissionDigest, permissionSource } from '@keeco/plugins/builtin/permissions';
import { directoryCapabilityDefinitions } from '@keeco/plugins/builtin/directory/capabilities';
import { knowledgeCapabilityDefinitions } from '@keeco/plugins/builtin/knowledge/capabilities';
import {
  toolUserArguments,
  type RunRecord,
  type ExecutionPrincipal
} from '@keeco/agent-runtime/portable';
import type { Pool, PoolClient } from 'pg';
import { SESSION_INTERNAL_TOOLS, isOfficeMetadataDiscovery } from './session-internal-tools.js';

export const ACCOUNT_CAPABILITY_EXECUTOR = 'account:agents';

/** The canonical helpers live with the neutral builtin contracts. */
export { permissionDigest, permissionSource };

export const permissionScopeSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('resources'),
    contextIds: z
      .array(z.string().min(1).max(200))
      .min(1)
      .max(200)
      .transform((ids) => [...new Set(ids)].sort())
  }),
  z.strictObject({
    kind: z.literal('call'),
    sessionId: z.string().min(1),
    argumentsDigest: z.string().regex(/^[a-f0-9]{64}$/),
    definitionDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    contextId: z.string().optional()
  })
]);
export type PermissionScope = z.infer<typeof permissionScopeSchema>;
export const capabilityDefinitions = [
  {
    id: 'external.codex.reconcile',
    title: '核对 Codex 任务状态',
    description: '查询本会话已绑定的外部任务，保留无法确认的结果，不重新执行。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.codex.status',
    title: '检查 Codex 连接',
    description: '检查桌面配置的 Codex 连接状态，不启动任务。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.codex.run',
    title: '委托 Codex 执行任务',
    description:
      '向 Codex 发送任务材料并使用其沙箱；不覆盖其全部本地读取权限，可能产生外部模型费用。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.claude-code.status',
    title: '检查 Claude Code 连接',
    description: '检查桌面 Claude Code 的安装、配置及支持范围，不启动任务。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.claude-code.run',
    title: '委托 Claude Code 执行任务',
    description:
      '发送明确的任务材料，允许独立任务目录内的读取及配置许可的文件编辑；命令执行关闭，可能产生外部模型费用。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.claude-code.reconcile',
    title: '检查 Claude Code 未知任务',
    description: '检查本会话的未知任务记录；不能确认的终态保持未知，不重新执行。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.opencode.status',
    title: '检查 OpenCode 连接',
    description: '检查桌面 OpenCode 安装、模型配置与隔离能力，不启动任务。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.opencode.run',
    title: '委托 OpenCode 执行任务',
    description: '通过 ACP 发送任务材料，在宿主隔离范围内执行；模型请求可能产生费用。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.opencode.reconcile',
    title: '检查 OpenCode 未知任务',
    description: '检查本会话未知任务记录，不把恢复会话当作终态查询，不重新执行。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.zcode.status',
    title: '检查连接 ZCode',
    description: '检查安装、模型配置和宿主隔离能力，不启动任务。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.zcode.run',
    title: '委托执行任务 ZCode',
    description:
      '在独立任务目录处理材料、写文件及修改代码；文件变更由 KeeCo 逐次审批，命令与越界访问不开放。模型请求可能产生费用。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.zcode.reconcile',
    title: '检查未知任务 ZCode',
    description: '只检查本会话未知任务记录，不重新执行。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.workbuddy.status',
    title: '检查连接 WorkBuddy',
    description: '检查安装、模型配置和宿主隔离能力，不启动任务。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.workbuddy.run',
    title: '委托执行任务 WorkBuddy',
    description:
      '通过 A2A 在独立任务目录写文件及修改代码；文件变更由 KeeCo 逐次审批，命令与越界访问不开放。模型请求可能产生费用。',
    domain: '外部智能体',
    delegated: false
  },
  {
    id: 'external.workbuddy.reconcile',
    title: '检查未知任务 WorkBuddy',
    description: '只检查本会话未知任务记录，不重新执行。',
    domain: '外部智能体',
    delegated: false
  },
  ...knowledgeCapabilityDefinitions,
  ...directoryCapabilityDefinitions,
  {
    id: 'project.files.write',
    title: '保存项目文件',
    description: '在任务绑定的项目中创建或保存文件，遵守文件访问权限与版本检查。',
    domain: '文件',
    delegated: false
  },
  {
    id: 'project.files.edit',
    title: '修改项目文件',
    description: '修改任务绑定的项目文件，遵守文件访问权限与版本检查。',
    domain: '文件',
    delegated: false
  },
  {
    id: 'project.process.run',
    title: '执行项目命令',
    description: '在任务绑定的项目环境中执行命令，遵守项目沙箱限制。',
    domain: '命令',
    delegated: false
  },
  {
    id: 'project.environment.prepare',
    title: '准备项目依赖',
    description:
      '按项目锁文件从公共 npm registry 下载并校验依赖包；不执行安装脚本，不上传项目源码。',
    domain: '命令',
    delegated: false
  }
] as const;
export type CapabilityId = (typeof capabilityDefinitions)[number]['id'];
export function capabilityDefinition(id: string) {
  return capabilityDefinitions.find((entry) => entry.id === id);
}
export function permissionExecutor(run: RunRecord): string {
  if (run.binding?.agentDebug)
    return `debug:${run.binding.agentDebug.agentId}:${run.binding.agentDebug.behaviorDigest}`;
  if (run.binding?.agent)
    return `agent:${run.binding.agent.agentId}:${run.binding.agent.installationId}`;
  return 'builtin:assistant';
}
export function scopeCovers(grant: PermissionScope, wanted: PermissionScope): boolean {
  if (grant.kind === 'resources' && wanted.kind === 'resources')
    return wanted.contextIds.every((id) => grant.contextIds.includes(id));
  return (
    grant.kind === 'call' &&
    wanted.kind === 'call' &&
    grant.sessionId === wanted.sessionId &&
    grant.argumentsDigest === wanted.argumentsDigest &&
    grant.definitionDigest === wanted.definitionDigest &&
    grant.contextId === wanted.contextId
  );
}
export interface CapabilityAuthorization {
  id: string;
  executorKey: string;
  capability: string;
  scope: PermissionScope;
  revision: number;
  revokedAt: string | null;
  createdAt: string;
  sourceRunId: string | null;
}
export interface PermissionOffer {
  capability: string;
  title: string;
  executorKey: string;
  /** Historical attribution only; legacy grants no longer authorize execution. */
  legacyExecutorKey?: string;
  scope: PermissionScope;
  scopeLabel: string;
  canRemember: boolean;
  accountAuthorized?: boolean;
}

export interface CapabilityAuthorizationScope {
  contextIds: string[];
  definitionDigest?: string;
  contractDigests?: string[];
}
function instanceContractDigest(
  instance: NonNullable<SystemCapability['instances']>[number]
): string {
  const { scope, schema } = instance;
  return permissionDigest({
    tenantId: scope.tenantId,
    contextId: scope.principal?.subjectId,
    schema
  });
}

/** Owners may materialize schema defaults before revalidating a call. Compare
 * the two inputs under the same registered schema, never ignore supplied keys. */
function permissionArguments(value: unknown, schema: unknown, depth = 0): unknown {
  if (depth > 32 || !schema || typeof schema !== 'object' || Array.isArray(schema)) return value;
  const shape = schema as Record<string, unknown>;
  if (value === undefined && Object.hasOwn(shape, 'default')) return shape.default;
  if (Array.isArray(value))
    return value.map((entry) => permissionArguments(entry, shape.items, depth + 1));
  if (!value || typeof value !== 'object') return value;
  const output = { ...(value as Record<string, unknown>) };
  if (shape.properties && typeof shape.properties === 'object' && !Array.isArray(shape.properties))
    for (const [key, child] of Object.entries(shape.properties)) {
      const normalized = permissionArguments(output[key], child, depth + 1);
      if (normalized !== undefined) output[key] = normalized;
    }
  return output;
}
/** Saved grants remain tied to the contracts the user could actually authorize.
 * Equivalent contracts share the first-level operation grant. Installation and
 * resource access remain the MCP owner's responsibility. */
export function authorizationCoversDefinition(
  scope: CapabilityAuthorizationScope | null | undefined,
  definition: { schema?: unknown; instances?: SystemCapability['instances'] }
): boolean {
  if (!scope) return false;
  if (definition.instances?.length && scope.contractDigests)
    return definition.instances.every((instance) =>
      scope.contractDigests!.includes(instanceContractDigest(instance))
    );
  return (
    !('schema' in definition) || scope.definitionDigest === permissionDigest(definition.schema)
  );
}

export type CapabilitySettingMode = 'ask' | 'allow' | 'deny';

/** Persistence boundary shared by personal-local and managed authorization. */
export interface CapabilityPermissionStorage {
  approvedCall?(
    runId: string,
    callId: string
  ): Promise<{
    tool: string;
    args: Record<string, unknown>;
    decidedBy: string | null;
  } | null>;
  identity(
    source: IdentityAuthentication
  ): Promise<{ accountId: string; contexts: import('@keeco/identity').AccountWorkContext[] }>;
  settings(
    accountId: string,
    ids: string[]
  ): Promise<
    {
      capability: string;
      enabled: boolean;
      mode?: CapabilitySettingMode | null;
      revision: number;
      authorization_scope: CapabilityAuthorizationScope | null;
    }[]
  >;
  policies(
    ids: string[],
    tenants: string[]
  ): Promise<
    {
      capability: string;
      tenant_id: string;
      allow_use: boolean;
      allow_delegation: boolean;
      allow_persistent: boolean;
    }[]
  >;
  updateSettings(
    accountId: string,
    updates: { capability: string; revision: number; scope: CapabilityAuthorizationScope | null }[],
    enabled: boolean,
    verify: () => void,
    mode?: CapabilitySettingMode
  ): Promise<{ changes: { capability: string; enabled: boolean; revision: number }[] }>;
  executors(tenants: string[]): Promise<{ key: string; name: string }[]>;
  list(accountId: string): Promise<CapabilityAuthorization[]>;
  getRun(id: string): Promise<RunRecord | null>;
}

/** One account authority for proactive grants, runtime checks and remembered approvals.
 * Existing resource owners and call approval ledgers retain their responsibilities. */
export interface ManagedCapabilityAuthority {
  participation(pool: Pool): AccountParticipationService;
  runs(pool: Pool): PgRunStore;
}

export interface CapabilityAvailabilitySource {
  refresh(capabilities?: readonly string[]): Promise<void>;
}

export class CapabilityPermissions {
  private readonly managedPool?: Pool;
  private readonly storage?: CapabilityPermissionStorage;
  private readonly managedParticipation?: AccountParticipationService;
  get participation(): AccountParticipationService {
    if (!this.managedParticipation) throw new Error('managed_authorization_storage_required');
    return this.managedParticipation;
  }
  get pool(): Pool {
    if (!this.managedPool) throw new Error('managed_authorization_storage_required');
    return this.managedPool;
  }
  constructor(
    storage: Pool | CapabilityPermissionStorage,
    readonly catalog?: SystemCapabilitySource,
    private readonly managed?: ManagedCapabilityAuthority,
    private readonly availability?: CapabilityAvailabilitySource
  ) {
    if ('identity' in storage) this.storage = storage;
    else {
      this.managedPool = storage;
      if (!managed) throw new Error('managed_authorization_storage_required');
      this.managedParticipation = managed.participation(storage);
    }
  }

  async refreshAvailability(capabilities?: readonly string[]): Promise<void> {
    await this.availability?.refresh(capabilities);
  }

  definitions() {
    if (!this.catalog)
      return capabilityDefinitions.map((d) => ({
        ...d,
        registered: true,
        capability: d.id,
        instances: undefined as SystemCapability['instances'],
        tenantId: undefined as string | undefined
      }));
    return this.catalog().map((tool) => ({
      ...tool,
      delegated: workManagementIds.has(tool.id),
      ...capabilityDefinition(tool.id)
    }));
  }

  async snapshot(actor: IdentityAuthentication) {
    await this.refreshAvailability();
    const grants = await this.list(actor);
    const definitions = this.definitions();
    const snapshot = await this.contextsFor(
      actor,
      definitions.map((d) => d.id)
    );
    const identity = snapshot.identity;
    const capabilities = this.definitionsFor(identity.contexts, definitions)
      .filter((d) => !d.tenantId || identity.contexts.some((c) => c.tenantId === d.tenantId))
      .map((d) => {
        const current = snapshot.capabilities.get(d.id)!;
        return {
          ...d,
          enterpriseProvided: enterpriseCapabilityProvided(d, current.contexts),
          definitionDigest: permissionDigest(d),
          configured: current.configured,
          mode: current.mode,
          defaultAllowed:
            !current.configured &&
            d.registered &&
            d.id === d.capability &&
            SESSION_INTERNAL_TOOLS.has(d.id) &&
            current.contexts.some(
              (c) =>
                (!d.tenantId || d.tenantId === c.tenantId) &&
                (d.domain !== '通讯录' || c.kind !== 'personal')
            ),
          enabled:
            current.enabled &&
            d.registered &&
            authorizationCoversDefinition(current.authorizationScope, d) &&
            current.contexts.some(
              (c) =>
                c.canRemember &&
                current.authorizationScope?.contextIds.includes(c.id) &&
                (d.domain !== '通讯录' || c.kind !== 'personal') &&
                (!d.tenantId || d.tenantId === c.tenantId)
            ),
          canAuthorize:
            d.registered &&
            current.contexts.some(
              (c) =>
                c.canRemember &&
                (d.domain !== '通讯录' || c.kind !== 'personal') &&
                (!d.tenantId || d.tenantId === c.tenantId)
            ),
          authorizationContextIds: current.authorizationScope?.contextIds ?? [],
          settingsRevision: current.settingsRevision,
          contexts: current.contexts.filter((c) => d.domain !== '通讯录' || c.kind !== 'personal')
        };
      });
    const executors = await this.executors(actor);
    return {
      accountId: identity.accountId,
      capabilities,
      grants,
      executorNames: Object.fromEntries(executors.map((e) => [e.key, e.name])),
      executors: [...new Set([...executors.map((e) => e.key), ...grants.map((g) => g.executorKey)])]
    };
  }

  definition(id: string, run?: RunRecord) {
    const definition = this.definitions().find((d) => d.id === id);
    return definition && run ? capabilityForBinding(definition, run.binding) : definition;
  }

  definitionsFor(
    contexts: readonly { id: string; tenantId: string }[],
    definitions = this.definitions()
  ) {
    return definitions.flatMap((d) => {
      const visible = capabilityForContexts(d, contexts);
      return visible ? [visible] : [];
    });
  }

  async identity(source: IdentityAuthentication) {
    const result = this.storage
      ? await this.storage.identity(source)
      : await this.participation!.list(source);
    return {
      accountId: result.accountId,
      contexts: result.contexts.filter(
        (c) => c.state === 'active' && !c.requiresEnterpriseAuthentication && c.kind !== 'platform'
      )
    };
  }

  /** Reuse reads only within this operation. Never cache account or policy authority
   * across requests: revocation must be visible on the next runtime check. */
  async contextsFor(source: IdentityAuthentication, capabilities: string[]) {
    const identity = await this.identity(source);
    const ids = [...new Set(capabilities)];
    const policies = this.storage
      ? {
          rows: await this.storage.policies(
            ids,
            identity.contexts.filter((c) => c.kind !== 'personal').map((c) => c.tenantId)
          )
        }
      : await this.pool.query<{
          capability: string;
          tenant_id: string;
          allow_use: boolean;
          allow_delegation: boolean;
          allow_persistent: boolean;
        }>(
          `SELECT capability,tenant_id,allow_use,allow_delegation,allow_persistent
       FROM capability_enterprise_policies WHERE capability=ANY($1::text[]) AND tenant_id=ANY($2::text[])`,
          [ids, identity.contexts.filter((c) => c.kind !== 'personal').map((c) => c.tenantId)]
        );
    const settings = this.storage
      ? { rows: await this.storage.settings(identity.accountId, ids) }
      : await this.pool.query<{
          capability: string;
          enabled: boolean;
          mode: CapabilitySettingMode | null;
          revision: number;
          authorization_scope: CapabilityAuthorizationScope | null;
        }>(
          `SELECT capability,enabled,mode,revision,authorization_scope FROM account_capability_settings
       WHERE account_id=$1 AND capability=ANY($2::text[])`,
          [identity.accountId, ids]
        );
    const settingsById = new Map(settings.rows.map((r) => [r.capability, r]));
    const policiesById = new Map<string, Map<string, (typeof policies.rows)[number]>>();
    for (const policy of policies.rows) {
      const tenants = policiesById.get(policy.capability) ?? new Map();
      tenants.set(policy.tenant_id, policy);
      policiesById.set(policy.capability, tenants);
    }
    return {
      identity,
      capabilities: new Map(
        ids.map((id) => {
          const setting = settingsById.get(id);
          const policies = policiesById.get(id);
          return [
            id,
            {
              enabled: setting?.enabled === true && !!setting.authorization_scope,
              configured: setting !== undefined,
              mode: setting
                ? (setting.mode ?? (setting.enabled ? 'allow' : 'deny'))
                : ('ask' as CapabilitySettingMode),
              authorizationScope: setting?.authorization_scope,
              settingsRevision: setting?.revision ?? 0,
              accountId: identity.accountId,
              contexts: identity.contexts
                .filter((c) => {
                  const policy = policies?.get(c.tenantId);
                  return !policy || (policy.allow_use && policy.allow_delegation);
                })
                .map((c) => ({
                  ...c,
                  canRemember:
                    c.kind === 'personal' || policies?.get(c.tenantId)?.allow_persistent !== false
                }))
            }
          ];
        })
      )
    };
  }

  async contexts(source: IdentityAuthentication, capability: string) {
    return (await this.contextsFor(source, [capability])).capabilities.get(capability)!;
  }

  async setEnabled(
    source: IdentityAuthentication,
    capability: string,
    enabled: boolean,
    revision: number
  ) {
    const { changes } = await this.updateSettings(source, [{ capability, revision }], enabled);
    const result = changes[0]!;
    return { enabled: result.enabled, revision: result.revision };
  }

  async setEnabledBatch(
    source: IdentityAuthentication,
    items: { capability: string; revision: number; definitionDigest: string }[],
    enabled: boolean
  ) {
    if (
      !items.length ||
      items.length > 500 ||
      new Set(items.map((i) => i.capability)).size !== items.length
    )
      throw new Error('invalid_capability_batch');
    return this.updateSettings(source, items, enabled);
  }

  async setMode(
    source: IdentityAuthentication,
    item: { capability: string; revision: number; definitionDigest: string },
    mode: CapabilitySettingMode
  ) {
    return this.updateSettings(source, [item], mode === 'allow', mode);
  }

  private async updateSettings(
    source: IdentityAuthentication,
    items: { capability: string; revision: number; definitionDigest?: string }[],
    enabled: boolean,
    mode: CapabilitySettingMode = enabled ? 'allow' : 'deny'
  ) {
    const current = await this.contextsFor(
      source,
      items.map((i) => i.capability)
    );
    const { accountId, contexts } = current.identity;
    const definitions = new Map(this.definitionsFor(contexts).map((d) => [d.id, d]));
    const updates = items.map((item) => {
      const definition = definitions.get(item.capability);
      if (item.definitionDigest && item.definitionDigest !== permissionDigest(definition))
        throw new Error('capability_definition_changed');
      if (
        !definition ||
        (definition.tenantId && !contexts.some((c) => c.tenantId === definition.tenantId))
      )
        throw new Error('capability_unavailable');
      const available = current.capabilities
        .get(item.capability)!
        .contexts.filter(
          (c) =>
            c.canRemember &&
            (definition.domain !== '通讯录' || c.kind !== 'personal') &&
            (!definition.tenantId || c.tenantId === definition.tenantId)
        );
      if (enabled && (!definition.registered || !available.length))
        throw new Error('capability_authorization_unavailable');
      return {
        capability: item.capability,
        revision: item.revision,
        scope: enabled
          ? {
              contextIds: available.map((c) => c.id).sort(),
              ...(definition.instances
                ? {
                    contractDigests: definition.instances
                      .filter((i) =>
                        available.some(
                          (c) =>
                            c.id === i.scope.principal?.subjectId && c.tenantId === i.scope.tenantId
                        )
                      )
                      .map(instanceContractDigest)
                      .sort()
                  }
                : {}),
              ...('schema' in definition
                ? { definitionDigest: permissionDigest(definition.schema) }
                : {})
            }
          : null
      };
    });
    const verify = () => {
      const latest = new Map(this.definitionsFor(contexts).map((d) => [d.id, d]));
      for (const item of items) {
        if (
          permissionDigest(definitions.get(item.capability)) !==
          permissionDigest(latest.get(item.capability))
        )
          throw new Error('capability_definition_changed');
      }
    };
    if (this.storage) return this.storage.updateSettings(accountId, updates, enabled, verify, mode);
    // Resolve identity before taking a client, so even a one-connection pool can
    // complete. All writes and audit events still share one atomic transaction.
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{
        capability: string;
        enabled: boolean;
        revision: number;
        authorization_scope: unknown;
      }>(
        `WITH input AS (
           SELECT * FROM jsonb_to_recordset($2::jsonb) AS i(capability text, revision integer, scope jsonb)
         )
         INSERT INTO account_capability_settings(account_id,capability,enabled,revision,authorization_scope,mode)
         SELECT $1,i.capability,$3,i.revision+1,i.scope,$4 FROM input i
         WHERE i.revision=0 OR EXISTS (
           SELECT 1 FROM account_capability_settings s
           WHERE s.account_id=$1 AND s.capability=i.capability AND s.revision=i.revision
         )
         ORDER BY i.capability COLLATE "C"
         ON CONFLICT(account_id,capability) DO UPDATE SET
           enabled=EXCLUDED.enabled, authorization_scope=EXCLUDED.authorization_scope, mode=EXCLUDED.mode,
           revision=EXCLUDED.revision, updated_at=now()
         WHERE account_capability_settings.revision=EXCLUDED.revision-1
         RETURNING capability,enabled,revision,authorization_scope`,
        [accountId, JSON.stringify(updates), enabled, mode]
      );
      if (result.rows.length !== items.length) throw new Error('capability_setting_conflict');
      await client.query(
        `INSERT INTO account_capability_setting_events(id,account_id,capability,enabled,revision,authorization_scope,mode)
         SELECT e.id,$1,e.capability,$3,e.revision,e.scope,$4
         FROM jsonb_to_recordset($2::jsonb) AS e(id text,capability text,revision integer,scope jsonb)`,
        [
          accountId,
          JSON.stringify(
            result.rows.map((r) => ({
              id: newEntityId(),
              capability: r.capability,
              revision: r.revision,
              scope: r.authorization_scope
            }))
          ),
          enabled,
          mode
        ]
      );
      verify();
      await client.query('COMMIT');
      return {
        changes: result.rows.map(({ capability, enabled, revision }) => ({
          capability,
          enabled,
          mode,
          revision
        }))
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async offer(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>
  ): Promise<PermissionOffer | null> {
    const principal = run.input.principal;
    if (!principal || principal.subject.kind !== 'user') return null;
    await this.refreshAvailability([capability]);
    const definition = this.definition(capability, run);
    if (!definition?.registered || (definition.tenantId && definition.tenantId !== run.tenantId))
      return null;
    return this.offerFromContext(
      run,
      capability,
      args,
      await this.contexts(permissionSource(principal), capability)
    );
  }

  /** Host readiness and account/policy availability. Execution rechecks concrete resources. */
  async discoverable(
    run: RunRecord,
    capabilities: readonly string[]
  ): Promise<ReadonlySet<string>> {
    const principal = run.input.principal;
    if (!principal || principal.subject.kind !== 'user') return new Set();
    const ids = [...new Set(capabilities)];
    await this.refreshAvailability(ids);
    const current = await this.contextsFor(permissionSource(principal), ids);
    return new Set(
      ids.filter((id) => this.offerFromContext(run, id, {}, current.capabilities.get(id)!))
    );
  }

  private offerFromContext(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    context: Awaited<ReturnType<CapabilityPermissions['contexts']>>
  ): PermissionOffer | null {
    const definition = this.definition(capability, run),
      principal = run.input.principal;
    if (!definition?.registered || !principal || principal.subject.kind !== 'user') return null;
    if (definition.tenantId && definition.tenantId !== run.tenantId) return null;
    const { contexts, enabled, configured, mode, authorizationScope } = context;
    if (
      configured &&
      mode !== 'ask' &&
      (!enabled ||
        !authorizationScope ||
        !authorizationCoversDefinition(authorizationScope, definition))
    )
      return null;
    const authorized = contexts.filter(
      (c) =>
        !configured ||
        mode === 'ask' ||
        (c.canRemember && authorizationScope!.contextIds.includes(c.id))
    );
    const relevant = definition.delegated
      ? authorized.filter((c) => definition.domain !== '通讯录' || c.kind !== 'personal')
      : authorized.filter((c) => c.tenantId === run.tenantId);
    if (!relevant.length) return null;
    const sessionId = run.input.sessionContext?.sessionId ?? run.id;
    if (!definition.delegated && !sessionId) return null;
    const scope: PermissionScope = definition.delegated
      ? { kind: 'resources', contextIds: relevant.map((c) => c.id).sort() }
      : {
          kind: 'call',
          sessionId: sessionId!,
          argumentsDigest: permissionDigest(args),
          contextId: relevant[0]!.id,
          ...('schema' in definition
            ? { definitionDigest: permissionDigest(definition.schema) }
            : {})
        };
    return {
      capability,
      title: definition.title,
      executorKey: ACCOUNT_CAPABILITY_EXECUTOR,
      legacyExecutorKey: permissionExecutor(run),
      scope,
      scopeLabel: definition.delegated
        ? relevant.map((c) => c.name).join('、') + '中当前有权读取的资源'
        : configured && mode === 'allow'
          ? '账号已允许使用这项能力；仍受任务资源权限和执行环境限制'
          : '仅本次操作；仍受任务资源权限和执行环境限制',
      canRemember: false,
      accountAuthorized: enabled || (!configured && this.isSessionInternal(definition, args))
    };
  }

  private isSessionInternal(
    definition: { id: string; capability: string },
    args?: Record<string, unknown>
  ) {
    return (
      definition.id === definition.capability &&
      (SESSION_INTERNAL_TOOLS.has(definition.id) || isOfficeMetadataDiscovery(definition.id, args))
    );
  }

  async executors(source: IdentityAuthentication) {
    const { contexts } = await this.identity(source);
    if (this.storage)
      return [
        { key: ACCOUNT_CAPABILITY_EXECUTOR, name: '代表我的所有智能体' },
        { key: 'builtin:assistant', name: 'KeeCo 内置助手' },
        ...(await this.storage.executors(contexts.map((c) => c.tenantId)))
      ];
    const installed = await this.pool.query(
      `SELECT i.id,i.agent_id,a.name FROM agent_installations i
      JOIN agents a ON a.id=i.agent_id WHERE i.tenant_id=ANY($1::text[]) AND i.status='installed'
      ORDER BY a.name,i.id`,
      [contexts.map((c) => c.tenantId)]
    );
    return [
      { key: ACCOUNT_CAPABILITY_EXECUTOR, name: '代表我的所有智能体' },
      { key: 'builtin:assistant', name: 'KeeCo 内置助手' },
      ...installed.rows.map((r) => ({ key: `agent:${r.agent_id}:${r.id}`, name: r.name as string }))
    ];
  }

  async list(source: IdentityAuthentication): Promise<CapabilityAuthorization[]> {
    const { accountId } = await this.identity(source);
    if (this.storage) return this.storage.list(accountId);
    const result = await this.pool.query(
      'SELECT * FROM capability_authorizations WHERE account_id=$1 ORDER BY updated_at DESC LIMIT 500',
      [accountId]
    );
    return result.rows.map((r) => ({
      id: r.id,
      executorKey: r.executor_key,
      capability: r.capability,
      scope: r.scope,
      revision: r.revision,
      revokedAt: r.revoked_at?.toISOString() ?? null,
      createdAt: r.created_at.toISOString(),
      sourceRunId: r.source_run_id
    }));
  }

  async allows(
    source: IdentityAuthentication,
    offer: PermissionOffer,
    run?: RunRecord,
    args?: Record<string, unknown>
  ): Promise<boolean> {
    const { contexts, enabled, configured, authorizationScope } = await this.contexts(
      source,
      offer.capability
    );
    const definition = this.definition(offer.capability, run);
    if (definition?.instances && !run) return false;
    if (!configured && definition?.registered && this.isSessionInternal(definition, args))
      return !!run && contexts.some((context) => context.tenantId === run.tenantId);
    if (!enabled || !authorizationScope || !definition?.registered) return false;
    if (!authorizationCoversDefinition(authorizationScope, definition)) return false;
    const ids = offer.scope.kind === 'resources' ? offer.scope.contextIds : [offer.scope.contextId];
    return (
      ids.length > 0 &&
      ids.every(
        (id) =>
          !!id &&
          authorizationScope.contextIds.includes(id) &&
          contexts.some(
            (c) =>
              c.id === id &&
              c.canRemember &&
              (!definition.tenantId || c.tenantId === definition.tenantId)
          )
      )
    );
  }

  async save(
    source: IdentityAuthentication,
    offer: PermissionOffer,
    origin?: { runId: string; callId: string },
    connection?: PoolClient
  ) {
    if (!offer.canRemember || !this.definition(offer.capability))
      throw new Error('persistent_permission_not_allowed');
    const { accountId, contexts, enabled } = await this.contexts(source, offer.capability);
    if (!enabled) throw new Error('capability_disabled');
    if (
      offer.scope.kind === 'resources' &&
      offer.scope.contextIds.some((id) => !contexts.some((c) => c.id === id && c.canRemember))
    )
      throw new Error('permission_scope_changed');
    const client = connection ?? (await this.pool.connect());
    try {
      if (!connection) await client.query('BEGIN');
      // Serializes replacements for one authority without locking other users.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
        `${accountId}:${offer.executorKey}:${offer.capability}`
      ]);
      if (offer.scope.kind === 'resources') {
        await client
          .query(
            `WITH changed AS (
          UPDATE capability_authorizations SET revoked_at=now(),revision=revision+1,updated_at=now()
          WHERE account_id=$1 AND executor_key=$2 AND capability=$3 AND revoked_at IS NULL
            AND scope_digest<>$4 RETURNING id,revision
        ) SELECT id,revision FROM changed`,
            [accountId, offer.executorKey, offer.capability, permissionDigest(offer.scope)]
          )
          .then(async (changed) => {
            for (const row of changed.rows)
              await client.query(
                "INSERT INTO capability_authorization_events(id,authorization_id,account_id,action,revision) VALUES($1,$2,$3,'revoke',$4)",
                [newEntityId(), row.id, accountId, row.revision]
              );
          });
      }
      const result = await client.query(
        `INSERT INTO capability_authorizations(id,account_id,executor_key,capability,scope,scope_digest,source_run_id,source_call_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(account_id,executor_key,capability,scope_digest)
        DO UPDATE SET revoked_at=NULL,expires_at=NULL,revision=capability_authorizations.revision+1,updated_at=now(),source_run_id=EXCLUDED.source_run_id,source_call_id=EXCLUDED.source_call_id RETURNING id,revision`,
        [
          newEntityId(),
          accountId,
          offer.executorKey,
          offer.capability,
          offer.scope,
          permissionDigest(offer.scope),
          origin?.runId ?? null,
          origin?.callId ?? null
        ]
      );
      const row = result.rows[0]!;
      await client.query(
        'INSERT INTO capability_authorization_events(id,authorization_id,account_id,action,revision) VALUES($1,$2,$3,$4,$5)',
        [newEntityId(), row.id, accountId, 'grant', row.revision]
      );
      if (!connection) await client.query('COMMIT');
      return { id: row.id as string, revision: row.revision as number };
    } catch (error) {
      if (!connection) await client.query('ROLLBACK');
      throw error;
    } finally {
      if (!connection) client.release();
    }
  }

  async revoke(source: IdentityAuthentication, id: string, revision: number) {
    const { accountId } = await this.identity(source);
    const result = await this.pool.query(
      `WITH changed AS (
      UPDATE capability_authorizations SET revoked_at=now(),revision=revision+1,updated_at=now()
      WHERE id=$1 AND account_id=$2 AND revision=$3 AND revoked_at IS NULL RETURNING id,revision
    ) INSERT INTO capability_authorization_events(id,authorization_id,account_id,action,revision)
      SELECT $4,id,$2,'revoke',revision FROM changed RETURNING authorization_id`,
      [id, accountId, revision, newEntityId()]
    );
    if (!result.rowCount) throw new Error('authorization_conflict');
  }

  /** Keeps remembered decision and current call approval atomic. Bridged and original
   * pending calls use the same grant owner and their own approval transaction. */
  async remember(
    run: RunRecord,
    callId: string,
    digest: string,
    principal: ExecutionPrincipal,
    offerDigest: string
  ) {
    const source = permissionSource(principal);
    if (
      run.input.principal?.subject.id !== principal.subject.id ||
      run.tenantId !== principal.tenantId
    )
      throw new Error('permission_owner_required');
    const legacyStore = this.managed!.runs(this.pool);
    const legacy = (await legacyStore.listCalls(run.id)).find((call) => call.id === callId);
    if (legacy) {
      let authorization: { id: string; revision: number } | undefined;
      const decision = await legacyStore.decideApproval(
        {
          runId: run.id,
          callId,
          requestDigest: digest,
          decision: 'approved',
          principal,
          now: new Date()
        },
        async (client, currentRun, call, outcome) => {
          if (outcome === 'duplicate') {
            const prior = await client.query(
              'SELECT id,revision FROM capability_authorizations WHERE source_run_id=$1 AND source_call_id=$2 AND revoked_at IS NULL',
              [run.id, callId]
            );
            if (!prior.rows[0]) throw new Error('permission_request_stale');
            authorization = prior.rows[0];
            return;
          }
          const offer = await this.offer(
            currentRun,
            call.capabilityId,
            toolUserArguments(call.input)
          );
          if (!offer?.canRemember || permissionDigest(offer) !== offerDigest)
            throw new Error('permission_offer_changed');
          authorization = await this.save(source, offer, { runId: run.id, callId }, client);
        }
      );
      if (!authorization || !['decided', 'duplicate'].includes(decision.outcome))
        throw new Error('permission_request_stale');
      return authorization;
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        "SELECT barrier,approval_policy,input FROM agent_runs WHERE id=$1 AND status='running' FOR UPDATE",
        [run.id]
      );
      if (!current.rowCount || current.rows[0].barrier.active)
        throw new Error('permission_request_stale');
      const liveRun: RunRecord = {
        ...run,
        barrier: current.rows[0].barrier,
        input: current.rows[0].input,
        approvalPolicy: current.rows[0].approval_policy ?? undefined
      };
      if (liveRun.input.principal?.subject.id !== principal.subject.id)
        throw new Error('permission_owner_required');
      const pending = await client.query(
        "SELECT * FROM agent_run_tool_approvals WHERE run_id=$1 AND call_id=$2 AND arguments_digest=$3 AND status='pending' AND expires_at>now() FOR UPDATE",
        [run.id, callId, digest]
      );
      const row = pending.rows[0];
      if (!row) {
        const prior = await client.query(
          `SELECT g.id,g.revision FROM capability_authorizations g
          JOIN agent_run_tool_approvals a ON a.run_id=g.source_run_id AND a.call_id=g.source_call_id
          WHERE g.source_run_id=$1 AND g.source_call_id=$2 AND a.arguments_digest=$3 AND a.status='approved'
            AND a.decided_by=$4 AND g.revoked_at IS NULL`,
          [run.id, callId, digest, principal.subject.id]
        );
        if (prior.rows[0]) {
          await client.query('COMMIT');
          return prior.rows[0] as { id: string; revision: number };
        }
        throw new Error('permission_request_stale');
      }
      const args =
        typeof row.arguments_json === 'string'
          ? JSON.parse(row.arguments_json)
          : row.arguments_json;
      const offer = await this.offer(liveRun, row.tool_name, args ?? {});
      if (!offer?.canRemember) throw new Error('persistent_permission_not_allowed');
      if (permissionDigest(offer) !== offerDigest) throw new Error('permission_offer_changed');
      const saved = await this.save(source, offer, { runId: run.id, callId }, client);
      await client.query(
        "UPDATE agent_run_tool_approvals SET status='approved',decided_at=now(),decided_by=$3 WHERE run_id=$1 AND call_id=$2",
        [run.id, callId, principal.subject.id]
      );
      await client.query('COMMIT');
      return saved;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Defense at the actual business handler, including explicit allow-once. */
  async assertCall(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    callId?: string
  ) {
    const stored = this.storage ? await this.storage.getRun(run.id) : null;
    const live = this.storage
      ? {
          rows: stored
            ? [
                {
                  status: stored.status,
                  barrier: stored.barrier,
                  approval_policy: stored.approvalPolicy,
                  input: stored.input
                }
              ]
            : []
        }
      : await this.pool.query(
          'SELECT status,barrier,approval_policy,input FROM agent_runs WHERE id=$1',
          [run.id]
        );
    if (!live.rows[0] || live.rows[0].status !== 'running' || live.rows[0].barrier.active)
      throw new Error('permission_request_stale');
    const currentRun = {
      ...run,
      input: live.rows[0].input,
      approvalPolicy: live.rows[0].approval_policy ?? undefined
    };
    const offer = await this.offer(currentRun, capability, args);
    const definition = this.definition(capability, currentRun);
    if (definition && !definition.registered)
      throw new Error(`capability_unavailable: ${'unavailableReason' in definition ? definition.unavailableReason ?? '' : ''}`);
    if (
      !offer ||
      !currentRun.input.principal ||
      (!(await this.allows(
        permissionSource(currentRun.input.principal),
        offer,
        currentRun,
        args
      )) &&
        !(callId && (await this.hasApprovedCall(currentRun, capability, args, callId))))
    )
      throw new Error('capability_permission_denied');
    return offer;
  }

  private async hasApprovedCall(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    callId: string
  ) {
    const definition = this.definition(capability, run);
    const schema = definition && 'schema' in definition ? definition.schema : undefined;
    const matches = (approved: Record<string, unknown>) =>
      permissionDigest(permissionArguments(approved, schema)) ===
      permissionDigest(permissionArguments(args, schema));
    const row = this.storage
      ? await this.storage.approvedCall?.(run.id, callId)
      : (
          await this.pool.query<{
            tool: string;
            args: Record<string, unknown>;
            decidedBy: string | null;
          }>(
            `SELECT tool_name AS tool, arguments_json AS args, decided_by AS "decidedBy"
           FROM agent_run_tool_approvals WHERE run_id=$1 AND call_id=$2 AND status='approved'`,
            [run.id, callId]
          )
        ).rows[0];
    if (row)
      return (
        row.tool === capability &&
        row.decidedBy === run.input.principal?.subject.id &&
        matches(row.args ?? {})
      );
    if (this.storage) return false;
    const call = (await this.managed!.runs(this.pool).listCalls(run.id)).find(
      (c) => c.id === callId
    );
    return (
      !!call &&
      call.capabilityId === capability &&
      call.approval?.status === 'approved' &&
      call.approval.decidedBy === run.input.principal?.subject.id &&
      matches(toolUserArguments(call.input))
    );
  }
}

export function enterpriseCapabilityProvided(
  definition: {
    domain: string;
    tenantId?: string | undefined;
    instances?: readonly { scope: { tenantId: string } }[] | undefined;
  },
  contexts: readonly { tenantId: string; kind: string }[]
): boolean {
  const enterpriseTenants = new Set(
    contexts.filter((context) => context.kind === 'organization').map((context) => context.tenantId)
  );
  if (definition.instances)
    return definition.instances.some((instance) => enterpriseTenants.has(instance.scope.tenantId));
  if (definition.tenantId) return enterpriseTenants.has(definition.tenantId);
  // Directory operations exclusively use organization contexts in the permission owner.
  return definition.domain === '通讯录' && enterpriseTenants.size > 0;
}
