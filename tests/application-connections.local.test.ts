import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { configSchema } from '@keeco/config';
import { SqliteConnectionCoreStore } from '@keeco/connections';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('binds canonical applications through the real local connection owner and management authorization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-app-connections-local-'));
  const key = randomBytes(32);
  const host = await startPersonalLocal(
    configSchema.parse({
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1',
        cookieName: 'isolated_app_connections'
      },
      personal: { dataRoot: join(root, 'data') },
      artifacts: { directory: join(root, 'attachments') },
      logging: { level: 'silent' }
    }),
    {
      admissionRuns: true,
      userTerminalHome: join(root, 'home'),
      hostKey: {
        id: 'isolated',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      }
    }
  );
  try {
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_app_connections=${boot.token}`
    };
    const post = (url: string, payload: Record<string, unknown>) =>
      host.app.inject({ method: 'POST', url, headers, payload });
    const get = (url: string) => host.app.inject({ url, headers });
    const applications = host.runtime.context.appStore.applications;
    const actor = { kind: 'local-owner' as const, id: boot.owner.ownerId };
    const detail = (await applications.browse(actor)).find(
      (row) => row.app.key === 'keeco.http-service'
    )!;
    const requested = await post('/api/v1/applications/installations', {
      requestKey: 'test-http-binding',
      appId: detail.app.id,
      versionId: detail.version.id,
      configuration: {}
    });
    expect(requested.statusCode, requested.body).toBe(202);
    const installation = requested.json();
    const path = `/api/v1/applications/installations/${installation.id}/connections`;
    const core = new SqliteConnectionCoreStore(host.runtime.context.sqliteDatabase);
    // Real persistent connection index and real authorization; this test performs no HTTP call.
    const connection = await core.insertConnection({
      connectionId: newEntityId(),
      tenantId: boot.owner.tenantId,
      userId: boot.owner.userId,
      providerId: 'http-request',
      providerAppId: null,
      externalAccountId: null,
      authMethod: 'secret-input',
      grantedScopes: ['get'],
      enabledOperations: ['get'],
      status: 'active',
      credentialRevision: 1,
      expiresAt: null
    });
    const foreign = await core.insertConnection({
      ...connection,
      connectionId: newEntityId(),
      userId: newEntityId()
    });
    const command = {
      key: 'service',
      expectedRevision: installation.controlRevision,
      authority: { service: 'keeco.connections', reference: connection.connectionId },
      configuration: {}
    };
    const denied = await post(path, {
      ...command,
      authority: { ...command.authority, reference: foreign.connectionId }
    });
    expect(denied.statusCode, denied.body).toBe(403);
    expect((await get(path)).json()).toEqual([]);
    const bound = await post(path, command);
    expect(bound.statusCode, bound.body).toBe(200);
    const [binding] = (await get(path)).json();
    expect(binding).toMatchObject({
      adapter: 'http-request',
      key: 'service',
      authority: { reference: connection.connectionId },
      state: 'connected'
    });
    expect(binding.authority.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(binding).not.toHaveProperty('credential');
    expect(binding).not.toHaveProperty('headers');
    // The HTTP component driver has not been mounted; a connection cannot invent readiness.
    expect(bound.json().observedState).toBe('failed');
    await core.updateConnection(connection.connectionId, { credentialRevision: 2 });
    expect((await get(path)).json()[0].state).toBe('expired');
    const rebound = await post(path, {
      ...command,
      expectedRevision: bound.json().controlRevision
    });
    expect(rebound.statusCode, rebound.body).toBe(200);
    expect((await get(path)).json()[0].state).toBe('connected');
    await core.updateConnection(connection.connectionId, { status: 'revoked' });
    expect((await get(path)).json()[0].state).toBe('revoked');
    const removed = await post(path + '/remove', {
      key: 'service',
      expectedRevision: rebound.json().controlRevision
    });
    expect(removed.statusCode, removed.body).toBe(200);
    expect((await get(path)).json()).toEqual([]);
    expect((await core.connectionOf(connection.connectionId))?.status).toBe('revoked');
  } finally {
    await host.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
