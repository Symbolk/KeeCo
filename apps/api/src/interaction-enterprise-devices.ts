/**
 * Enterprise devices (WP12 step 1, design §13/A23 — 设备 overlay) — the
 * DB-backed enterprise device registry face:
 *
 *   GET    /api/v1/interactions/enterprise-devices       member discovery
 *   POST   /api/v1/interactions/enterprise-devices       tenant admin registers
 *   DELETE /api/v1/interactions/enterprise-devices/:nodeId tenant admin revokes
 *
 * Paired nodes pair to ONE account (WP10); this registry is how an enterprise
 * makes company-provided nodes usable by every LIVE member without pairing
 * per member. Membership is the sole entitlement and it is LIVE: discovery
 * joins the caller's current account memberships, so leaving a tenant or
 * revoking a row drops the device from the next resolution — no cache, no
 * epoch to bump, and the node credential, its pairing account and personal
 * devices are untouched (A23: 个人资源保留，企业资源即时按策略失效).
 * Registration is a collective-tenant act mirroring the attach overlay's
 * gates: only an organization/team tenant admin may register or revoke.
 *
 * Union semantics (deliberate contrast with attach refs): the same node
 * registered by two of the caller's enterprises grants twice — discovery
 * lists both rows with their tenant names; there is no ambiguity to refuse
 * because eligibility is a capability grant over a node identity, not a
 * model-quoted alias resolving to a per-enterprise URL.
 *
 * Honest boundary: the remote dispatch consumer of this eligibility composes
 * with WP08/WP11 remote providers — the registry and discovery face land
 * now, dispatch-side consumption rides that seam.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { entityIdSchema } from '@keeco/interaction-contracts';
import type { EnterpriseDeviceStore } from '@keeco/interaction-node';
import type { AccountEnterpriseContext } from '@keeco/identity';

const deviceBodySchema = z.strictObject({
  nodeId: entityIdSchema,
  /** Operator-facing label; not a model-resolvable alias. */
  label: z.string().min(1).max(120).optional()
});

const deviceParamsSchema = z.strictObject({ nodeId: entityIdSchema });

/** Live enterprise contexts of an account; identity owns this query. */
export type EnterpriseContextSource = (accountId: string) => Promise<AccountEnterpriseContext[]>;

interface Principal {
  readonly accountId: string | null;
  readonly userId: string | null;
  readonly tenantId: string | null;
}

const principalOf = (request: FastifyRequest): Principal | null => {
  const principal = request.sessionPrincipal;
  if (!principal) return null;
  return {
    accountId: principal.accountId ?? null,
    userId: principal.user?.id ?? null,
    tenantId: principal.user?.tenantId ?? null
  };
};

interface AccountPrincipal {
  readonly accountId: string;
  readonly userId: string | null;
  readonly tenantId: string | null;
}

const accountRequired = (request: FastifyRequest): AccountPrincipal | null => {
  const principal = principalOf(request);
  return principal && principal.accountId !== null
    ? { accountId: principal.accountId, userId: principal.userId, tenantId: principal.tenantId }
    : null;
};

/** tenant_admin of the caller's current tenant (same SQL the participation
 * service trusts for its last-administrator guard). */
async function isTenantAdmin(pool: Pool, userId: string): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM identity_user_roles ur
     JOIN identity_roles r ON r.id=ur.role_id AND r.code='tenant_admin' AND NOT r.deleted
     WHERE ur.user_id=$1`,
    [userId]
  );
  return result.rowCount === 1;
}

/** The caller's current tenant must be an active, non-SSO collective space —
 * personal/platform tenants have no enterprise devices to register. */
async function collectiveTenantOf(
  pool: Pool,
  tenantId: string
): Promise<{ ok: true } | { ok: false; code: 'tenant_not_eligible' | 'permission_denied' }> {
  const result = await pool.query<{ kind: string; status: string; sso_required: boolean }>(
    `SELECT kind, status, sso_required FROM identity_tenants WHERE id=$1`,
    [tenantId]
  );
  const tenant = result.rows[0];
  if (!tenant || tenant.status !== 'active' || !['organization', 'team'].includes(tenant.kind))
    return { ok: false, code: 'tenant_not_eligible' };
  // An account-session proof cannot satisfy enterprise SSO — the same line
  // readResourceIdentity draws for grant expansion.
  if (tenant.sso_required) return { ok: false, code: 'permission_denied' };
  return { ok: true };
}

export interface InteractionEnterpriseDeviceOptions {
  readonly pool: Pool;
  readonly store: EnterpriseDeviceStore;
  readonly contextsOfAccount: EnterpriseContextSource;
}

export function registerInteractionEnterpriseDeviceRoutes(
  app: FastifyInstance,
  options: InteractionEnterpriseDeviceOptions
) {
  const forbidden = (reply: FastifyReply, code: string, message: string) =>
    reply.code(403).send({ error: { code, message } });

  app.get('/api/v1/interactions/enterprise-devices', async (request, reply) => {
    const principal = accountRequired(request);
    if (!principal)
      return forbidden(
        reply,
        'account_resolution_required',
        '会话未能解析到权威账号（accountId）。'
      );
    const contexts = await options.contextsOfAccount(principal.accountId);
    const devices = await options.store.listActive(contexts.map((context) => context.tenantId));
    const contextOf = new Map(contexts.map((context) => [context.tenantId, context]));
    return reply.code(200).send({
      devices: devices.map((device) => {
        const context = contextOf.get(device.tenantId);
        return {
          id: device.id,
          nodeId: device.nodeId,
          label: device.label,
          tenantId: device.tenantId,
          tenantName: context?.name ?? '',
          tenantKind: context?.kind ?? '',
          createdAt: device.createdAt
        };
      })
    });
  });

  app.post('/api/v1/interactions/enterprise-devices', async (request, reply) => {
    const principal = accountRequired(request);
    if (!principal || principal.userId === null || principal.tenantId === null)
      return forbidden(
        reply,
        'account_resolution_required',
        '会话未能解析到权威账号（accountId）。'
      );
    const eligible = await collectiveTenantOf(options.pool, principal.tenantId);
    if (!eligible.ok)
      return eligible.code === 'tenant_not_eligible'
        ? forbidden(reply, 'tenant_not_eligible', '个人或平台空间不能注册企业设备。')
        : forbidden(reply, 'permission_denied', '该空间不支持企业设备注册。');
    if (!(await isTenantAdmin(options.pool, principal.userId)))
      return reply
        .code(403)
        .send({ error: { code: 'permission_denied', message: '只有企业管理员可注册企业设备。' } });
    const body = deviceBodySchema.parse(request.body ?? {});
    const registered = await options.store.register({
      tenantId: principal.tenantId,
      nodeId: body.nodeId,
      ...(body.label === undefined ? {} : { label: body.label }),
      createdByAccountId: principal.accountId
    });
    if (!registered.registered)
      return reply
        .code(409)
        .send({ error: { code: 'duplicate_node', message: '该节点已是生效企业设备。' } });
    return reply.code(201).send({
      device: {
        id: registered.record.id,
        nodeId: registered.record.nodeId,
        tenantId: registered.record.tenantId,
        createdAt: registered.record.createdAt
      }
    });
  });

  app.delete('/api/v1/interactions/enterprise-devices/:nodeId', async (request, reply) => {
    const principal = accountRequired(request);
    if (!principal || principal.userId === null || principal.tenantId === null)
      return forbidden(
        reply,
        'account_resolution_required',
        '会话未能解析到权威账号（accountId）。'
      );
    const eligible = await collectiveTenantOf(options.pool, principal.tenantId);
    if (!eligible.ok)
      return eligible.code === 'tenant_not_eligible'
        ? forbidden(reply, 'tenant_not_eligible', '个人或平台空间没有企业设备。')
        : forbidden(reply, 'permission_denied', '该空间不支持企业设备管理。');
    if (!(await isTenantAdmin(options.pool, principal.userId)))
      return reply
        .code(403)
        .send({ error: { code: 'permission_denied', message: '只有企业管理员可撤销企业设备。' } });
    const params = deviceParamsSchema.parse(request.params);
    const revoked = await options.store.revoke({
      tenantId: principal.tenantId,
      nodeId: params.nodeId
    });
    if (!revoked)
      return reply.code(404).send({ error: { code: 'not_found', message: '该设备不存在。' } });
    return reply.code(200).send({
      device: { id: revoked.id, nodeId: revoked.nodeId, revokedAt: revoked.revokedAt }
    });
  });
}
