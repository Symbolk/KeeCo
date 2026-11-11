import { PgAdminAuditStore } from '../apps/api/src/storage/admin-audit-store-pg.js';
import Fastify from 'fastify';
import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { registerAdminAuditRoutes } from '../apps/api/src/admin-audit.js';

function fixture({ actor = true, tenant = false, platform = false } = {}) {
  const app = Fastify();
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const authorize = vi.fn().mockResolvedValue(tenant);
  const authorizePlatform = vi.fn().mockResolvedValue(platform);
  registerAdminAuditRoutes(app, {
    store: new PgAdminAuditStore({ query } as unknown as Pool),
    resolveActor: () => (actor ? { tenantId: 'tenant-a', userId: 'user-a' } : null),
    authorize,
    authorizePlatform
  });
  return { app, query, authorize, authorizePlatform };
}

describe('identity audit authorization and failure contract', () => {
  it.each(['/api/v1/audit', '/api/center/v1/audit'])(
    'rejects anonymous %s before database access',
    async (url) => {
      const f = fixture({ actor: false });
      try {
        expect((await f.app.inject(url)).statusCode).toBe(401);
        expect(f.query).not.toHaveBeenCalled();
      } finally {
        await f.app.close();
      }
    }
  );
  it('does not substitute tenant audit permission for platform authorization', async () => {
    const f = fixture({ tenant: true });
    try {
      expect((await f.app.inject('/api/center/v1/audit')).statusCode).toBe(403);
      expect(f.authorize).not.toHaveBeenCalled();
      expect(f.query).not.toHaveBeenCalled();
      expect(f.authorizePlatform).toHaveBeenCalledWith(expect.anything(), 'platform.audit.view');
    } finally {
      await f.app.close();
    }
  });
  it('binds tenant scope, validates pagination, and reports failed queries as unavailable', async () => {
    const f = fixture({ tenant: true });
    try {
      expect(
        (await f.app.inject('/api/v1/audit?limit=2&offset=3&action=user.create')).json()
      ).toMatchObject({ data: [], hasMore: false });
      expect(f.query.mock.calls[0]?.[1]).toEqual([
        'tenant-a',
        null,
        'user.create',
        null,
        null,
        3,
        3
      ]);
      const sql = String(f.query.mock.calls[0]?.[0]);
      expect(sql).toMatch(/a\.action = \$3/);
      expect(sql).not.toMatch(/\b(ip_address|user_agent)\b/);
      expect(sql).not.toMatch(/\bpayload\b(?!\s*->>)/);
      expect(sql).toContain("a.payload->>'expiresAt'");
      expect(sql).toContain('u.tenant_id = a.tenant_id');
      expect((await f.app.inject({ method: 'POST', url: '/api/v1/audit' })).statusCode).toBe(404);
      const calls = f.query.mock.calls.length;
      expect((await f.app.inject('/api/v1/audit?offset=-1')).statusCode).toBe(400);
      expect(f.query).toHaveBeenCalledTimes(calls);
      f.query.mockRejectedValue(new Error('private database diagnostic'));
      const response = await f.app.inject('/api/v1/audit');
      expect(response.statusCode).toBe(503);
      expect(response.body).not.toContain('private database diagnostic');
      f.query.mockResolvedValue({
        rows: [
          {
            id: 'record-1',
            tenant_id: 'tenant-a',
            tenant_name: '星河科技',
            actor_id: 'user-a',
            actor_email: 'linxiao@example.com',
            action: 'enterprise_code.issue',
            resource_type: 'enterprise_code',
            resource_id: 'code-1',
            created_at: new Date('2026-11-06T03:30:00.000Z'),
            invite_expires_at: 'SECRET-CODE',
            payload: { code: 'SECRET-CODE' }
          }
        ]
      });
      const projected = await f.app.inject('/api/v1/audit?action=enterprise_code.issue');
      expect(projected.statusCode).toBe(200);
      expect(projected.json().data[0]).toMatchObject({
        tenantId: 'tenant-a',
        tenantName: '星河科技',
        actorEmail: 'linxiao@example.com',
        action: 'enterprise_code.issue',
        resourceType: 'enterprise_code',
        resourceId: 'code-1'
      });
      expect(projected.json().data[0].expiresAt).toBeUndefined();
      expect(projected.body).not.toContain('SECRET-CODE');
      expect(projected.body).not.toContain('payload');
    } finally {
      await f.app.close();
    }
  });
});

// Explicit opt-in only: this suite never falls back to the everyday database.
const databaseConfig = process.env.KEECO_TEST_DATABASE_CONFIG;
it.skipIf(!databaseConfig)(
  'reads persisted audit events with tenant isolation and stable pagination',
  async () => {
    const { loadConfig } = await import('@keeco/config');
    const { openMigratedTestPool } = await import('./helpers/bounded-test-database.js');
    const cleanup: (() => Promise<unknown>)[] = [];
    const app = Fastify();
    try {
      const config = await loadConfig(databaseConfig!);
      if (!config.database) throw Error('Isolated database required');
      const pool = await openMigratedTestPool(config.database, cleanup);
      for (const tenant of ['tenant-a', 'tenant-b']) {
        for (let i = 0; i < 3; i++)
          await pool.query(
            `INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at)
         VALUES($1,'actor','user.change','user',$2,'{"secret":"do-not-project"}',now())`,
            [tenant, `resource-${i}`]
          );
      }
      registerAdminAuditRoutes(app, {
        store: new PgAdminAuditStore(pool),
        resolveActor: () => ({ tenantId: 'tenant-a', userId: 'actor' }),
        authorize: async () => true,
        authorizePlatform: async () => true
      });
      const first = (await app.inject('/api/v1/audit?limit=2')).json();
      const second = (await app.inject('/api/v1/audit?limit=2&offset=2')).json();
      expect(first.hasMore).toBe(true);
      expect(second.hasMore).toBe(false);
      const rows = [...first.data, ...second.data];
      expect(rows).toHaveLength(3);
      expect(new Set(rows.map((row) => row.id)).size).toBe(3);
      expect(rows.every((row) => row.tenantId === 'tenant-a')).toBe(true);
      expect(JSON.stringify(rows)).not.toContain('do-not-project');
      expect((await app.inject('/api/center/v1/audit')).json().data).toHaveLength(6);
      expect((await app.inject('/api/v1/audit?action=absent')).json().data).toEqual([]);
      await pool.query(
        `INSERT INTO identity_tenants(id,name,kind,status)
         VALUES('tenant-a','星河科技','organization','active'),('tenant-b','其他企业','organization','active')
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name`
      );
      await pool.query(
        `INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
         VALUES('user-a','tenant-a','linxiao@example.com','林晓','active','[]','!',now(),now()),
               ('user-b','tenant-b','other@example.com','其他','active','[]','!',now(),now())`
      );
      const accountId = '019a1234-5678-7000-8000-0000000000aa';
      await pool.query(`INSERT INTO identity_accounts(id) VALUES ($1)`, [accountId]);
      await pool.query(
        `INSERT INTO identity_account_memberships(user_id, account_id, tenant_id)
         VALUES ('user-a', $1, 'tenant-a')`,
        [accountId]
      );
      await pool.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,action,resource_type,resource_id,payload,created_at)
         VALUES('tenant-a','user-a','enterprise_code.issue','enterprise_code','019a1234-5678-7000-8000-000000000003',$1::jsonb,now()),
               ('tenant-a','user-b','enterprise_code.issue','enterprise_code','foreign-resource','{"code":"OTHER-SECRET"}',now())`,
        [
          JSON.stringify({
            code: 'SECRET-CODE',
            expiresAt: '2026-11-07T03:30:00.000Z',
            label: '成员邀请'
          })
        ]
      );
      await pool.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
         VALUES('tenant-a',NULL,'account',$1,'enterprise_code.revoke','enterprise_code','code-revoke','{}',now())`,
        [accountId]
      );
      const issued = (await app.inject('/api/v1/audit?action=enterprise_code.issue')).json();
      const owned = issued.data.find(
        (row: { resourceId: string }) => row.resourceId === '019a1234-5678-7000-8000-000000000003'
      );
      const foreign = issued.data.find(
        (row: { resourceId: string }) => row.resourceId === 'foreign-resource'
      );
      expect(owned).toMatchObject({
        tenantId: 'tenant-a',
        tenantName: '星河科技',
        actorId: 'user-a',
        actorEmail: 'linxiao@example.com',
        action: 'enterprise_code.issue',
        resourceType: 'enterprise_code',
        resourceId: '019a1234-5678-7000-8000-000000000003',
        expiresAt: '2026-11-07T03:30:00.000Z'
      });
      expect(foreign).toMatchObject({ tenantId: 'tenant-a', actorId: 'user-b' });
      expect(foreign.actorEmail).toBeUndefined();
      expect(JSON.stringify(issued)).not.toContain('SECRET-CODE');
      expect(JSON.stringify(issued)).not.toContain('OTHER-SECRET');
      expect(JSON.stringify(issued)).not.toContain('成员邀请');
      const revoked = (await app.inject('/api/v1/audit?action=enterprise_code.revoke')).json();
      expect(revoked.data).toMatchObject([
        {
          tenantName: '星河科技',
          actorId: accountId,
          actorEmail: 'linxiao@example.com',
          action: 'enterprise_code.revoke',
          resourceType: 'enterprise_code',
          resourceId: 'code-revoke'
        }
      ]);
      expect(
        (await app.inject('/api/v1/audit?action=enterprise_code.issue.extra')).json().data
      ).toEqual([]);
      expect((await app.inject('/api/center/v1/audit?tenantId=tenant-b')).json().data).toHaveLength(
        3
      );
      expect(
        (await app.inject('/api/v1/audit?tenantId=tenant-b'))
          .json()
          .data.every((row: { tenantId: string }) => row.tenantId === 'tenant-a')
      ).toBe(true);
    } finally {
      await app.close();
      for (const close of cleanup.reverse()) await close();
    }
  }
);
