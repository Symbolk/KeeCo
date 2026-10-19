import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';

/**
 * Tenant management — the center surface for tenant lifecycle (create,
 * update, suspend) with governance configuration (plan, region, language,
 * retention, model group, SSO policy) and per-tenant quotas. Reads gate
 * workspace.access; writes gate tenant.manage (the directory-admin
 * permission family that system_admin and tenant_admin hold).
 */

export interface TenantRouteOptions {
  pool: Pool;
  authorize: (actor: { tenantId: string; userId: string }, permission: string) => Promise<boolean>;
  resolveActor: (request: FastifyRequest) => { tenantId: string; userId: string } | null;
}

function tenantWire(row: QueryResultRow): Record<string, unknown> {
  return {
    id: row['id'],
    name: row['name'],
    status: row['status'],
    kind: row['kind'],
    ...(String(row['tenant_identifier'] ?? '') !== ''
      ? { tenantIdentifier: row['tenant_identifier'] }
      : {}),
    ...(String(row['enterprise_domain'] ?? '') !== ''
      ? { enterpriseDomain: row['enterprise_domain'] }
      : {}),
    managerEmails: row['manager_emails'],
    plan: row['plan'],
    region: row['region'],
    defaultLanguage: row['default_language'],
    dataRetentionDays: Number(row['data_retention_days']),
    modelGroup: row['model_group'],
    agentVisibility: row['agent_visibility'],
    connectorScope: row['connector_scope'],
    ssoRequired: row['sso_required'],
    apiKeyPolicy: row['api_key_policy'],
    auditRetentionDays: Number(row['audit_retention_days']),
    sensitiveConfigLock: row['sensitive_config_lock'],
    workspaceLimit: Number(row['workspace_limit']),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

function quotaWire(row: QueryResultRow): Record<string, unknown> {
  return {
    // tenant_quotas is keyed by tenant_id; it has no separate entity ID.
    id: row['tenant_id'],
    tenantId: row['tenant_id'],
    maxUsers: Number(row['max_users']),
    maxInstances: Number(row['max_instances']),
    maxRunningInstances: Number(row['max_running_instances']),
    billingCycleDay: Number(row['billing_cycle_day']),
    monthlyTokenLimit: String(row['monthly_token_limit']),
    monthlyCostLimitCents: String(row['monthly_cost_limit_cents']),
    memberMonthlyTokenLimit: String(row['member_monthly_token_limit']),
    memberMonthlyCostLimitCents: String(row['member_monthly_cost_limit_cents']),
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

function governanceWire(row: QueryResultRow): Record<string, unknown> {
  return {
    tenantId: row['id'],
    kind: row['kind'],
    tenantIdentifier: String(row['tenant_identifier'] ?? ''),
    enterpriseDomain: String(row['enterprise_domain'] ?? ''),
    managerEmails: row['manager_emails'],
    plan: row['plan'],
    region: row['region'],
    defaultLanguage: row['default_language'],
    dataRetentionDays: Number(row['data_retention_days']),
    workspaceLimit: Number(row['workspace_limit']),
    modelGroup: row['model_group'],
    agentVisibility: row['agent_visibility'],
    connectorScope: row['connector_scope'],
    ssoRequired: row['sso_required'],
    apiKeyPolicy: row['api_key_policy'],
    auditRetentionDays: Number(row['audit_retention_days']),
    sensitiveConfigLock: row['sensitive_config_lock'],
    createdAt: new Date(String(row['created_at'])).toISOString(),
    updatedAt: new Date(String(row['updated_at'])).toISOString()
  };
}

export function registerTenantRoutes(app: FastifyInstance, options: TenantRouteOptions): void {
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
    if (!(await authorize(actor, permission))) {
      reply.code(403).send({ error: { code: 'forbidden', message: 'Permission is required.' } });
      return null;
    }
    return actor;
  };

  // Enterprise metadata is scoped by the verified management principal, never
  // by a tenant ID supplied in the body or URL. Existing grants stay unchanged.
  app.get('/api/v1/org/profile', async (request, reply) => {
    const actor = await requirePermission(request, 'workspace.access', reply);
    if (!actor) return reply;
    const row = (
      await pool.query('SELECT id,name FROM identity_tenants WHERE id=$1', [actor.tenantId])
    ).rows[0];
    return row ? reply.send(row) : reply.code(404).send({ error: 'enterprise_unavailable' });
  });
  app.post('/api/v1/org/profile', async (request, reply) => {
    const actor = await requirePermission(request, 'tenant.manage', reply);
    if (!actor) return reply;
    let sameOrigin = false;
    try {
      sameOrigin =
        typeof request.headers.origin === 'string' &&
        new URL(request.headers.origin).origin ===
          new URL(`${request.protocol}://${request.host}`).origin;
    } catch {
      /* Invalid origins are refused. */
    }
    if (!sameOrigin) return reply.code(403).send({ error: 'same_origin_required' });
    const body = request.body as Record<string, unknown> | null;
    if (
      !body ||
      typeof body.name !== 'string' ||
      Object.keys(body).some((key) => key !== 'name') ||
      !body.name.trim() ||
      body.name.trim().length > 120
    )
      return reply.code(400).send({ error: 'invalid_enterprise_name' });
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const before = (
        await client.query('SELECT id,name FROM identity_tenants WHERE id=$1 FOR UPDATE', [
          actor.tenantId
        ])
      ).rows[0];
      if (!before) {
        await client.query('ROLLBACK');
        return reply.code(404).send({ error: 'enterprise_unavailable' });
      }
      const updated = (
        await client.query(
          'UPDATE identity_tenants SET name=$2,updated_at=now() WHERE id=$1 RETURNING id,name',
          [actor.tenantId, body.name.trim()]
        )
      ).rows[0];
      await client.query(
        `INSERT INTO identity_audit_log(id,tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at)
        VALUES($1,$2,$3,'enterprise.profile.updated','tenant',$2,$4,now())`,
        [
          newEntityId(),
          actor.tenantId,
          actor.userId,
          JSON.stringify({ before: before.name, after: updated.name })
        ]
      );
      await client.query('COMMIT');
      return reply.send(updated);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  });

  // ---- CRUD ----
  app.get('/api/center/v1/tenants', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    const rows = await pool.query<QueryResultRow>(
      `SELECT * FROM identity_tenants ORDER BY created_at DESC`
    );
    return reply.send({ data: rows.rows.map(tenantWire) });
  });

  app.post('/api/center/v1/tenants', async (request, reply) => {
    await requirePermission(request, 'tenant.manage', reply);
    if (reply.sent) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const name = String(body['name'] ?? '').trim();
    if (name === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'name is required.' } });
    }
    const id = newEntityId();
    const inserted = (
      await pool.query<QueryResultRow>(
        `INSERT INTO identity_tenants (id, name) VALUES ($1, $2) RETURNING *`,
        [id, name]
      )
    ).rows[0]!;
    // Default quota row
    await pool.query(`INSERT INTO tenant_quotas (tenant_id) VALUES ($1) ON CONFLICT DO NOTHING`, [
      id
    ]);
    return reply.code(201).send(tenantWire(inserted));
  });

  app.post('/api/center/v1/tenants/update', async (request, reply) => {
    await requirePermission(request, 'tenant.manage', reply);
    if (reply.sent) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'id is required.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const existing = (
      await pool.query<QueryResultRow>(`SELECT * FROM identity_tenants WHERE id = $1`, [id])
    ).rows[0];
    if (!existing) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Tenant not found.' } });
    }
    const sets: string[] = ['updated_at = now()'];
    const params: unknown[] = [id];
    const add = (column: string, value: unknown): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (typeof body['name'] === 'string' && body['name'].trim() !== '')
      add('name', body['name'].trim());
    if (typeof body['tenantIdentifier'] === 'string')
      add('tenant_identifier', body['tenantIdentifier']);
    if (typeof body['enterpriseDomain'] === 'string')
      add('enterprise_domain', body['enterpriseDomain']);
    if (Array.isArray(body['managerEmails']))
      add('manager_emails', JSON.stringify(body['managerEmails']));
    if (typeof body['plan'] === 'string') add('plan', body['plan']);
    if (typeof body['region'] === 'string') add('region', body['region']);
    if (typeof body['defaultLanguage'] === 'string')
      add('default_language', body['defaultLanguage']);
    if (typeof body['dataRetentionDays'] === 'number')
      add('data_retention_days', body['dataRetentionDays']);
    if (typeof body['modelGroup'] === 'string') add('model_group', body['modelGroup']);
    if (typeof body['agentVisibility'] === 'string')
      add('agent_visibility', body['agentVisibility']);
    if (typeof body['connectorScope'] === 'string') add('connector_scope', body['connectorScope']);
    if (typeof body['ssoRequired'] === 'boolean') add('sso_required', body['ssoRequired']);
    if (typeof body['apiKeyPolicy'] === 'string') add('api_key_policy', body['apiKeyPolicy']);
    if (typeof body['auditRetentionDays'] === 'number')
      add('audit_retention_days', body['auditRetentionDays']);
    if (typeof body['sensitiveConfigLock'] === 'boolean')
      add('sensitive_config_lock', body['sensitiveConfigLock']);
    if (typeof body['workspaceLimit'] === 'number') add('workspace_limit', body['workspaceLimit']);
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE identity_tenants SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
        params
      )
    ).rows[0]!;
    return reply.send(tenantWire(updated));
  });

  app.post('/api/center/v1/tenants/suspend', async (request, reply) => {
    await requirePermission(request, 'tenant.manage', reply);
    if (reply.sent) return reply;
    const body = (request.body ?? {}) as Record<string, unknown>;
    const id = String(body['id'] ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'id is required.' } });
    }
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE identity_tenants SET status = 'suspended', updated_at = now() WHERE id = $1 RETURNING *`,
        [id]
      )
    ).rows[0];
    if (!updated) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Tenant not found.' } });
    }
    return reply.send({ id, status: 'suspended' });
  });

  // ---- governance config ----
  app.get('/api/center/v1/tenants/governance-config', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'id is required.' } });
    }
    const row = (
      await pool.query<QueryResultRow>(`SELECT * FROM identity_tenants WHERE id = $1`, [id])
    ).rows[0];
    if (!row) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Tenant not found.' } });
    }
    return reply.send(governanceWire(row));
  });

  app.post('/api/center/v1/tenants/governance-config/update', async (request, reply) => {
    await requirePermission(request, 'tenant.manage', reply);
    if (reply.sent) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'id is required.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const existing = (
      await pool.query<QueryResultRow>(`SELECT * FROM identity_tenants WHERE id = $1`, [id])
    ).rows[0];
    if (!existing) {
      return reply.code(404).send({ error: { code: 'not_found', message: 'Tenant not found.' } });
    }
    const sets: string[] = ['updated_at = now()'];
    const params: unknown[] = [id];
    const add = (column: string, value: unknown): void => {
      params.push(value);
      sets.push(`${column} = $${params.length}`);
    };
    if (typeof body['tenantIdentifier'] === 'string')
      add('tenant_identifier', body['tenantIdentifier']);
    if (typeof body['enterpriseDomain'] === 'string')
      add('enterprise_domain', body['enterpriseDomain']);
    if (Array.isArray(body['managerEmails']))
      add('manager_emails', JSON.stringify(body['managerEmails']));
    if (typeof body['plan'] === 'string') add('plan', body['plan']);
    if (typeof body['region'] === 'string') add('region', body['region']);
    if (typeof body['defaultLanguage'] === 'string')
      add('default_language', body['defaultLanguage']);
    if (typeof body['dataRetentionDays'] === 'number')
      add('data_retention_days', body['dataRetentionDays']);
    if (typeof body['workspaceLimit'] === 'number') add('workspace_limit', body['workspaceLimit']);
    if (typeof body['modelGroup'] === 'string') add('model_group', body['modelGroup']);
    if (typeof body['agentVisibility'] === 'string')
      add('agent_visibility', body['agentVisibility']);
    if (typeof body['connectorScope'] === 'string') add('connector_scope', body['connectorScope']);
    if (typeof body['ssoRequired'] === 'boolean') add('sso_required', body['ssoRequired']);
    if (typeof body['apiKeyPolicy'] === 'string') add('api_key_policy', body['apiKeyPolicy']);
    if (typeof body['auditRetentionDays'] === 'number')
      add('audit_retention_days', body['auditRetentionDays']);
    if (typeof body['sensitiveConfigLock'] === 'boolean')
      add('sensitive_config_lock', body['sensitiveConfigLock']);
    const updated = (
      await pool.query<QueryResultRow>(
        `UPDATE identity_tenants SET ${sets.join(', ')} WHERE id = $1 RETURNING *`,
        params
      )
    ).rows[0]!;
    return reply.send(governanceWire(updated));
  });

  // ---- quota ----
  app.get('/api/center/v1/tenants/quota', async (request, reply) => {
    await requirePermission(request, 'workspace.access', reply);
    if (reply.sent) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'id is required.' } });
    }
    let row = (
      await pool.query<QueryResultRow>(`SELECT * FROM tenant_quotas WHERE tenant_id = $1`, [id])
    ).rows[0];
    if (!row) {
      // Default quota materializes on first read
      row = (
        await pool.query<QueryResultRow>(
          `INSERT INTO tenant_quotas (tenant_id) VALUES ($1)
         ON CONFLICT (tenant_id) DO UPDATE SET updated_at = now()
         RETURNING *`,
          [id]
        )
      ).rows[0]!;
    }
    return reply.send(quotaWire(row));
  });

  app.post('/api/center/v1/tenants/quota/update', async (request, reply) => {
    await requirePermission(request, 'tenant.manage', reply);
    if (reply.sent) return reply;
    const id = String((request.query as { id?: string }).id ?? '').trim();
    if (id === '') {
      return reply
        .code(400)
        .send({ error: { code: 'invalid_request', message: 'id is required.' } });
    }
    const body = (request.body ?? {}) as Record<string, unknown>;
    const num = (key: string): number | null =>
      typeof body[key] === 'number' ? (body[key] as number) : null;
    const updated = (
      await pool.query<QueryResultRow>(
        `INSERT INTO tenant_quotas (tenant_id, max_users, max_instances, max_running_instances,
         billing_cycle_day, monthly_token_limit, monthly_cost_limit_cents,
         member_monthly_token_limit, member_monthly_cost_limit_cents, updated_at)
       VALUES ($1, COALESCE($2, 50), COALESCE($3, 10), COALESCE($4, 5),
         COALESCE($5, 1), COALESCE($6, 100000000), COALESCE($7, 1000000),
         COALESCE($8, 0), COALESCE($9, 0), now())
       ON CONFLICT (tenant_id) DO UPDATE SET
         max_users = COALESCE(EXCLUDED.max_users, tenant_quotas.max_users),
         max_instances = COALESCE(EXCLUDED.max_instances, tenant_quotas.max_instances),
         max_running_instances = COALESCE(EXCLUDED.max_running_instances, tenant_quotas.max_running_instances),
         billing_cycle_day = COALESCE(EXCLUDED.billing_cycle_day, tenant_quotas.billing_cycle_day),
         monthly_token_limit = COALESCE(EXCLUDED.monthly_token_limit, tenant_quotas.monthly_token_limit),
         monthly_cost_limit_cents = COALESCE(EXCLUDED.monthly_cost_limit_cents, tenant_quotas.monthly_cost_limit_cents),
         member_monthly_token_limit = COALESCE(EXCLUDED.member_monthly_token_limit, tenant_quotas.member_monthly_token_limit),
         member_monthly_cost_limit_cents = COALESCE(EXCLUDED.member_monthly_cost_limit_cents, tenant_quotas.member_monthly_cost_limit_cents),
         updated_at = now()
       RETURNING *`,
        [
          id,
          num('maxUsers'),
          num('maxInstances'),
          num('maxRunningInstances'),
          num('billingCycleDay'),
          num('monthlyTokenLimit'),
          num('monthlyCostLimitCents'),
          num('memberMonthlyTokenLimit'),
          num('memberMonthlyCostLimitCents')
        ]
      )
    ).rows[0]!;
    return reply.send(quotaWire(updated));
  });
}
