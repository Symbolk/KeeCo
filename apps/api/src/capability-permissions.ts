import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import {
  CapabilityPermissions,
  ACCOUNT_CAPABILITY_EXECUTOR,
  permissionScopeSchema,
  permissionDigest,
  authorizationCoversDefinition
} from '@keeco/execution-plane';
import { enterpriseCapabilityProvided } from './enterprise-resource-provenance.js';

/** User-owned management, independent of the selected enterprise page. */
export function registerCapabilityPermissionRoutes(
  app: FastifyInstance,
  permissions: CapabilityPermissions,
  canManage: (user: { id: string; tenantId: string }, permission: string) => Promise<boolean>
) {
  const source = (request: FastifyRequest) => {
    const principal = request.sessionPrincipal;
    const value =
      request.accountPrincipal?.authentication ??
      principal?.accountAuthentication ??
      principal?.authenticatedUserId ??
      principal?.user.id ??
      request.localActor?.userId;
    if (!value) throw Object.assign(new Error('authentication_required'), { statusCode: 401 });
    return value;
  };
  app.get('/api/v1/account/capability-authorizations', async (request) => {
    const actor = source(request);
    const grants = await permissions.list(actor);
    const definitions = permissions.definitions();
    const snapshot = await permissions.contextsFor(
      actor,
      definitions.map((d) => d.id)
    );
    const identity = snapshot.identity;
    const capabilities = permissions
      .definitionsFor(identity.contexts, definitions)
      .filter((d) => !d.tenantId || identity.contexts.some((c) => c.tenantId === d.tenantId))
      .map((d) => {
        const current = snapshot.capabilities.get(d.id)!;
        return {
          ...d,
          enterpriseProvided: enterpriseCapabilityProvided(d, current.contexts),
          definitionDigest: permissionDigest(d),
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
    const executors = await permissions.executors(actor);
    return {
      accountId: identity.accountId,
      capabilities,
      grants,
      executorNames: Object.fromEntries(executors.map((e) => [e.key, e.name])),
      executors: [...new Set([...executors.map((e) => e.key), ...grants.map((g) => g.executorKey)])]
    };
  });
  app.post('/api/v1/account/capability-settings', async (request, reply) => {
    const input = z
      .strictObject({
        capability: z.string().min(1),
        enabled: z.boolean(),
        revision: z.number().int().nonnegative()
      })
      .safeParse(request.body);
    if (!input.success)
      return reply.code(400).send({ error: { code: 'invalid_capability_setting' } });
    try {
      return await permissions.setEnabled(
        source(request),
        input.data.capability,
        input.data.enabled,
        input.data.revision
      );
    } catch {
      return reply.code(409).send({ error: { code: 'capability_setting_conflict' } });
    }
  });
  app.post('/api/v1/account/capability-settings/batch', async (request, reply) => {
    const input = z
      .strictObject({
        enabled: z.boolean(),
        items: z
          .array(
            z.strictObject({
              capability: z.string().min(1),
              revision: z.number().int().nonnegative(),
              definitionDigest: z.string().regex(/^[a-f0-9]{64}$/)
            })
          )
          .min(1)
          .max(500)
          .refine((items) => new Set(items.map((i) => i.capability)).size === items.length)
      })
      .safeParse(request.body);
    if (!input.success)
      return reply.code(400).send({ error: { code: 'invalid_capability_batch' } });
    try {
      return await permissions.setEnabledBatch(
        source(request),
        input.data.items,
        input.data.enabled
      );
    } catch {
      return reply.code(409).send({
        error: {
          code: 'capability_batch_conflict',
          message: '有操作的授权状态或使用条件已变化，本次修改未保存。请刷新后重新确认。'
        }
      });
    }
  });
  const grantSchema = z.strictObject({
    executorKey: z.string().min(1).max(500).default(ACCOUNT_CAPABILITY_EXECUTOR),
    capability: z.string(),
    scope: permissionScopeSchema
  });
  app.post('/api/v1/account/capability-authorizations', async (request, reply) => {
    const input = grantSchema.safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: { code: 'invalid_authorization' } });
    const actor = source(request),
      definition = permissions.definition(input.data.capability);
    // Exact call scopes can only originate from a trusted pending call.
    if (!definition?.delegated || input.data.scope.kind !== 'resources')
      return reply.code(400).send({ error: { code: 'pending_call_required' } });
    const executors = await permissions.executors(actor);
    if (!executors.some((e) => e.key === input.data.executorKey))
      return reply.code(403).send({ error: { code: 'executor_authorization_required' } });
    try {
      return await permissions.save(actor, {
        ...input.data,
        title: definition.title,
        scopeLabel: '',
        canRemember: true
      });
    } catch {
      return reply.code(409).send({
        error: {
          code: 'authorization_scope_changed',
          message: '授权范围或企业策略已变化，请刷新后重试。'
        }
      });
    }
  });
  app.post('/api/v1/account/capability-authorizations/:id/revoke', async (request, reply) => {
    const input = z.strictObject({ revision: z.number().int().positive() }).safeParse(request.body);
    if (!input.success) return reply.code(400).send({ error: { code: 'invalid_revision' } });
    try {
      await permissions.revoke(
        source(request),
        (request.params as { id: string }).id,
        input.data.revision
      );
      return { ok: true };
    } catch {
      return reply.code(409).send({ error: { code: 'authorization_conflict' } });
    }
  });
  const managedTenant = async (request: FastifyRequest) => {
    const target = (request.query as { tenantId?: string }).tenantId;
    const context = (await permissions.identity(source(request))).contexts.find(
      (c) => c.tenantId === target && c.kind !== 'personal'
    );
    const user = context ? { id: context.id, tenantId: context.tenantId } : undefined;
    if (!user || !(await canManage(user, 'capability.policy.manage')))
      throw Object.assign(new Error('forbidden'), { statusCode: 403 });
    return user;
  };
  app.get('/api/v1/capability-permission-policies', async (request) => {
    const user = await managedTenant(request);
    return {
      tenantId: user.tenantId,
      capabilities: permissions
        .definitionsFor([{ id: user.id, tenantId: user.tenantId }])
        .filter((d) => !d.tenantId || d.tenantId === user.tenantId)
        // These rows edit the enterprise's policy, including its policy for built-in tools.
        .map((d) => ({ ...d, enterpriseProvided: true })),
      policies: (
        await permissions.pool.query(
          'SELECT capability,allow_use AS "allowUse",allow_delegation AS "allowDelegation",allow_persistent AS "allowPersistent",revision FROM capability_enterprise_policies WHERE tenant_id=$1',
          [user.tenantId]
        )
      ).rows
    };
  });
  app.post('/api/v1/capability-permission-policies', async (request, reply) => {
    const user = await managedTenant(request);
    const input = z
      .strictObject({
        tenantId: z.string().min(1),
        capability: z.string(),
        allowUse: z.boolean(),
        allowDelegation: z.boolean(),
        allowPersistent: z.boolean(),
        revision: z.number().int().nonnegative()
      })
      .safeParse(request.body);
    if (!input.success || !permissions.definition(input.data.capability))
      return reply.code(400).send({ error: { code: 'invalid_policy' } });
    const p = input.data;
    if (p.tenantId !== user.tenantId)
      return reply.code(409).send({ error: { code: 'policy_target_changed' } });
    const client = await permissions.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `INSERT INTO capability_enterprise_policies(tenant_id,capability,allow_use,allow_delegation,allow_persistent,updated_by)
        SELECT $1,$2,$3,$4,$5,$6 WHERE $7=0
        ON CONFLICT(tenant_id,capability) DO NOTHING RETURNING revision`,
        [
          user.tenantId,
          p.capability,
          p.allowUse,
          p.allowDelegation,
          p.allowPersistent,
          user.id,
          p.revision
        ]
      );
      const updated = result.rowCount
        ? result
        : await client.query(
            `UPDATE capability_enterprise_policies SET allow_use=$3,allow_delegation=$4,allow_persistent=$5,updated_by=$6,revision=revision+1,updated_at=now()
        WHERE tenant_id=$1 AND capability=$2 AND revision=$7 RETURNING revision`,
            [
              user.tenantId,
              p.capability,
              p.allowUse,
              p.allowDelegation,
              p.allowPersistent,
              user.id,
              p.revision
            ]
          );
      if (!updated.rowCount) {
        await client.query('ROLLBACK');
        return reply.code(409).send({ error: { code: 'policy_conflict' } });
      }
      await client.query(
        'INSERT INTO capability_enterprise_policy_events(id,tenant_id,capability,policy,revision,updated_by) VALUES($1,$2,$3,$4,$5,$6)',
        [newEntityId(), user.tenantId, p.capability, p, updated.rows[0].revision, user.id]
      );
      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });
}
