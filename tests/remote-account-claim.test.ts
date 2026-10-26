import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { configSchema } from '@keeco/config';
import { defaultCompanionSettings } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import { SqliteAccountClaimWrites } from '@keeco/identity';
import { startPersonalLocal, type PersonalLocalRuntime } from '../apps/api/src/local-entry.js';

it.each([false, true])(
  'claims through registered HTTP material and recovers after restart (interrupted=%s)',
  async (interrupted) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-remote-claim-'));
    const cloud = Fastify();
    const accountId = newEntityId();
    const tenantId = newEntityId();
    const materialId = newEntityId();
    const token = randomBytes(32).toString('base64url');
    const key = randomBytes(32);
    let pairedKey = '';
    let refuse = false;
    cloud.post('/api/v1/connectors/devices/pairing/consume', async (request) => {
      pairedKey = (request.body as { deviceKey: string }).deviceKey;
      return { deviceId: newEntityId(), accountId, tenantId, generation: 1, expiresAt: null };
    });
    cloud.post('/api/v1/account-claims/materials/:materialId/consume', async (request, reply) => {
      expect(request.headers.cookie).toBeUndefined();
      expect(request.headers.authorization).toBe(`Bearer ${pairedKey}`);
      if (refuse || (request.body as { token: string }).token !== token)
        return reply.code(403).send({});
      return {
        kind: 'replayed',
        material: {
          materialId,
          accountId,
          tenantId,
          attestation: 'verified-owner',
          issuedAt: new Date(Date.now() - 1000).toISOString(),
          expiresAt: new Date(Date.now() + 600000).toISOString()
        }
      };
    });
    const origin = await cloud.listen({ host: '127.0.0.1', port: 0 });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_claim'
      }
    });
    let host: PersonalLocalRuntime | undefined;
    const boot = async () =>
      startPersonalLocal(config, {
        admissionRuns: true,
        hostKey: {
          id: 'isolated-claim',
          state: async () => 'available',
          current: async () => ({ keyId: 'isolated', key }),
          historical: async () => null,
          close: async () => {}
        }
      });
    try {
      host = await boot();
      let login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-claim' });
      const originalAccount = login.login.principal.authentication.accountId;
      const originalTenant = login.tenantId;
      const preferredModel = newEntityId();
      await host.runtime.context.sqliteDatabase.query(
        'INSERT INTO model_catalog_account_preferences(account_id,default_model_id,default_model_name,updated_at) VALUES (?,?,?,?)',
        [originalAccount, preferredModel, 'isolated preference', Date.now()]
      );
      const send = (url: string, payload: object) =>
        host!.app.inject({
          method: 'POST',
          url,
          payload,
          headers: {
            host: '127.0.0.1',
            origin: 'http://127.0.0.1',
            cookie: `isolated_claim=${login.login.token}`
          }
        });
      const enrolled = await send('/api/v1/connectors/devices/enrollments', {
        targetScope: `cloud:${tenantId}`,
        targetBaseUrl: origin,
        code: 'isolated-invitation'
      });
      expect(enrolled.statusCode, enrolled.body).toBe(200);
      const created = await send('/api/v1/projects', {
        name: 'Preserved local project',
        commandKey: 'claim-project'
      });
      expect(created.statusCode, created.body).toBe(200);
      const projectId = created.json().project.id;
      const beforeFile = await send(`/api/v1/projects/${projectId}/files/write`, {
        path: 'preserved.txt',
        content: 'before claim',
        expectedVersion: 0
      });
      expect(beforeFile.statusCode, beforeFile.body).toBe(200);
      const todo = await send('/api/v1/personal-todos', {
        title: 'Preserved personal todo',
        commandKey: 'claim-todo'
      });
      expect(todo.statusCode, todo.body).toBeLessThan(300);
      const companion = await send('/api/v1/personal-companion', {});
      expect(companion.statusCode, companion.body).toBe(200);
      const companionId = companion.json().companion.sessionId;
      const draftSettings = defaultCompanionSettings();
      draftSettings.model = { mode: 'fixed', modelId: preferredModel };
      const configured = await send('/api/v1/personal-companion/settings', {
        expectedRevision: 0,
        settings: draftSettings
      });
      expect(configured.statusCode, configured.body).toBe(200);
      const material = { targetScope: `cloud:${tenantId}`, materialId, token };
      const bad = await send('/api/v1/account-claims/remote', { ...material, token: 'wrong' });
      expect(bad.statusCode).toBe(403);
      const legacy = await send('/api/v1/account-claims/execute', {});
      expect(legacy.statusCode).toBe(403);
      const preview = await send('/api/v1/account-claims/remote', material);
      expect(preview.statusCode, preview.body).toBe(200);
      const plan = preview.json().plan;
      expect(plan.from.accountId).toBe(originalAccount);
      expect(plan.to.accountId).toBe(accountId);
      expect(plan.to.principal).toEqual(plan.from.principal);
      const wrongConfirmation = await send('/api/v1/account-claims/remote', {
        ...material,
        planId: plan.planId,
        confirmAccountId: newEntityId()
      });
      expect(wrongConfirmation.statusCode).toBe(403);
      refuse = true;
      const revoked = await send('/api/v1/account-claims/remote', {
        ...material,
        planId: plan.planId,
        confirmAccountId: accountId
      });
      expect(revoked.statusCode).toBe(403);
      refuse = false;
      const failure = interrupted
        ? vi
            .spyOn(SqliteAccountClaimWrites.prototype, 'repairDefault')
            .mockRejectedValueOnce(new Error('isolated interruption after merge'))
        : undefined;
      const result = await send('/api/v1/account-claims/remote', {
        ...material,
        planId: plan.planId,
        confirmAccountId: accountId
      });
      failure?.mockRestore();
      expect(result.statusCode, result.body).toBe(interrupted ? 500 : 200);
      if (!interrupted) expect(result.json().status).toBe('completed');
      expect(await host.accounts.resolve(login.login.token)).toBeNull();
      await host.close();
      host = await boot();
      const resumedLogin = await host.app.inject({
        method: 'POST',
        url: '/api/v1/auth/local-default',
        payload: {},
        headers: {
          host: '127.0.0.1',
          origin: 'http://127.0.0.1',
          'x-keeco-local-bootstrap': '1',
          cookie: `isolated_claim=${login.login.token}`
        }
      });
      expect(resumedLogin.statusCode, resumedLogin.body).toBe(200);
      expect(resumedLogin.json().accountId).toBe(accountId);
      const unknownLogin = await host.app.inject({
        method: 'POST',
        url: '/api/v1/auth/local-default',
        payload: {},
        headers: {
          host: '127.0.0.1',
          origin: 'http://127.0.0.1',
          'x-keeco-local-bootstrap': '1',
          cookie: 'isolated_claim=acs_unknown'
        }
      });
      expect(unknownLogin.statusCode).toBe(401);
      login = await host.accounts.localDefault({ ip: null, userAgent: 'isolated-restart' });
      expect(login.login.principal.authentication.accountId).toBe(accountId);
      expect(login.tenantId).toBe(originalTenant);
      expect(
        (
          await host.runtime.context.sqliteDatabase.query(
            'SELECT default_model_id FROM model_catalog_account_preferences WHERE account_id=?',
            [accountId]
          )
        ).rows[0]?.default_model_id
      ).toBe(preferredModel);
      const projects = await host.app.inject({
        url: '/api/v1/projects',
        headers: { host: '127.0.0.1', cookie: `isolated_claim=${login.login.token}` }
      });
      expect(projects.statusCode, projects.body).toBe(200);
      expect(
        projects.json().projects.some((project: { id: string }) => project.id === projectId)
      ).toBe(true);
      const kept = await host.app.inject({
        url: '/api/v1/personal-companion',
        headers: { host: '127.0.0.1', cookie: `isolated_claim=${login.login.token}` }
      });
      expect(kept.json().companion.sessionId).toBe(companionId);
      const keptSettings = await host.app.inject({
        url: '/api/v1/personal-companion/settings',
        headers: { host: '127.0.0.1', cookie: `isolated_claim=${login.login.token}` }
      });
      expect(keptSettings.json().record).toMatchObject({
        accountId,
        revision: 2,
        settings: { enabled: false, model: draftSettings.model }
      });
      const keptTodos = await host.app.inject({
        url: '/api/v1/personal-todos',
        headers: { host: '127.0.0.1', cookie: `isolated_claim=${login.login.token}` }
      });
      expect(
        keptTodos
          .json()
          .todos.some((item: { title: string }) => item.title === 'Preserved personal todo')
      ).toBe(true);
      const afterFile = await send(`/api/v1/projects/${projectId}/files/write`, {
        path: 'preserved.txt',
        content: 'after claim',
        expectedVersion: 1
      });
      expect(afterFile.statusCode, afterFile.body).toBe(200);
      expect(afterFile.json().file.version).toBe(2);
      const resumed = await send('/api/v1/account-claims/remote', {
        ...material,
        planId: plan.planId,
        confirmAccountId: accountId
      });
      expect(resumed.statusCode, resumed.body).toBe(200);
      expect(resumed.json().status).toBe('completed');
    } finally {
      vi.restoreAllMocks();
      await host?.close();
      await cloud.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  30000
);
