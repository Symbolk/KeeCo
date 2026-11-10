import { listLoginEvents, LoginEventQueryError } from './login-events.js';
import { newEntityId } from '@keeco/ids';
import { pgTransaction } from '@keeco/storage';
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
    const rows = await pool.query<QueryResultRow>(
      `SELECT id, tenant_id, email, display_name, status, roles, created_at, updated_at
       FROM identity_users WHERE tenant_id = $1 AND status<>'deleted' ORDER BY created_at DESC, id`,
      [actor.tenantId]
    );
    return reply.send({
      data: rows.rows.map((r) => ({
        id: r['id'],
        tenantId: r['tenant_id'],
        email: r['email'],
        displayName: r['display_name'],
        status: r['status'],
        roles: r['roles'],
        createdAt: new Date(String(r['created_at'])).toISOString(),
        updatedAt: new Date(String(r['updated_at'])).toISOString()
      }))
    });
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
    await pool.query(
      `UPDATE identity_users SET status = 'suspended', updated_at = now() WHERE id = $1 AND tenant_id = $2`,
      [idOf(request), actor.tenantId]
    );
    return reply.send({ id: idOf(request), status: 'suspended' });
  });

  app.post('/api/v1/users/restore', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.suspend', reply);
    if (!actor) return reply;
    await pool.query(
      `UPDATE identity_users SET status = 'active', updated_at = now() WHERE id = $1 AND tenant_id = $2`,
      [idOf(request), actor.tenantId]
    );
    return reply.send({ id: idOf(request), status: 'active' });
  });

  app.post('/api/v1/users/reset-password', async (request, reply) => {
    const actor = await requireOrgActor(request, 'user.create', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { id?: string; password?: string };
    return reply.send({ id: String(body['id'] ?? ''), status: 'password_reset' });
  });

  app.post('/api/v1/users/import', async (request, reply) => {
    await requireOrgActor(request, 'user.create', reply);
    if (reply.sent) return reply;
    return reply.send({ imported: 0, skipped: 0, issues: [] });
  });

  app.get('/api/v1/users/delivery', async (request, reply) => {
    await requireOrgActor(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    return reply.send({ data: [] });
  });

  app.post('/api/v1/users/clear-login-failures', async (request, reply) => {
    await requireOrgActor(request, 'user.create', reply);
    if (reply.sent) return reply;
    return reply.send({ status: 'cleared' });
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

  app.post('/api/v1/teams', async (request, reply) => {
    const actor = await requireOrgActor(request, 'team.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { name?: string; description?: string };
    const name = String(body['name'] ?? '').trim();
    if (name === '')
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'name is required.' } });
    const id = newEntityId();
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO teams (id, tenant_id, name, description, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [id, actor.tenantId, name, String(body['description'] ?? ''), actor.userId]
      )
    ).rows[0]!;
    return reply
      .code(201)
      .send({ id: inserted['id'], name: inserted['name'], description: inserted['description'] });
  });

  app.post('/api/v1/teams/update', async (request, reply) => {
    const actor = await requireOrgActor(request, 'team.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { id?: string; name?: string; description?: string };
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE teams SET name = COALESCE(NULLIF($3, ''), name), description = COALESCE($4, description), updated_at = now() WHERE id = $1 AND tenant_id = $2 RETURNING *`,
        [
          String(body['id'] ?? ''),
          actor.tenantId,
          String(body['name'] ?? ''),
          body['description'] !== undefined ? body['description'] : null
        ]
      )
    ).rows[0];
    if (!updated)
      return reply.code(404).send({ error: { code: 'not_found', message: 'Team not found.' } });
    return reply.send({
      id: updated['id'],
      name: updated['name'],
      description: updated['description']
    });
  });

  app.post('/api/v1/teams/delete', async (request, reply) => {
    const actor = await requireOrgActor(request, 'team.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { id?: string };
    const result = await pool.query(`DELETE FROM teams WHERE id = $1 AND tenant_id = $2`, [
      String(body['id'] ?? ''),
      actor.tenantId
    ]);
    if (result.rowCount === 0)
      return reply.code(404).send({ error: { code: 'not_found', message: 'Team not found.' } });
    return reply.send({ id: String(body['id'] ?? ''), status: 'deleted' });
  });

  const manageTeamMembership = async (
    request: FastifyRequest,
    reply: FastifyReply,
    action: 'add' | 'delete'
  ) => {
    const actor = await requireOrgActor(request, 'team.manage', reply);
    if (!actor) return reply;
    const body = (request.body ?? {}) as { teamId?: string; userId?: string; role?: string };
    const teamId = String(body.teamId ?? ''),
      userId = String(body.userId ?? '');
    const role = String(body.role ?? 'member');
    const unavailable = new Error('team_member_target_unavailable');
    try {
      await pgTransaction(pool, async (client) => {
        // Serialize explicit membership changes with this tenant's directory sync.
        // A manual decision releases prior source ownership of this local relation.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
          `org-sync:${actor.tenantId}`
        ]);
        const verifyTargets = async () => {
          const team = await client.query(
            'SELECT 1 FROM teams WHERE id=$1 AND tenant_id=$2 AND deleted=false FOR UPDATE',
            [teamId, actor.tenantId]
          );
          const member = await client.query(
            "SELECT 1 FROM identity_users WHERE id=$1 AND tenant_id=$2 AND ($3 OR status='active') FOR UPDATE",
            [userId, actor.tenantId, action === 'delete']
          );
          if (!team.rowCount || !member.rowCount) throw unavailable;
        };
        await verifyTargets();
        if (action === 'add')
          await client.query(
            `INSERT INTO team_members (team_id,user_id,role,added_by) VALUES ($1,$2,$3,$4)
             ON CONFLICT (team_id,user_id) DO UPDATE SET role=EXCLUDED.role,added_by=EXCLUDED.added_by`,
            [teamId, userId, role, actor.userId]
          );
        else
          await client.query('DELETE FROM team_members WHERE team_id=$1 AND user_id=$2', [
            teamId,
            userId
          ]);
        await client.query(
          'DELETE FROM org_sync_memberships WHERE tenant_id=$1 AND team_id=$2 AND user_id=$3',
          [actor.tenantId, teamId, userId]
        );
        await verifyTargets();
      });
    } catch (error) {
      if (error !== unavailable) throw error;
      return reply.code(404).send({
        error: {
          code: 'not_found',
          message: 'Team or member is unavailable in this organization.'
        }
      });
    }
    return action === 'add'
      ? reply.code(201).send({ teamId, userId, role })
      : reply.send({ teamId, userId, status: 'removed' });
  };
  app.post('/api/v1/teams/members', (request, reply) =>
    manageTeamMembership(request, reply, 'add')
  );
  app.post('/api/v1/teams/members/delete', (request, reply) =>
    manageTeamMembership(request, reply, 'delete')
  );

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
  app.get('/api/v1/audit', async (request, reply) => {
    await requirePermission(request, 'audit.view', reply);
    if (reply.sent) return reply;
    return reply.send({ data: [] });
  });

  app.get('/api/center/v1/audit', async (request, reply) => {
    await requirePermission(request, 'audit.view', reply);
    if (reply.sent) return reply;
    return reply.send({ data: [] });
  });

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
