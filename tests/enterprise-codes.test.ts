import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { EnterpriseCodeService, PgIdentityStore } from '@keeco/identity';
import { registerEnterpriseCodeRoutes } from '../apps/api/src/enterprise-codes.js';

/**
 * Enterprise codes (target design D8, migration 0074) against real
 * PostgreSQL: issue/list/resolve/redeem/revoke round-trips, the atomic
 * invited-member landing (member binding + projection + audit), the
 * personal-space guard on issuance, and code normalization.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

async function makeWorld(): Promise<{ pool: Pool; codes: EnterpriseCodeService }> {
  const fileConfig = await loadConfig(databaseConfig);
  if (!fileConfig.database) throw new Error('Integration database is not configured');
  const pool = createPool(fileConfig.database, () => {});
  cleanup.push(() => pool.end());
  await migrate(pool, resolve('migrations'), fileConfig.database.schema);
  return { pool, codes: new EnterpriseCodeService({ pool }) };
}

async function makeApp(
  codes: EnterpriseCodeService,
  actor: { tenantId: string; userId: string } | null
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  registerEnterpriseCodeRoutes(app, {
    codes,
    authorize: async () => true,
    resolveActor: () => actor
  });
  cleanup.push(() => app.close());
  await app.ready();
  return app;
}

describePg('enterprise codes (PostgreSQL)', () => {
  it('issues, lists masked, resolves publicly and revokes with audit', async () => {
    const { pool, codes } = await makeWorld();
    const runId = randomBytes(4).toString('hex');
    const org = `tnt_it_d_org_${runId}`;
    await pool.query(`INSERT INTO identity_tenants (id, name) VALUES ($1, $2)`, [
      org,
      `Acme ${runId}`
    ]);
    const app = await makeApp(codes, { tenantId: org, userId: 'usr-org-admin' });

    const issued = await app.inject({
      method: 'POST',
      url: '/api/v1/enterprise-codes',
      payload: { label: 'sales-channel' }
    });
    expect(issued.statusCode).toBe(201);
    const record = issued.json();
    expect(record.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(record.status).toBe('active');

    // List masks the code; the full value is shown once at issuance only.
    const listed = await app.inject({ url: '/api/v1/enterprise-codes' });
    expect(listed.statusCode).toBe(200);
    const row = listed.json().data.find((entry: { id: string }) => entry.id === record.id);
    expect(row.code).toBeUndefined();
    expect(row.codeMask).toBe(`…${record.code.slice(-4)}`);

    // Public resolve — including case/dash-insensitive forms.
    const resolved = await app.inject({
      url: `/api/public/v1/enterprise-codes/resolve?code=${record.code.toLowerCase().replaceAll('-', '')}`
    });
    expect(resolved.statusCode).toBe(200);
    expect(resolved.json()).toMatchObject({ tenantId: org, organizationName: `Acme ${runId}` });

    // Issuance audit exists.
    const audit = await pool.query(
      `SELECT action FROM identity_audit_log WHERE resource_id = $1 AND action = 'enterprise_code.issue'`,
      [record.id]
    );
    expect(audit.rowCount).toBe(1);

    const revoked = await app.inject({
      method: 'POST',
      url: `/api/v1/enterprise-codes/revoke?id=${record.id}`
    });
    expect(revoked.statusCode).toBe(200);
    const afterRevoke = await app.inject({
      url: `/api/public/v1/enterprise-codes/resolve?code=${record.code}`
    });
    expect(afterRevoke.statusCode).toBe(404);
  });

  it('redeems atomically: invited member row + binding + audit; personal space kept', async () => {
    const { pool, codes } = await makeWorld();
    const runId = randomBytes(4).toString('hex');
    const org = `tnt_it_d_org2_${runId}`;
    await pool.query(`INSERT INTO identity_tenants (id, name) VALUES ($1, $2)`, [
      org,
      `Org ${runId}`
    ]);
    const adminApp = await makeApp(codes, { tenantId: org, userId: 'usr-org-admin' });
    const issued = await adminApp.inject({ method: 'POST', url: '/api/v1/enterprise-codes' });
    const code = issued.json().code as string;

    // The joining user starts as a personal-space account (D8 journey two).
    const store = new PgIdentityStore(pool);
    const personal = await store.createPersonalAccount({
      tenantId: `tnt_it_d_p_${runId}`,
      tenantName: 'Personal',
      userId: `usr_it_d_${runId}`,
      email: `join-${runId}@d8.example`,
      displayName: 'Joiner',
      passwordHash: 'test-hash'
    });
    const userApp = await makeApp(codes, { tenantId: personal.tenantId, userId: personal.id });

    const redeemed = await userApp.inject({
      method: 'POST',
      url: '/api/v1/enterprise-codes/redeem',
      payload: { code }
    });
    expect(redeemed.statusCode).toBe(201);
    expect(redeemed.json()).toMatchObject({ tenantId: org, status: 'invited' });

    const member = await pool.query<{
      id: string;
      status: string;
      roles: string[];
    }>(`SELECT id, status, roles FROM identity_users WHERE tenant_id = $1 AND email = $2`, [
      org,
      `join-${runId}@d8.example`
    ]);
    expect(member.rows).toHaveLength(1);
    expect(member.rows[0]!.status).toBe('invited');
    expect(member.rows[0]!.roles).toEqual(['member']);

    const bindings = await pool.query(
      `SELECT r.code FROM identity_user_roles ur JOIN identity_roles r ON r.id = ur.role_id
       WHERE ur.user_id = $1`,
      [member.rows[0]!.id]
    );
    expect(bindings.rows.map((row) => row.code)).toEqual(['member']);

    const audit = await pool.query(
      `SELECT action FROM identity_audit_log WHERE tenant_id = $1 AND action = 'enterprise_code.redeem'`,
      [org]
    );
    expect(audit.rowCount).toBe(1);

    // The personal space is untouched (D10: separate identity rows).
    const personalRow = await pool.query(
      `SELECT status FROM identity_users WHERE id = $1 AND tenant_id = $2`,
      [personal.id, personal.tenantId]
    );
    expect(personalRow.rows[0]?.status).toBe('active');

    // Duplicate redemption is a conflict.
    const again = await userApp.inject({
      method: 'POST',
      url: '/api/v1/enterprise-codes/redeem',
      payload: { code }
    });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('already_member');
  });

  it('refuses issuance from a personal space and anonymous redemption', async () => {
    const { pool, codes } = await makeWorld();
    const runId = randomBytes(4).toString('hex');
    const personalTenant = `tnt_it_d_p2_${runId}`;
    await pool.query(`INSERT INTO identity_tenants (id, name, kind) VALUES ($1, $1, 'personal')`, [
      personalTenant
    ]);
    const app = await makeApp(codes, { tenantId: personalTenant, userId: 'usr-owner' });
    const issued = await app.inject({ method: 'POST', url: '/api/v1/enterprise-codes' });
    expect(issued.statusCode).toBe(404);
    expect(issued.json().error.code).toBe('not_organization');

    const anonymous = await makeApp(codes, null);
    const redeem = await anonymous.inject({
      method: 'POST',
      url: '/api/v1/enterprise-codes/redeem',
      payload: { code: 'AAAA-BBBB-CCCC' }
    });
    expect(redeem.statusCode).toBe(401);
  });

  it('rejects expired codes at resolve and redeem', async () => {
    const { pool, codes } = await makeWorld();
    const runId = randomBytes(4).toString('hex');
    const org = `tnt_it_d_org3_${runId}`;
    await pool.query(`INSERT INTO identity_tenants (id, name) VALUES ($1, $1)`, [org]);
    const record = await codes.issue({
      tenantId: org,
      actorUserId: 'usr-org-admin',
      expiresAt: new Date(Date.now() - 1000).toISOString()
    });
    expect(await codes.resolve(record.code)).toBeNull();
    await expect(codes.redeem({ code: record.code, actorUserId: 'usr-x' })).rejects.toMatchObject({
      code: 'code_expired'
    });
  });
});
