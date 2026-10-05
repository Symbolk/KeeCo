import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { registerWorkflowRoutes } from '../apps/api/src/workflows.js';
import {
  InMemoryAgentPlatformStore,
  WorkflowAuthoringService,
  WorkflowLifecycleService,
  WorkflowDebugService,
  WorkflowAuthorizationModeController
} from '@keeco/agent-platform';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

(existsSync('.local/test-database.yaml') ? describe : describe.skip)(
  'workflow approver directory',
  () => {
    it('returns only active, linked, permitted members of the actor tenant and rechecks permission', async () => {
      const config = await loadConfig('.local/test-database.yaml');
      if (!config.database) throw new Error('Test database required');
      const schema = `wf_approvers_${randomBytes(8).toString('hex')}`;
      const pool = createPool({ ...config.database, schema }, () => {});
      cleanup.push(async () => {
        await pool.query(`DROP SCHEMA "${schema}" CASCADE`);
        await pool.end();
      });
      await migrate(pool, resolve('migrations'), schema);
      await pool.query(
        "INSERT INTO identity_tenants(id,name,status) VALUES ('own','Own','active'),('foreign','Foreign','active')"
      );
      for (const id of ['allowed', 'denied', 'suspended', 'left', 'disabled', 'foreign']) {
        const tenant = id === 'foreign' ? 'foreign' : 'own';
        await pool.query(
          `INSERT INTO identity_users(id,tenant_id,email,display_name,status,roles,password_hash,created_at,updated_at)
        VALUES ($1,$2,$3,$1,$4,'[]','unused',now(),now())`,
          [id, tenant, `${id}@example.test`, id === 'suspended' ? 'suspended' : 'active']
        );
        await pool.query('INSERT INTO identity_accounts(id,status) VALUES ($1,$2)', [
          id,
          id === 'disabled' ? 'disabled' : 'active'
        ]);
        await pool.query(
          `INSERT INTO identity_account_memberships(user_id,account_id,tenant_id,status,left_at)
        VALUES ($1,$1,$2,$3,$4) ON CONFLICT (user_id) DO UPDATE SET account_id=excluded.account_id,status=excluded.status,left_at=excluded.left_at`,
          [id, tenant, id === 'left' ? 'left' : 'linked', id === 'left' ? new Date() : null]
        );
      }
      let callerAllowed = true;
      const app = Fastify();
      cleanup.push(() => app.close());
      const store = new InMemoryAgentPlatformStore();
      registerWorkflowRoutes(app, {
        pool,
        service: new WorkflowAuthoringService(store),
        lifecycle: new WorkflowLifecycleService(store),
        debug: new WorkflowDebugService(store),
        authorizationMode: new WorkflowAuthorizationModeController(),
        resolveActor: () => ({ tenantId: 'own', userId: 'caller', admin: false }),
        authorize: async (actor, permission) => {
          expect(actor.tenantId).toBe('own');
          expect(permission).toBe(actor.userId === 'caller' ? 'agent.manage' : 'workspace.access');
          return actor.userId === 'caller' ? callerAllowed : actor.userId !== 'denied';
        }
      });
      const response = await app.inject({ url: '/api/v1/workflows/approvers?tenantId=foreign' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        members: [
          { id: 'allowed', email: 'allowed@example.test', displayName: 'allowed', status: 'active' }
        ]
      });
      callerAllowed = false;
      const refused = await app.inject({ url: '/api/v1/workflows/approvers' });
      expect(refused.statusCode).toBe(403);
      expect(refused.json().members).toBeUndefined();
    });
  }
);
