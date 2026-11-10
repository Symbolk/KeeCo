import { existsSync } from 'node:fs';
import { newEntityId } from '@keeco/ids';
import { expect, it } from 'vitest';
import { cloudCredentialWorld } from './helpers/cloud-credentials.js';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'binds enterprise workflows to the managing member and refuses use-only access to another member’s draft',
  async () => {
    const world = await cloudCredentialWorld();
    try {
      const tenantId = newEntityId();
      await world.pool.query(
        "INSERT INTO identity_tenants(id,name,kind,status) VALUES($1,'Enterprise','organization','active')",
        [tenantId]
      );
      const memberLogin = async (role: 'tenant_admin' | 'member') => {
        const id = newEntityId();
        const payload = { email: role + '@example.test', password: 'workflow-test-password' };
        const registered = await world.app.inject({
          method: 'POST',
          url: '/api/v1/auth/register',
          payload
        });
        expect(registered.statusCode, registered.body).toBe(201);
        await world.pool.query(
          "INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at) VALUES($1,$2,$3,$4,'active',$5,'!',now(),now())",
          [id, tenantId, payload.email, role, JSON.stringify([role])]
        );
        await world.pool.query(
          'INSERT INTO identity_user_roles(user_id,role_id) SELECT $1,id FROM identity_roles WHERE code=$2 AND NOT deleted',
          [id, role]
        );
        await world.pool.query(
          'INSERT INTO identity_account_memberships(user_id,account_id,tenant_id) VALUES($1,$2,$3)',
          [id, registered.json().accountId, tenantId]
        );
        const login = await world.app.inject({
          method: 'POST',
          url: '/api/v1/auth/login',
          payload
        });
        expect(login.statusCode).toBe(200);
        return { id, cookie: world.cookieOf(login) };
      };
      const admin = await memberLogin('tenant_admin');
      const member = await memberLogin('member');
      const origin = 'http://localhost';
      const activation = await world.app.inject({
        method: 'POST',
        url: '/api/v1/auth/management-session',
        headers: { cookie: admin.cookie, origin },
        payload: { tenantId }
      });
      expect(activation.statusCode, activation.body).toBe(200);
      const headers = {
        cookie: [admin.cookie, world.cookieOf(activation, true)].join('; '),
        origin,
        'x-keeco-credential-audience': 'management'
      };
      const base = '/api/v1/workflows';
      const target = 'enterpriseId=' + tenantId;
      const created = await world.app.inject({
        method: 'POST',
        url: base + '?' + target,
        headers,
        payload: { name: 'Enterprise draft' }
      });
      expect(created.statusCode, created.body).toBe(201);
      const workflowId = created.json().id;
      const query = '?workflowId=' + workflowId;
      const readDraft = () =>
        world.app.inject({ url: base + '/draft' + query + '&' + target, headers });
      expect(
        (
          await world.pool.query('SELECT tenant_id,created_by FROM workflows WHERE id=$1', [
            workflowId
          ])
        ).rows
      ).toEqual([{ tenant_id: tenantId, created_by: admin.id }]);
      const draft = await readDraft();
      expect(draft.statusCode).toBe(200);
      const { spec, version } = draft.json();
      const use = { cookie: member.cookie, origin };
      for (const request of [
        { method: 'GET', url: base + '/draft' + query },
        {
          method: 'POST',
          url: base + '/draft/save' + query,
          payload: { spec, expectedVersion: version }
        },
        { method: 'POST', url: base + '/debug-snapshots' + query },
        { method: 'GET', url: base + '/approvers?' + target }
      ] as const) {
        const response = await world.app.inject({ ...request, headers: use });
        expect(response.statusCode, request.url).toBe(403);
      }
      expect((await readDraft()).json().version).toBe(version);
      const list = await world.app.inject({ url: base + query, headers: use });
      expect(list.statusCode).toBe(200);
      expect(list.json().some((workflow: { id: string }) => workflow.id === workflowId)).toBe(
        false
      );
      const approvers = await world.app.inject({ url: base + '/approvers?' + target, headers });
      expect(approvers.statusCode, approvers.body).toBe(200);
    } finally {
      await world.close();
    }
  },
  60_000
);
