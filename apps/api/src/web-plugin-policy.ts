import type { WebPluginAdmission } from './web-plugin-admission.js';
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
  directory: resourceDefinitions('通讯录', { 'directory.read': '读取通讯录' }),
  notifications: resourceDefinitions(
    '通知',
    { 'notifications.read': '读取通知', 'notifications.markRead': '标记已读' },
    ['notifications.markRead']
  ),
  meeting: resourceDefinitions('会议', { 'meeting.read': '读取会议' }),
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
type PolicyDomain = Domain;

export function webPluginPolicy(pool: Pool, plugins: WebPluginAdmission) {
  const policyFor = async (
    proof: ResourceAuthentication | undefined,
    domain: PolicyDomain,
    _required: readonly string[],
    user?: { id: string; tenantId: string }
  ) => {
    if (!proof)
      throw Object.assign(new Error('application_credential_required'), {
        statusCode: 403,
        applicationPublicMessage: '当前凭据无权访问此应用。'
      });
    const use = await plugins.resolve(proof, domain);
    return async (db: Pool | PoolClient, lock: boolean) => {
      await plugins.check(db, use, lock);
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
    const checks = [await policyFor(proof, 'todos', todos)];
    if (notices.length) checks.push(await policyFor(proof, 'notifications', notices));
    return pgTransaction(pool, async (client) => {
      for (const check of checks) await check(client, true);
      const result = await action();
      for (const check of checks) await check(client, true);
      return result;
    });
  };
  const withNotifications = async <T>(
    proof: ResourceAuthentication | undefined,
    capability: string,
    action: () => Promise<T>
  ) => {
    const check = await policyFor(proof, 'notifications', [capability]);
    return pgTransaction(pool, async (client) => {
      await check(client, true);
      const result = await action();
      await check(client, true);
      return result;
    });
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
    registerApplicationSettingsRoutes(
      app,
      async (request, itemId) => {
        const proof = request.accountPrincipal?.authentication;
        if (!proof) throw Object.assign(new Error('authentication_required'), { statusCode: 401 });
        if (request.method !== 'GET' && !sameOrigin(request))
          throw Object.assign(new Error('app_store_forbidden'), { statusCode: 403 });
        const domain = await plugins.domain(proof, itemId);
        if (!Object.hasOwn(definitions, domain))
          throw Object.assign(new Error('plugin_permission_out_of_scope'), { statusCode: 403 });
        const policyItemId = itemId;
        const key = 'application:' + policyItemId;
        const catalog = definitions[domain as Domain];
        const policy = { key, capabilities: catalog.map((d) => d.id) };
        const settings = new CapabilityPermissions(pool, () => catalog);
        settings.attachApplicationSettings({
          policyFor: (owner, item) =>
            owner === proof.accountId && item === policyItemId ? policy : null,
          policyKey: (capability) => (policy.capabilities.includes(capability) ? key : undefined)
        });
        return { permissions: settings, source: proof, policy };
      },
      '/api/v1/plugins/installations/:id/permissions'
    );
  return {
    forSession,
    discloseSession,
    withTodos,
    withNotifications,
    withMeetingRead,
    withResourceAccess,
    registerSettings
  };
}
