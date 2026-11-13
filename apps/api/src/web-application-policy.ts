import { AppStoreError, type ApplicationService } from '@keeco/app-store';
import type { WebTodoInstallations } from '@keeco/plugins/composition';
import { TodoError } from '@keeco/plugins/builtin/personal-todos';
import type { FastifyInstance } from 'fastify';
import type { Pool, PoolClient } from 'pg';
import { readResourceIdentity, type ResourceAuthentication } from '@keeco/identity';
import { CapabilityPermissions, type SystemCapability } from '@keeco/execution-plane';
import { pgExecutor, pgTransaction } from '@keeco/storage';
import { withSessionCommitPolicy } from '@keeco/session';
import { sameOrigin } from './management-credentials.js';
import {
  sessionApplicationDefinitions,
  type SessionApplicationGuard
} from './session-application-policy.js';
import { registerApplicationSettingsRoutes } from './application-permissions.js';

const todoDefinitions: SystemCapability[] = Object.entries({
  read: '读取待办',
  create: '新建待办',
  update: '更新待办',
  delete: '删除待办'
}).map(([operation, title]) => ({
  id: 'todos.' + operation,
  capability: 'todos.' + operation,
  title,
  description: title,
  domain: '待办',
  sideEffect: operation === 'read' ? 'none' : 'idempotent',
  schema: { type: 'object', properties: {} },
  registered: true
}));
function resourceDefinitions(
  domain: string,
  labels: Record<string, string>,
  mutations: readonly string[] = []
): SystemCapability[] {
  return Object.entries(labels).map(([id, title]) => ({
    id,
    capability: id,
    title,
    description: title,
    domain,
    sideEffect: mutations.includes(id) ? 'external-unknown' : 'none',
    schema: { type: 'object', properties: {} },
    registered: true
  }));
}
const definitions = {
  sessions: sessionApplicationDefinitions,
  todos: todoDefinitions,
  documents: resourceDefinitions('文档', { 'documents.read': '读取文档' }),
  files: resourceDefinitions(
    '文件',
    { 'files.list': '浏览个人文件', 'files.read': '读取个人文件', 'files.manage': '管理个人文件' },
    ['files.manage']
  ),
  projects: resourceDefinitions(
    '项目与代码',
    {
      'projects.read': '读取项目',
      'projects.files.read': '读取项目文件',
      'projects.files.write': '写入项目文件'
    },
    ['projects.files.write']
  )
};
type Domain = keyof typeof definitions;
type PolicyDomain = Domain | 'notifications' | 'meeting';

export function webApplicationPolicy(
  pool: Pool,
  initialize: (accountId: string, domain: PolicyDomain) => Promise<string>,
  todoHost: WebTodoInstallations | undefined,
  applications: () => ApplicationService | undefined
) {
  const itemFor = async (accountId: string, domain: PolicyDomain) => {
    const mapping = await pgExecutor(pool).query<{ item_id: string }>(
      `SELECT item_id FROM store_source_items WHERE owner_kind='account' AND owner_id=$1
       AND source_identity='keeco.native-descriptions' AND source_key=$2`,
      [accountId, domain]
    );
    return mapping.rows[0]?.item_id ?? initialize(accountId, domain);
  };
  const permissions = new CapabilityPermissions(pool);
  const policyFor = async (
    proof: ResourceAuthentication | undefined,
    domain: PolicyDomain,
    required: readonly string[],
    user?: { id: string; tenantId: string },
    itemId?: string
  ) => {
    if (!proof)
      throw Object.assign(new Error('application_credential_required'), {
        statusCode: 403,
        applicationPublicMessage: '当前凭据无权访问此应用。'
      });
    const key = 'application:' + (itemId ?? (await itemFor(proof.accountId, domain)));
    return async (db: Pool | PoolClient, lock: boolean) => {
      const identity = await readResourceIdentity(
        db,
        { account: proof, ...(user ? { user } : {}) },
        lock
      );
      if (!identity)
        throw Object.assign(new Error('application_credential_revoked'), {
          statusCode: 403,
          applicationPublicMessage: '当前凭据已失效。'
        });
      if (lock) {
        // Use the writer's lock key even for a first setting (there is no row to lock yet).
        for (const capability of [...new Set(required)].sort())
          await db.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
            `${proof.accountId}:${key}:${capability}`
          ]);
      }
      const result = await db.query<{
        capability: string;
        enabled: boolean;
        mode: 'allow' | 'deny' | 'unset' | null;
      }>(
        `SELECT capability,enabled,mode FROM account_capability_settings
         WHERE account_id=$1 AND executor_key=$2 AND capability=ANY($3::text[])`,
        [proof.accountId, key, required]
      );
      for (const row of result.rows)
        permissions.requireApplicationPolicy(
          row.mode ?? (row.enabled ? 'allow' : 'deny'),
          row.capability
        );
    };
  };
  const forSession = (proof?: ResourceAuthentication): SessionApplicationGuard => ({
    async withPermissions(actor, required, task) {
      const check = await policyFor(proof, 'sessions', required, {
        id: actor.userId,
        tenantId: actor.tenantId
      });
      await check(pgExecutor(pool), false);
      return withSessionCommitPolicy(pool, (client) => check(client, true), task);
    }
  });
  const discloseSession = async (
    proof: ResourceAuthentication | undefined,
    actor: { tenantId: string; userId: string },
    publish: () => void
  ) => {
    const check = await policyFor(proof, 'sessions', ['sessions.read'], {
      id: actor.userId,
      tenantId: actor.tenantId
    });
    await pgTransaction(pool, async (client) => {
      await check(client, true);
      publish();
    });
  };
  // The source and destination checks share the transaction of a confirmed copy.
  const withMeetingRead = async <T>(
    proof: ResourceAuthentication | undefined,
    action: () => Promise<T>
  ) => {
    const check = await policyFor(proof, 'meeting', ['meeting.read']);
    return pgTransaction(pool, async (client) => {
      await check(client, true);
      const result = await action();
      await check(client, true);
      return result;
    });
  };
  const withTodos = async <T>(
    proof: ResourceAuthentication | undefined,
    required: readonly string[],
    action: () => Promise<T>
  ) => {
    const todos = required.filter((capability) => capability.startsWith('todos.'));
    const notices = required.filter((capability) => capability.startsWith('notifications.'));
    if (!todos.length || todos.length + notices.length !== required.length)
      throw new Error('invalid_todo_policy');
    if (!proof) throw new TodoError(403, '待办调用缺少受信主体。');
    if (!todoHost) throw new TodoError(503, '待办应用暂不可用。');
    try {
      return await todoHost.withHumanUse(proof.accountId, todos, async (itemId) => {
        const checks = [await policyFor(proof, 'todos', todos, undefined, itemId)];
        if (notices.length) checks.push(await policyFor(proof, 'notifications', notices));
        return pgTransaction(pool, async (client) => {
          for (const check of checks) await check(client, true);
          const result = await action();
          for (const check of checks) await check(client, true);
          return result;
        });
      });
    } catch (error) {
      if (error instanceof AppStoreError)
        throw new TodoError(409, '待办应用状态已变更，请刷新后重试。');
      throw error;
    }
  };
  const withResourceAccess = async <T>(
    proof: ResourceAuthentication | undefined,
    actor: { tenantId: string; userId: string },
    domain: 'files' | 'projects' | 'documents',
    required: readonly string[],
    read: () => Promise<T>,
    commitsWrite = false
  ): Promise<T> => {
    const check = await policyFor(proof, domain, required, {
      id: actor.userId,
      tenantId: actor.tenantId
    });
    // File and project mutations inherit this transaction and its permission locks.
    if (commitsWrite)
      return pgTransaction(pool, async (client) => {
        await check(client, true);
        return read();
      });
    // Content and project providers may await external I/O. Release the policy
    // connection during the read, then revalidate before disclosing its result.
    await pgTransaction(pool, (client) => check(client, true));
    const result = await read();
    await pgTransaction(pool, (client) => check(client, true));
    return result;
  };
  const registerSettings = (app: FastifyInstance) =>
    registerApplicationSettingsRoutes(app, async (request, itemId) => {
      const proof = request.accountPrincipal?.authentication;
      if (!proof) throw Object.assign(new Error('authentication_required'), { statusCode: 401 });
      if (request.method !== 'GET' && !sameOrigin(request))
        throw Object.assign(new Error('app_store_forbidden'), { statusCode: 403 });
      const mapping = await pool.query<{ source_key: Domain }>(
        `SELECT source_key FROM store_source_items WHERE owner_kind='account' AND owner_id=$1
         AND source_identity='keeco.native-descriptions' AND item_id=$2 AND source_key=ANY($3::text[])`,
        [proof.accountId, itemId, Object.keys(definitions)]
      );
      let domain = mapping.rows[0]?.source_key;
      if (!domain) {
        const owner = { kind: 'account' as const, id: proof.accountId };
        const current = await applications()?.catalog.get(owner, itemId);
        if (
          current?.owner.kind === owner.kind &&
          current.owner.id === owner.id &&
          current.kind === 'builtin'
        ) {
          if (current.key === 'keeco.files') domain = 'files';
          else if (current.key === 'keeco.documents') domain = 'documents';
        }
      }
      if (!domain)
        throw Object.assign(new Error('application_permission_out_of_scope'), { statusCode: 403 });
      // Catalog intake does not reset an account's persisted permission owner.
      // Resource reads and settings resolve the same durable authorization key.
      const policyItemId = await itemFor(proof.accountId, domain);
      const key = 'application:' + policyItemId;
      const catalog = definitions[domain];
      const policy = { key, capabilities: catalog.map((d) => d.id) };
      const settings = new CapabilityPermissions(pool, () => catalog);
      settings.attachApplicationSettings({
        policyFor: (owner, item) =>
          owner === proof.accountId && item === policyItemId ? policy : null,
        policyKey: (capability) => (policy.capabilities.includes(capability) ? key : undefined)
      });
      return { permissions: settings, source: proof, policy };
    });
  return {
    forSession,
    discloseSession,
    withTodos,
    withMeetingRead,
    withResourceAccess,
    registerSettings
  };
}
