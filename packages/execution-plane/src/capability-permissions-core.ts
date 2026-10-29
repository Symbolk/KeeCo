import { externalAgentNames, externalAgentProviderSchema } from '@keeco/contracts';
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
  effectiveApprovalMode,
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
    contractDigests: z
      .array(z.string().regex(/^[a-f0-9]{64}$/))
      .max(200)
      .optional(),
    definitionDigest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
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
export function permissionExecutor(run: RunRecord, capability?: string): string {
  const external = /^external\.([^.]+)\./.exec(capability ?? '')?.[1];
  if (external && externalAgentProviderSchema.safeParse(external).success)
    return 'external:' + external;
  if (run.binding?.agentDebug)
    return `debug:${run.binding.agentDebug.agentId}:${run.binding.agentDebug.behaviorDigest}`;
  if (run.binding?.agent)
    return `agent:${run.binding.agent.agentId}:${run.binding.agent.installationId}`;
  return 'builtin:assistant';
}
export function scopeCovers(grant: PermissionScope, wanted: PermissionScope): boolean {
  if (grant.kind === 'resources' && wanted.kind === 'resources')
    return (
      (!wanted.contractDigests ||
        wanted.contractDigests.every((digest) => grant.contractDigests?.includes(digest))) &&
      grant.definitionDigest === wanted.definitionDigest &&
      wanted.contextIds.every((id) => grant.contextIds.includes(id))
    );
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
  canAllowTask?: boolean;
  confirmationRequired?: boolean;
  requiresConfirmation?: boolean;
  settingsRevision?: number;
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

export type CapabilitySettingMode = 'unset' | 'allow' | 'deny';

export interface CapabilityAuthorizationRecord {
  id: string;
  runId: string;
  callId: string;
  capability: string;
  executorKey: string;
  basis: 'task-full-access';
  revision: number;
  createdAt: string;
}

export interface CapabilityRefusal {
  id: string;
  runId: string;
  executorKey: string;
  capability: string;
  settingsRevision: number;
  policyRevision: number;
  callId: string;
}
export interface CapabilityRejectionInput {
  run: RunRecord;
  callId: string;
  digest: string;
  principal: ExecutionPrincipal;
  refusal: (
    run: RunRecord,
    tool: string,
    args: Record<string, unknown>
  ) => Promise<CapabilityRefusal | null>;
}

/** Persistence boundary shared by personal-local and managed authorization. */
export interface CapabilityPermissionStorage {
  reject?(input: CapabilityRejectionInput): Promise<void>;
  automationConsent?(run: RunRecord): Promise<{ input: unknown; prepared: unknown } | null>;
  recordBasis?(accountId: string, record: CapabilityAuthorizationRecord): Promise<void>;
  records?(accountId: string, executorKey: string): Promise<CapabilityAuthorizationRecord[]>;
  refused?(
    runId: string,
    executorKey: string,
    capability: string,
    settingsRevision: number,
    policyRevision: number
  ): Promise<boolean>;
  refuse?(input: {
    id: string;
    runId: string;
    executorKey: string;
    capability: string;
    settingsRevision: number;
    policyRevision: number;
    callId: string;
  }): Promise<void>;
  remember?(input: {
    run: RunRecord;
    callId: string;
    digest: string;
    principal: ExecutionPrincipal;
    offerDigest: string;
    taskOnly: boolean;
    offer: (
      run: RunRecord,
      tool: string,
      args: Record<string, unknown>
    ) => Promise<PermissionOffer | null>;
  }): Promise<{ id: string; revision: number }>;
  taskGrant?(
    runId: string,
    executorKey: string,
    capability: string
  ): Promise<{
    scope: PermissionScope;
    settingsRevision: number;
    policyRevision: number;
  } | null>;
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
    ids: string[],
    executorKey?: string
  ): Promise<
    {
      capability: string;
      enabled: boolean;
      mode?: CapabilitySettingMode | null;
      revision: number;
      authorization_scope: CapabilityAuthorizationScope | null;
      migrated_from?: string | null;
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
      require_confirmation?: boolean;
    }[]
  >;
  updateSettings(
    accountId: string,
    updates: { capability: string; revision: number; scope: CapabilityAuthorizationScope | null }[],
    enabled: boolean,
    verify: () => void,
    mode?: CapabilitySettingMode,
    executorKey?: string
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

  async recordDelegation(run: RunRecord, offer: PermissionOffer, callId: string) {
    if (
      run.input.principal &&
      (await this.allows(permissionSource(run.input.principal), offer, {
        ...run,
        approvalPolicy: {
          mode: 'on_demand',
          revision: run.approvalPolicy?.revision ?? 0,
          updatedAt: run.updatedAt.toISOString(),
          updatedBy: run.input.principal.subject.id
        }
      }))
    )
      return;
    if (!run.input.principal || !(await this.allowsTaskDelegation(run, offer))) return;
    const { accountId } = await this.identity(permissionSource(run.input.principal));
    const record: CapabilityAuthorizationRecord = {
      id: newEntityId(),
      runId: run.id,
      callId,
      capability: offer.capability,
      executorKey: offer.executorKey,
      basis: 'task-full-access',
      revision: run.approvalPolicy?.revision ?? 0,
      createdAt: new Date().toISOString()
    };
    if (this.storage) {
      await this.storage.recordBasis?.(accountId, record);
      return;
    }
    await this.pool.query(
      `INSERT INTO capability_authorization_records(id,account_id,run_id,call_id,capability,executor_key,basis,revision,created_at)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT(run_id,call_id,executor_key,revision,basis) DO NOTHING`,
      [
        record.id,
        accountId,
        record.runId,
        record.callId,
        record.capability,
        record.executorKey,
        record.basis,
        record.revision,
        record.createdAt
      ]
    );
  }

  async records(
    source: IdentityAuthentication,
    executorKey = 'builtin:assistant'
  ): Promise<CapabilityAuthorizationRecord[]> {
    const { accountId } = await this.identity(source);
    if (this.storage) return (await this.storage.records?.(accountId, executorKey)) ?? [];
    const result = await this.pool.query(
      `SELECT id,run_id AS "runId",call_id AS "callId",capability,executor_key AS "executorKey",basis,revision,created_at AS "createdAt"
      FROM capability_authorization_records WHERE account_id=$1 AND executor_key=$2 ORDER BY created_at DESC LIMIT 100`,
      [accountId, executorKey]
    );
    return result.rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() }));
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

  async snapshot(actor: IdentityAuthentication, executorKey = 'builtin:assistant') {
    await this.refreshAvailability();
    const grants = await this.list(actor);
    const definitions = this.definitions();
    const snapshot = await this.contextsFor(
      actor,
      definitions.map((d) => d.id),
      executorKey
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
          migratedFrom: current.migratedFrom,
          mode: current.mode,
          defaultAllowed:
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
      executorKey,
      capabilities,
      records: await this.records(actor, executorKey),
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
  async contextsFor(
    source: IdentityAuthentication,
    capabilities: string[],
    executorKey = 'builtin:assistant'
  ) {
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
          require_confirmation?: boolean;
        }>(
          `SELECT capability,tenant_id,allow_use,allow_delegation,allow_persistent,require_confirmation
       FROM capability_enterprise_policies WHERE capability=ANY($1::text[]) AND tenant_id=ANY($2::text[])`,
          [ids, identity.contexts.filter((c) => c.kind !== 'personal').map((c) => c.tenantId)]
        );
    const settings = this.storage
      ? { rows: await this.storage.settings(identity.accountId, ids, executorKey) }
      : await this.pool.query<{
          capability: string;
          enabled: boolean;
          mode: CapabilitySettingMode | null;
          revision: number;
          authorization_scope: CapabilityAuthorizationScope | null;
          migrated_from?: string | null;
        }>(
          `SELECT capability,enabled,mode,revision,authorization_scope,migrated_from FROM account_capability_settings
       WHERE account_id=$1 AND capability=ANY($2::text[]) AND executor_key=$3`,
          [identity.accountId, ids, executorKey]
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
                : ('unset' as CapabilitySettingMode),
              authorizationScope: setting?.authorization_scope,
              settingsRevision: setting?.revision ?? 0,
              migratedFrom: setting?.migrated_from ?? null,
              accountId: identity.accountId,
              contexts: identity.contexts
                .filter((c) => {
                  const policy = policies?.get(c.tenantId);
                  return !policy || (policy.allow_use && policy.allow_delegation);
                })
                .map((c) => ({
                  ...c,
                  requiresConfirmation:
                    c.kind !== 'personal' &&
                    policies?.get(c.tenantId)?.require_confirmation === true,
                  canRemember:
                    c.kind === 'personal' || policies?.get(c.tenantId)?.allow_persistent !== false
                }))
            }
          ];
        })
      )
    };
  }

  async contexts(
    source: IdentityAuthentication,
    capability: string,
    executorKey = 'builtin:assistant'
  ) {
    return (await this.contextsFor(source, [capability], executorKey)).capabilities.get(
      capability
    )!;
  }

  async setEnabled(
    source: IdentityAuthentication,
    capability: string,
    enabled: boolean,
    revision: number,
    executorKey = 'builtin:assistant'
  ) {
    const { changes } = await this.updateSettings(
      source,
      [{ capability, revision }],
      enabled,
      undefined,
      executorKey
    );
    const result = changes[0]!;
    return { enabled: result.enabled, revision: result.revision };
  }

  async setEnabledBatch(
    source: IdentityAuthentication,
    items: { capability: string; revision: number; definitionDigest: string }[],
    enabled: boolean,
    executorKey = 'builtin:assistant'
  ) {
    if (
      !items.length ||
      items.length > 500 ||
      new Set(items.map((i) => i.capability)).size !== items.length
    )
      throw new Error('invalid_capability_batch');
    return this.updateSettings(source, items, enabled, undefined, executorKey);
  }

  async setMode(
    source: IdentityAuthentication,
    item: { capability: string; revision: number; definitionDigest: string },
    mode: CapabilitySettingMode,
    executorKey = 'builtin:assistant'
  ) {
    return this.updateSettings(source, [item], mode === 'allow', mode, executorKey);
  }

  private async updateSettings(
    source: IdentityAuthentication,
    items: { capability: string; revision: number; definitionDigest?: string }[],
    enabled: boolean,
    mode: CapabilitySettingMode = enabled ? 'allow' : 'deny',
    executorKey = 'builtin:assistant'
  ) {
    if (!(await this.executors(source)).some((e) => e.key === executorKey))
      throw new Error('executor_authorization_required');
    const current = await this.contextsFor(
      source,
      items.map((i) => i.capability),
      executorKey
    );
    const { accountId, contexts } = current.identity;
    const definitions = new Map(this.definitionsFor(contexts).map((d) => [d.id, d]));
    const updates = items.map((item) => {
      const definition = definitions.get(item.capability);
      if (definition && this.isSessionInternal(definition))
        throw new Error('session_capability_default_required');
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
    if (this.storage)
      return this.storage.updateSettings(accountId, updates, enabled, verify, mode, executorKey);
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
         INSERT INTO account_capability_settings(account_id,capability,enabled,revision,authorization_scope,mode,executor_key)
         SELECT $1,i.capability,$3,i.revision+1,i.scope,$4,$5 FROM input i
         WHERE i.revision=0 OR EXISTS (
           SELECT 1 FROM account_capability_settings s
           WHERE s.account_id=$1 AND s.capability=i.capability AND s.revision=i.revision AND s.executor_key=$5
         )
         ORDER BY i.capability COLLATE "C"
         ON CONFLICT(account_id,executor_key,capability) DO UPDATE SET
           enabled=EXCLUDED.enabled, authorization_scope=EXCLUDED.authorization_scope, mode=EXCLUDED.mode,migrated_from=NULL,
           revision=EXCLUDED.revision, updated_at=now()
         WHERE account_capability_settings.revision=EXCLUDED.revision-1
         RETURNING capability,enabled,revision,authorization_scope`,
        [accountId, JSON.stringify(updates), enabled, mode, executorKey]
      );
      if (result.rows.length !== items.length) throw new Error('capability_setting_conflict');
      await client.query(
        `INSERT INTO account_capability_setting_events(id,account_id,capability,enabled,revision,authorization_scope,mode,executor_key)
         SELECT e.id,$1,e.capability,$3,e.revision,e.scope,$4,$5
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
          mode,
          executorKey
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
    const executorKey = permissionExecutor(run, capability);
    const context = await this.contexts(permissionSource(principal), capability, executorKey);
    const refused = this.storage
      ? await this.storage.refused?.(
          run.id,
          executorKey,
          capability,
          context.settingsRevision,
          run.approvalPolicy?.revision ?? 0
        )
      : (
          await this.pool.query(
            'SELECT 1 FROM capability_run_refusals WHERE run_id=$1 AND executor_key=$2 AND capability=$3 AND settings_revision=$4 AND policy_revision=$5',
            [
              run.id,
              executorKey,
              capability,
              context.settingsRevision,
              run.approvalPolicy?.revision ?? 0
            ]
          )
        ).rowCount;
    if (refused) return null;
    return this.offerFromContext(run, capability, args, context);
  }

  async denialReason(run: RunRecord, capability: string, args: Record<string, unknown>) {
    const definition = this.definition(capability, run);
    if (!definition?.registered)
      return { code: 'CAPABILITY_UNAVAILABLE', message: '此能力当前不可用。' };
    if (!run.input.principal)
      return { code: 'CAPABILITY_IDENTITY_REQUIRED', message: '当前执行身份无法使用此能力。' };
    const context = await this.contexts(
      permissionSource(run.input.principal),
      capability,
      permissionExecutor(run, capability)
    );
    if (context.mode === 'deny' && !this.isSessionInternal(definition, args))
      return {
        code: 'CAPABILITY_DISABLED',
        message: `「${definition.title}」已对当前智能体停用。可在授权页修改。`
      };
    if (this.offerFromContext(run, capability, args, context))
      return {
        code: 'CAPABILITY_TASK_REFUSED',
        message: `你已拒绝本任务使用「${definition.title}」。修改授权或执行权限后可重新申请。`
      };
    if (definition.tenantId && definition.tenantId !== run.tenantId)
      return {
        code: 'CAPABILITY_RESOURCE_SCOPE_DENIED',
        message: '当前任务无权使用此资源范围内的能力。'
      };
    return {
      code: 'CAPABILITY_POLICY_DENIED',
      message: '当前资源权限或企业使用、委托策略不允许此操作。'
    };
  }

  /** A refusal lasts until this task's mode or the executor's setting changes. */
  private async refusalFor(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    callId: string
  ) {
    const offer = await this.offer(run, capability, args);
    if (
      !offer ||
      !run.input.principal ||
      (await this.allows(permissionSource(run.input.principal), offer, run, args))
    )
      return null;
    return {
      id: newEntityId(),
      runId: run.id,
      executorKey: offer.executorKey,
      capability,
      settingsRevision: offer.settingsRevision ?? 0,
      policyRevision: run.approvalPolicy?.revision ?? 0,
      callId
    };
  }

  async recordRefusal(
    run: RunRecord,
    capability: string,
    args: Record<string, unknown>,
    callId: string
  ) {
    const input = await this.refusalFor(run, capability, args, callId);
    if (!input) return;
    if (this.storage) {
      await this.storage.refuse?.(input);
      return;
    }
    await this.pool.query(
      `INSERT INTO capability_run_refusals(id,run_id,executor_key,capability,settings_revision,policy_revision,source_call_id)
      VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(run_id,executor_key,capability) DO UPDATE SET
      settings_revision=EXCLUDED.settings_revision,policy_revision=EXCLUDED.policy_revision,source_call_id=EXCLUDED.source_call_id`,
      [
        input.id,
        input.runId,
        input.executorKey,
        input.capability,
        input.settingsRevision,
        input.policyRevision,
        input.callId
      ]
    );
  }

  /** Persist the denial and the no-repeat marker in the same approval transaction. */
  async reject(run: RunRecord, callId: string, digest: string, principal: ExecutionPrincipal) {
    await this.identity(permissionSource(principal));
    if (
      run.input.principal?.subject.id !== principal.subject.id ||
      run.tenantId !== principal.tenantId ||
      run.workspaceId !== principal.workspaceId
    )
      throw new Error('permission_owner_required');
    const refusal = (current: RunRecord, tool: string, args: Record<string, unknown>) =>
      this.refusalFor(current, tool, args, callId);
    if (this.storage) {
      if (!this.storage.reject) throw new Error('permission_rejection_unavailable');
      return this.storage.reject({ run, callId, digest, principal, refusal });
    }
    const persist = async (
      client: PoolClient,
      current: RunRecord,
      tool: string,
      args: Record<string, unknown>
    ) => {
      const value = await refusal(current, tool, args);
      if (!value) return;
      await client.query(
        `INSERT INTO capability_run_refusals(id,run_id,executor_key,capability,settings_revision,policy_revision,source_call_id)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(run_id,executor_key,capability) DO UPDATE SET
        settings_revision=EXCLUDED.settings_revision,policy_revision=EXCLUDED.policy_revision,source_call_id=EXCLUDED.source_call_id`,
        [
          value.id,
          value.runId,
          value.executorKey,
          value.capability,
          value.settingsRevision,
          value.policyRevision,
          value.callId
        ]
      );
    };
    const store = this.managed!.runs(this.pool);
    if ((await store.listCalls(run.id)).some((call) => call.id === callId)) {
      const result = await store.decideApproval(
        {
          runId: run.id,
          callId,
          requestDigest: digest,
          decision: 'rejected',
          principal,
          now: new Date()
        },
        async (client, current, call, outcome) => {
          if (outcome === 'decided')
            await persist(client, current, call.capabilityId, toolUserArguments(call.input));
        }
      );
      if (result.outcome === 'rejected') throw new Error('permission_request_stale');
      return;
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const locked = (
        await client.query(
          "SELECT input,approval_policy FROM agent_runs WHERE id=$1 AND status='running' AND NOT (barrier->>'active')::boolean FOR UPDATE",
          [run.id]
        )
      ).rows[0];
      if (!locked || locked.input.principal?.subject.id !== principal.subject.id)
        throw new Error('permission_request_stale');
      const current = { ...run, input: locked.input, approvalPolicy: locked.approval_policy };
      const row = (
        await client.query(
          "SELECT * FROM agent_run_tool_approvals WHERE run_id=$1 AND call_id=$2 AND arguments_digest=$3 AND status='pending' AND expires_at>now() FOR UPDATE",
          [run.id, callId, digest]
        )
      ).rows[0];
      if (!row) throw new Error('permission_request_stale');
      await persist(
        client,
        current,
        row.tool_name,
        typeof row.arguments_json === 'string'
          ? JSON.parse(row.arguments_json)
          : (row.arguments_json ?? {})
      );
      await client.query(
        "UPDATE agent_run_tool_approvals SET status='rejected',decided_at=now(),decided_by=$3 WHERE run_id=$1 AND call_id=$2",
        [run.id, callId, principal.subject.id]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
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
    const grouped = new Map<string, string[]>();
    for (const id of ids) {
      const key = permissionExecutor(run, id);
      grouped.set(key, [...(grouped.get(key) ?? []), id]);
    }
    const visible = new Set<string>();
    for (const [executorKey, group] of grouped) {
      const current = await this.contextsFor(permissionSource(principal), group, executorKey);
      for (const id of group)
        if (this.offerFromContext(run, id, {}, current.capabilities.get(id)!)) visible.add(id);
    }
    return visible;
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
    if (mode === 'deny' && !this.isSessionInternal(definition, args)) return null;
    const authorized = contexts;
    const relevant = definition.delegated
      ? authorized.filter((c) => definition.domain !== '通讯录' || c.kind !== 'personal')
      : authorized.filter((c) => c.tenantId === run.tenantId);
    if (!relevant.length) return null;
    const sessionId = run.input.sessionContext?.sessionId ?? run.id;
    if (!definition.delegated && !sessionId) return null;
    const scope: PermissionScope = {
      kind: 'resources',
      ...(definition.instances?.length
        ? { contractDigests: definition.instances.map(instanceContractDigest).sort() }
        : {}),
      contextIds: relevant.map((c) => c.id).sort(),
      ...('schema' in definition ? { definitionDigest: permissionDigest(definition.schema) } : {})
    };
    return {
      capability,
      title: definition.title,
      executorKey: permissionExecutor(run, capability),
      scope,
      scopeLabel: definition.delegated
        ? relevant.map((c) => c.name).join('、') + '中当前有权读取的资源'
        : '当前智能体在所列资源范围内使用这项能力；仍受资源权限和执行环境限制',
      canRemember: relevant.every((c) => c.canRemember) && !run.binding?.agentDebug,
      canAllowTask: true,
      requiresConfirmation: relevant.some((c) => c.requiresConfirmation),
      settingsRevision: context.settingsRevision,
      confirmationRequired:
        relevant.some((c) => c.requiresConfirmation) ||
        effectiveApprovalMode(run) === 'always_ask' ||
        ('sideEffect' in definition && definition.sideEffect !== 'none'),
      accountAuthorized:
        (enabled && authorizationCoversDefinition(authorizationScope, definition)) ||
        this.isSessionInternal(definition, args)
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
    const external = externalAgentProviderSchema.options
      .filter((provider) => this.definition('external.' + provider + '.run')?.registered)
      .map((provider) => ({ key: 'external:' + provider, name: externalAgentNames[provider] }));
    if (this.storage)
      return [
        { key: 'builtin:assistant', name: 'KeeCo 内置助手' },
        ...external,
        ...(await this.storage.executors(contexts.map((c) => c.tenantId)))
      ];
    const installed = await this.pool.query(
      `SELECT i.id,i.agent_id,a.name FROM agent_installations i
      JOIN agents a ON a.id=i.agent_id WHERE i.tenant_id=ANY($1::text[]) AND i.status='installed'
      ORDER BY a.name,i.id`,
      [contexts.map((c) => c.tenantId)]
    );
    return [
      { key: 'builtin:assistant', name: 'KeeCo 内置助手' },
      ...external,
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
    const { contexts, enabled, configured, authorizationScope, mode } = await this.contexts(
      source,
      offer.capability,
      offer.executorKey
    );
    const definition = this.definition(offer.capability, run);
    const scopeIds =
      offer.scope.kind === 'resources' ? offer.scope.contextIds : [offer.scope.contextId];
    if (
      !definition?.registered ||
      !scopeIds.length ||
      scopeIds.some(
        (id) =>
          !id ||
          !contexts.some(
            (c) => c.id === id && (!definition.tenantId || c.tenantId === definition.tenantId)
          )
      )
    )
      return false;
    if (run && (run.status !== 'running' || run.barrier.active)) return false;
    if (
      (mode === 'deny' && !this.isSessionInternal(definition, args)) ||
      (run && offer.executorKey !== permissionExecutor(run, offer.capability))
    )
      return false;
    if (definition?.instances && !run) return false;
    if (run && (await this.allowsTaskDelegation(run, offer))) return true;
    if (run) {
      const grant = this.storage
        ? await this.storage.taskGrant?.(run.id, offer.executorKey, offer.capability)
        : (
            await this.pool.query<{
              scope: PermissionScope;
              settingsRevision: number;
              policyRevision: number;
            }>(
              'SELECT scope,settings_revision AS "settingsRevision",policy_revision AS "policyRevision" FROM capability_task_delegations WHERE run_id=$1 AND executor_key=$2 AND capability=$3',
              [run.id, offer.executorKey, offer.capability]
            )
          ).rows[0];
      if (
        grant &&
        grant.settingsRevision === offer.settingsRevision &&
        grant.policyRevision === (run.approvalPolicy?.revision ?? 0) &&
        scopeCovers(grant.scope, offer.scope)
      )
        return true;
    }
    if (definition?.registered && this.isSessionInternal(definition, args))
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

  /** Full access delegates only within the live task and its live parent chain. */
  async allowsTaskDelegation(run: RunRecord, offer: PermissionOffer): Promise<boolean> {
    if (offer.executorKey !== permissionExecutor(run, offer.capability)) return false;
    const seen = new Set<string>();
    let current: RunRecord | null = run;
    while (current) {
      if (
        seen.has(current.id) ||
        seen.size >= 64 ||
        current.status !== 'running' ||
        current.barrier.active ||
        effectiveApprovalMode(current) !== 'full_access'
      )
        return false;
      if (
        current.input.principal?.source === 'automation' &&
        !(await this.automationDelegates(current, offer.capability))
      )
        return false;
      seen.add(current.id);
      const parentId: string | null | undefined =
        current.parentRunId ?? current.input.sessionContext?.parentRunId;
      if (!parentId) return true;
      current = this.storage
        ? await this.storage.getRun(parentId)
        : await this.managed!.runs(this.pool).getRun(parentId);
      if (
        !current ||
        current.tenantId !== run.tenantId ||
        current.input.principal?.subject.id !== run.input.principal?.subject.id
      )
        return false;
      if (!(await this.offer(current, offer.capability, {}))) return false;
    }
    return false;
  }

  private async automationDelegates(run: RunRecord, capability: string): Promise<boolean> {
    // The occurrence's frozen consent and prepared binding are trusted admission
    // facts. The model cannot supply them in a tool argument or approval mode.
    const consent = this.storage
      ? await this.storage.automationConsent?.(run)
      : (
          await this.pool.query(
            `SELECT a.input,a.prepared FROM automation_runs a JOIN agent_executions e ON e.automation_run_id=a.id
        WHERE e.native_run_id=$1 AND a.tenant_id=$2 AND a.owner_user_id=$3 AND a.status='running'`,
            [run.id, run.tenantId, run.input.principal?.subject.id]
          )
        ).rows[0];
    if (!consent || !run.binding) return false;
    const input = consent.input as {
      permission?: string;
      researchConsent?: { htmlReports?: boolean };
    } | null;
    const prepared = consent.prepared as { binding?: { closureDigest?: string } } | null;
    return (
      input?.permission === 'scoped_research' &&
      !!input.researchConsent &&
      prepared?.binding?.closureDigest === run.binding.closureDigest &&
      run.binding.tools.every((tool) =>
        ['research.fetch', 'report.html'].includes(tool.capability)
      ) &&
      (capability === 'research.fetch' ||
        (capability === 'report.html' && input.researchConsent.htmlReports === true))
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
    const { accountId, contexts, mode, settingsRevision } = await this.contexts(
      source,
      offer.capability,
      offer.executorKey
    );
    if (mode === 'deny') throw new Error('capability_disabled');
    if (offer.settingsRevision !== undefined && offer.settingsRevision !== settingsRevision)
      throw new Error('capability_setting_conflict');
    if (
      offer.scope.kind === 'resources' &&
      offer.scope.contextIds.some((id) => !contexts.some((c) => c.id === id && c.canRemember))
    )
      throw new Error('permission_scope_changed');
    const client = connection ?? (await this.pool.connect());
    try {
      if (!connection) await client.query('BEGIN');
      if (offer.scope.kind !== 'resources') throw new Error('persistent_scope_required');
      const scope = {
        contextIds: offer.scope.contextIds,
        ...(offer.scope.contractDigests
          ? { contractDigests: [...offer.scope.contractDigests] }
          : {}),
        ...(offer.scope.definitionDigest ? { definitionDigest: offer.scope.definitionDigest } : {})
      };
      const setting = await client.query(
        `INSERT INTO account_capability_settings
        (account_id,executor_key,capability,enabled,revision,authorization_scope,mode)
        VALUES($1,$2,$3,true,$4,$5,'allow') ON CONFLICT(account_id,executor_key,capability)
        DO UPDATE SET enabled=true,revision=EXCLUDED.revision,authorization_scope=EXCLUDED.authorization_scope,mode='allow',migrated_from=NULL,updated_at=now()
        WHERE account_capability_settings.revision=$4-1 RETURNING revision`,
        [accountId, offer.executorKey, offer.capability, settingsRevision + 1, scope]
      );
      if (!setting.rowCount) throw new Error('capability_setting_conflict');
      await client.query(
        `INSERT INTO account_capability_setting_events
        (id,account_id,executor_key,capability,enabled,revision,authorization_scope,mode)
        VALUES($1,$2,$3,$4,true,$5,$6,'allow')`,
        [newEntityId(), accountId, offer.executorKey, offer.capability, settingsRevision + 1, scope]
      );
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const previous = (
        await client.query(
          'SELECT updated_at FROM capability_authorizations WHERE id=$1 AND account_id=$2 FOR UPDATE',
          [id, accountId]
        )
      ).rows[0];
      const grant = (
        await client.query(
          `UPDATE capability_authorizations SET revoked_at=now(),revision=revision+1,updated_at=now()
        WHERE id=$1 AND account_id=$2 AND revision=$3 AND revoked_at IS NULL RETURNING executor_key,capability,revision`,
          [id, accountId, revision]
        )
      ).rows[0];
      if (!grant) throw new Error('authorization_conflict');
      await client.query(
        "INSERT INTO capability_authorization_events(id,authorization_id,account_id,action,revision) VALUES($1,$2,$3,'revoke',$4)",
        [newEntityId(), id, accountId, grant.revision]
      );
      const setting = (
        await client.query(
          `UPDATE account_capability_settings SET mode='unset',migrated_from=NULL,enabled=false,authorization_scope=NULL,revision=revision+1,updated_at=now()
        WHERE account_id=$1 AND executor_key=$2 AND capability=$3 AND updated_at<=$4 RETURNING revision`,
          [accountId, grant.executor_key, grant.capability, previous?.updated_at]
        )
      ).rows[0];
      if (setting)
        await client.query(
          `INSERT INTO account_capability_setting_events(id,account_id,executor_key,capability,enabled,revision,mode)
        VALUES($1,$2,$3,$4,false,$5,'unset')`,
          [newEntityId(), accountId, grant.executor_key, grant.capability, setting.revision]
        );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  private async saveTask(
    client: PoolClient,
    run: RunRecord,
    offer: PermissionOffer,
    callId: string
  ) {
    const result = await client.query(
      `INSERT INTO capability_task_delegations
      (id,run_id,executor_key,capability,scope,settings_revision,policy_revision,source_call_id)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT(run_id,executor_key,capability) DO UPDATE SET
      scope=EXCLUDED.scope,settings_revision=EXCLUDED.settings_revision,policy_revision=EXCLUDED.policy_revision,source_call_id=EXCLUDED.source_call_id RETURNING id`,
      [
        newEntityId(),
        run.id,
        offer.executorKey,
        offer.capability,
        offer.scope,
        offer.settingsRevision ?? 0,
        run.approvalPolicy?.revision ?? 0,
        callId
      ]
    );
    return { id: result.rows[0].id as string, revision: 1 };
  }

  /** Keeps remembered decision and current call approval atomic. Bridged and original
   * pending calls use the same grant owner and their own approval transaction. */
  async remember(
    run: RunRecord,
    callId: string,
    digest: string,
    principal: ExecutionPrincipal,
    offerDigest: string,
    taskOnly = false
  ) {
    const source = permissionSource(principal);
    await this.identity(source);
    if (
      run.input.principal?.subject.id !== principal.subject.id ||
      run.tenantId !== principal.tenantId
    )
      throw new Error('permission_owner_required');
    if (this.storage) {
      if (!this.storage.remember) throw new Error('persistent_permission_unavailable');
      return this.storage.remember({
        run,
        callId,
        digest,
        principal,
        offerDigest,
        taskOnly,
        offer: (current, tool, args) => this.offer(current, tool, args)
      });
    }
    const priorDecision = async (client: PoolClient) => {
      const prior = await client.query(
        `SELECT authorization_id AS id,revision FROM capability_permission_decisions
        WHERE run_id=$1 AND call_id=$2 AND principal_id=$3 AND request_digest=$4 AND offer_digest=$5 AND task_only=$6`,
        [run.id, callId, principal.subject.id, digest, offerDigest, taskOnly]
      );
      return prior.rows[0] as { id: string; revision: number } | undefined;
    };
    const saveDecision = async (client: PoolClient, saved: { id: string; revision: number }) => {
      await client.query(
        `INSERT INTO capability_permission_decisions(run_id,call_id,principal_id,request_digest,offer_digest,task_only,authorization_id,revision)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
        [
          run.id,
          callId,
          principal.subject.id,
          digest,
          offerDigest,
          taskOnly,
          saved.id,
          saved.revision
        ]
      );
    };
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
            authorization = await priorDecision(client);
            if (!authorization) throw new Error('permission_request_stale');
            return;
          }
          const offer = await this.offer(
            currentRun,
            call.capabilityId,
            toolUserArguments(call.input)
          );
          if (
            !offer ||
            (taskOnly ? !offer.canAllowTask : !offer.canRemember) ||
            permissionDigest(offer) !== offerDigest
          )
            throw new Error('permission_offer_changed');
          authorization = taskOnly
            ? await this.saveTask(client, currentRun, offer, callId)
            : await this.save(source, offer, { runId: run.id, callId }, client);
          await saveDecision(client, authorization);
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
        const approved = await client.query(
          `SELECT 1 FROM agent_run_tool_approvals WHERE run_id=$1 AND call_id=$2
          AND arguments_digest=$3 AND status='approved' AND decided_by=$4`,
          [run.id, callId, digest, principal.subject.id]
        );
        const prior = approved.rowCount ? await priorDecision(client) : undefined;
        if (prior) {
          await client.query('COMMIT');
          return prior;
        }
        throw new Error('permission_request_stale');
      }
      const args =
        typeof row.arguments_json === 'string'
          ? JSON.parse(row.arguments_json)
          : row.arguments_json;
      const offer = await this.offer(liveRun, row.tool_name, args ?? {});
      if (!offer || (taskOnly ? !offer.canAllowTask : !offer.canRemember))
        throw new Error('persistent_permission_not_allowed');
      if (permissionDigest(offer) !== offerDigest) throw new Error('permission_offer_changed');
      const saved = taskOnly
        ? await this.saveTask(client, liveRun, offer, callId)
        : await this.save(source, offer, { runId: run.id, callId }, client);
      await saveDecision(client, saved);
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
      throw new Error(
        `capability_unavailable: ${'unavailableReason' in definition ? (definition.unavailableReason ?? '') : ''}`
      );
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
