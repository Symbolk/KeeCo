import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { it, expect } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { accountWorld, accountCookie, managementCookie } from './helpers/account-world.js';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'reads ordered WebSearch evidence only for the managed enterprise, with no raw payload or personal access',
  async () => {
    const cleanup: (() => Promise<unknown>)[] = [];
    try {
      const { app, pool } = await accountWorld(cleanup, 'websearch_admin_audit', {
        secrets: { masterKey: randomBytes(32).toString('base64') }
      });
      const password = 'Audit-evidence-test-123';
      const registration = await app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'audit@example.test', password }
      });
      expect(registration.statusCode).toBe(201);
      const cookie = accountCookie(registration);
      const team = await app.inject({
        method: 'POST',
        url: '/api/v1/team-spaces',
        headers: { cookie },
        payload: { name: '审计验收' }
      });
      const tenantId = team.json().id;
      expect(tenantId).toBeTruthy();
      const foreign = newEntityId();
      await pool.query(
        "insert into identity_tenants(id,name,kind,status) values($1,'另一企业','organization','active')",
        [foreign]
      );
      const ids = [newEntityId(), newEntityId(), newEntityId()];
      for (const [i, id] of ids.entries())
        await pool.query(
          "insert into websearch_audit(id,tenant_id,subject_kind,subject_id,action,resource_id,payload,created_at) values($1,$2,'user',$3,'websearch.policy.update',$3,$4::jsonb,'2026-11-01')",
          [
            id,
            i === 2 ? foreign : tenantId,
            team.json().contextId,
            JSON.stringify({ revision: i + 1, unexpected: 'private-value' })
          ]
        );
      const url = '/api/v1/websearch/audit?limit=1';
      expect((await app.inject({ url })).statusCode).toBe(401);
      expect((await app.inject({ url, headers: { cookie } })).statusCode).toBe(403);
      const headers = {
        cookie: await managementCookie(app, cookie, password, tenantId),
        'x-keeco-credential-audience': 'management'
      };
      const first = await app.inject({ url, headers });
      expect(first.statusCode, first.body).toBe(200);
      expect(first.json().hasMore).toBe(true);
      const next = await app.inject({ url: url + '&offset=1', headers });
      expect(next.json().hasMore).toBe(false);
      expect([first.json().data[0].id, next.json().data[0].id]).toEqual(
        ids.slice(0, 2).sort().reverse()
      );
      expect(first.body + next.body).not.toMatch(/private-value|unexpected/);
      expect((await app.inject({ url: url + '&tenantId=' + foreign, headers })).statusCode).toBe(
        403
      );
    } finally {
      for (const close of cleanup.reverse()) await close();
    }
  },
  120_000
);
