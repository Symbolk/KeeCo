import { listAdminUsers } from './admin-user-directory.js';
import { registerAdminAuditRoutes } from './admin-audit.js';
import { listLoginEvents, LoginEventQueryError } from './login-events.js';
import { registerOrganizationTeamCommands } from './organization-team-commands.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import type { IdentityService } from '@keeco/identity';
import { registerMonthlyQuotaAdmin } from './monthly-quota-admin.js';
import { listOrganizationMembers, listOrganizationTeams } from './organization-directory.js';

/**
 * Admin surfaces: users CRUD (list/create/delete/suspend/restore/reset/
 * import/external-identities), teams CRUD with membership, quota policies,
 * billing reference data, audit log, login events, protocol specs. All on
 * the existing identity_users table and migration 0066 tables.
 */

export interface AdminRouteOptions {
  pool: Pool;
  identity: IdentityService | null;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  authorizePlatform?: (
    actor: { tenantId: string; userId: string },
    permission: string
  ) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

export function registerAdminRoutes(app: FastifyInstance, options: AdminRouteOptions): void {
  const { pool, authorize, resolveActor } = options;

  const requirePermission = async (
    request: FastifyRequest,
    permission: string,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = resolveActor(request);
    if (!actor) {
      reply.code(401).send({
        error: { code: 'authentication_required', message: 'Authentication is required.' }
      });
      return null;
    }
    if (permission !== '' && !(await authorize(actor, permission))) {
      reply.code(403).send({ error: { code: 'forbidden', message: 'Permission is required.' } });
      return null;
    }
    return actor;
  };

  const idOf = (request: FastifyRequest): string =>
    String((request.query as { id?: string }).id ?? '').trim();

  /**
   * D7 presentation cut: member/team administration surfaces do not exist in
   * a personal space. The gate answers 404 personal_space (the concept is
   * absent, not forbidden — the frontend hides these pages wholesale), while
   * quota/billing/audit stay reachable as personal self-views.
   */
  const requireOrgActor = async (
    request: FastifyRequest,
    permission: string,
    reply: FastifyReply
  ): Promise<{ tenantId: string; userId: string } | null> => {
    const actor = await requirePermission(request, permission, reply);
    if (!actor) return null;
    const row = await pool.query<{ kind: string }>(
      'SELECT kind FROM identity_tenants WHERE id = $1',
      [actor.tenantId]
    );
    if (row.rows[0]?.kind === 'personal' || row.rows[0]?.kind === 'team') {
      reply.code(404).send({
        error: {
          code: row.rows[0].kind === 'team' ? 'team_space' : 'personal_space',
          message: 'This organization administration surface is not available in this work context.'
        }
      });
      return null;
    }
    return actor;
  };

  // ==================== users ====================
  app.get('/api/v1/users', async (request, reply) => {
    const actor = await requireOrgActor(request, 'workspace.access', reply);
    if (!actor) return reply;
    return listAdminUsers(
      pool,
      actor.tenantId,
      request.query as Record<string, unknown>,
      await authorize(actor, 'audit.view')
    );
  });

  app.get('/api/v1/users/account-id', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.create', reply);
    if (!actor) return reply;
    const result = await pool.query<{ account_id: string }>(
      `SELECT a.id AS account_id FROM identity_users u
       JOIN identity_account_memberships m ON m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked'
       JOIN identity_accounts a ON a.id=m.account_id
       WHERE u.tenant_id=$1 AND u.id=$2 AND u.status<>'deleted'`,
      [actor.tenantId, idOf(request)]
    );
    if (!result.rows[0])
      return reply.code(404).send({
        error: { code: 'account_id_unavailable', message: '无法读取成员的统一账号 ID。' }
      });
    return { accountId: result.rows[0].account_id };
  });

  app.post('/api/v1/users', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.create', reply);
    if (!actor) return reply;
    return reply.code(409).send({
      error: {
        code: 'member_invitation_required',
        message: '企业成员请通过邀请码或目录同步加入；账号由本人注册或关联，企业不能代建个人账号。'
      }
    });
  });

  app.post('/api/v1/users/delete', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.delete', reply);
    if (!actor) return reply;
    await pool.query(
      `UPDATE identity_users SET status = 'deleted', updated_at = now() WHERE id = $1 AND tenant_id = $2`,
      [idOf(request), actor.tenantId]
    );
    return reply.send({ id: idOf(request), status: 'deleted' });
  });

  app.post('/api/v1/users/suspend', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.suspend', reply);
    if (!actor) return reply;
    const changed = await pool.query(
      `UPDATE identity_users SET status = 'suspended', updated_at = now()
       WHERE id = $1 AND tenant_id = $2 AND status='active'`,
      [idOf(request), actor.tenantId]
    );
    if (!changed.rowCount)
      return reply.code(409).send({
        error: { code: 'member_state_changed', message: '成员不存在或状态已变更，请刷新列表。' }
      });
    return reply.send({ id: idOf(request), status: 'suspended' });
  });

  app.post('/api/v1/users/restore', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.suspend', reply);
    if (!actor) return reply;
    const changed = await pool.query(
      `UPDATE identity_users u SET status = 'active', updated_at = now()
       WHERE u.id = $1 AND u.tenant_id = $2
         AND (u.status='suspended' OR (u.status='invited' AND EXISTS (
           SELECT 1 FROM identity_account_memberships m
           WHERE m.user_id=u.id AND m.tenant_id=u.tenant_id AND m.status='linked'
         )))`,
      [idOf(request), actor.tenantId]
    );
    if (!changed.rowCount)
      return reply.code(409).send({
        error: { code: 'member_state_changed', message: '成员不存在或状态已变更，请刷新列表。' }
      });
    return reply.send({ id: idOf(request), status: 'active' });
  });

  app.post('/api/v1/users/reset-password', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.create', reply);
    if (!actor) return reply;
    return reply.code(409).send({
      error: { code: 'credential_owner_required', message: '统一账号密码由账号本人管理。' }
    });
  });

  app.post('/api/v1/users/import', async (request, reply) => {
    await requireOrgActor(request, 'user.create', reply);
    if (reply.sent) return reply;
    return reply.send({ imported: 0, skipped: 0, issues: [] });
  });

  app.get('/api/v1/users/delivery', async (request, reply) => {
    await requireOrgActor(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.code(409).send({
      error: { code: 'credential_delivery_unavailable', message: '没有可交付的成员临时密码。' }
    });
  });

  app.post('/api/v1/users/clear-login-failures', async (request, reply) => {
    await requireOrgActor(request, 'user.create', reply);
    if (reply.sent) return reply;
    return reply.code(409).send({
      error: { code: 'login_counter_unavailable', message: '当前无法清除成员的登录错误计数。' }
    });
  });

  app.get('/api/v1/users/deactivation-impact', async (request, reply) => {
    await requireOrgActor(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.send({ teams: 0, workflows: 0, collaborations: 0, documents: 0 });
  });

  app.get('/api/v1/users/external-identities', async (request, reply) => {
    const actor = await requireOrgActor(request, 'workspace.access', reply);
    if (!actor) return reply;
    const rows = await pool
      .query<QueryResultRow>(
        `SELECT * FROM identity_external_identities WHERE tenant_id = $1 LIMIT 50`,
        [actor.tenantId]
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    return reply.send({
      data: rows.rows.map((r) => ({ id: r['id'], provider: r['provider'], openId: r['open_id'] }))
    });
  });

  app.post('/api/v1/users/external-identities/delete', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.delete', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { id?: string };
    await pool
      .query(`DELETE FROM identity_external_identities WHERE id = $1 AND tenant_id = $2`, [
        String(body['id'] ?? ''),
        actor.tenantId
      ])
      .catch(() => undefined);
    return reply.send({ id: String(body['id'] ?? ''), status: 'deleted' });
  });

  // ==================== teams ====================
  app.get('/api/v1/identity/members-governance', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.create', reply);
    if (!actor) return reply;
    return reply.send(await listOrganizationMembers(pool, actor.tenantId));
  });
  app.get('/api/v1/teams', async (request, reply) => {
    const actor = await requireOrgActor(request, 'workspace.access', reply);
    if (!actor) return reply;
    return reply.send({ data: await listOrganizationTeams(pool, actor.tenantId) });
  });

  registerOrganizationTeamCommands(app, options, requireOrgActor);

  registerMonthlyQuotaAdmin(app, options);

  app.post('/api/v1/billing/exchange-rates/sync', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.code(501).send({
      error: {
        code: 'business_operation_not_implemented',
        message: 'This business operation is not implemented.'
      }
    });
  });
  app.get('/api/v1/billing/calibrations', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.send({ data: [] });
  });
  app.get('/api/v1/billing/provider-bills', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const rows = await pool
      .query<QueryResultRow>(
        `SELECT * FROM billing_provider_bills WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50`,
        [actor.tenantId]
      )
      .catch(() => ({ rows: [] as QueryResultRow[] }));
    return reply.send({
      data: rows.rows.map((r) => ({
        id: r['id'],
        provider: r['provider'],
        amount: String(r['amount_cents']),
        status: r['status']
      }))
    });
  });
  app.post('/api/v1/billing/provider-bills', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    return reply.code(501).send({
      error: {
        code: 'business_operation_not_implemented',
        message: 'This business operation is not implemented.'
      }
    });
  });

  // ==================== audit + login events + protocol specs ====================
  registerAdminAuditRoutes(app, options);

  app.get('/api/v1/login-events', async (request, reply) => {
    const actor = await requirePermission(request, 'audit.view', reply);
    if (!actor) return reply;
    try {
      return await listLoginEvents(pool, actor.tenantId, request.query as Record<string, unknown>);
    } catch (error) {
      if (error instanceof LoginEventQueryError)
        return reply
          .code(400)
          .send({ error: { code: 'invalid_login_event_query', message: error.message } });
      throw error;
    }
  });
}
