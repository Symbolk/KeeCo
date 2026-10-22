import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { SqliteAccountConnections, SqliteDeviceTrustStore } from '@keeco/identity';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';
import { SecretsAccessOutboundSealer } from '../apps/api/src/outbound-enrollment.js';

it('routes meeting analysis through the selected enterprise connection and recovers without losing transcript', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-meeting-connected-'));
  const key = randomBytes(32);
  const accountId = newEntityId(),
    tenantId = newEntityId(),
    modelId = newEntityId();
  let fail = true;
  const conversations: Record<string, unknown>[] = [];
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_meeting'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  let host: Awaited<ReturnType<typeof startPersonalLocal>> | undefined;
  try {
    host = await startPersonalLocal(config, {
      admissionRuns: true,
      hostKey: {
        id: 'isolated',
        state: async () => 'available',
        current: async () => ({ keyId: 'isolated', key }),
        historical: async () => null,
        close: async () => {}
      },
      outboundEnrollment: {
        fetchImpl: async (url, init) => {
          expect(new URL(String(url)).origin).toBe('https://meeting.example');
          if (String(url).endsWith('/catalog'))
            return Response.json({
              accountId,
              models: [
                {
                  id: modelId,
                  modelId: 'deepseek-flash',
                  name: 'DeepSeek-Flash',
                  providerName: 'isolated',
                  source: { id: tenantId, name: '隔离企业', kind: 'organization' }
                }
              ]
            });
          expect(String(url)).toMatch(/\/conversation$/);
          conversations.push(JSON.parse(String(init?.body)));
          return fail
            ? Response.json({ error: { code: 'provider_authentication_failed' } }, { status: 502 })
            : Response.json({
                response: {
                  content: JSON.stringify({
                    notes: [{ text: '下午三点开会', sources: [1] }],
                    overview: [],
                    decisions: [],
                    actions: [],
                    questions: []
                  })
                }
              });
        }
      }
    });
    const login = await host.accounts.localDefault({
      ip: '127.0.0.1',
      userAgent: 'isolated-meeting'
    });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_meeting=${login.login.token}`
    };
    const me = (await host.app.inject({ url: '/api/v1/me', headers })).json();
    const db = host.runtime.context.sqliteDatabase;
    const sealer = new SecretsAccessOutboundSealer(host.secrets!);
    const links = new SqliteAccountConnections(db, sealer);
    const connection = await links.begin({
      localAccountId: me.accountId,
      accountId,
      deviceId: newEntityId(),
      baseUrl: 'https://meeting.example',
      targetScope: `cloud:${tenantId}`
    });
    await links.suspend(connection, 'isolated-device-key');
    await links.activate(connection);
    const trust = await SqliteDeviceTrustStore.open(db, { outboundSealer: sealer });
    await trust.recordOutboundCredential({
      targetScope: connection.targetScope,
      deviceKey: 'isolated-device-key',
      generation: 1,
      baseUrl: connection.baseUrl,
      targetTenantId: tenantId
    });
    const identifier =
      'connected/' +
      [connection.id, connection.deviceId!, tenantId, modelId].map(encodeURIComponent).join('/');
    const sessionId = newEntityId();
    await host.runtime.context.personalLocalSessions.store.createSession({
      sessionId,
      tenantId: me.tenantId,
      workspaceId: config.runtime.workspaceId,
      ownerType: 'human',
      ownerId: me.id,
      title: '隔离会议',
      now: new Date()
    });
    const url = `/api/v1/sessions/${sessionId}/meeting`;
    const post = async (payload: object) => {
      const result = await host!.app.inject({ method: 'POST', url, headers, payload });
      expect(result.statusCode, result.body).toBe(200);
      return result.json().meeting;
    };
    const read = async () => (await host!.app.inject({ url, headers })).json().meeting;
    await post({ action: 'start' });
    await post({ action: 'append', position: 1, elapsedMs: 1000, text: '下午三点开会' });
    await post({ action: 'analyze', modelId: identifier });
    await expect.poll(async () => (await read()).analysis).toBe('failed');
    expect((await read()).error).toContain('provider_authentication_failed');
    expect((await read()).error).not.toContain('modelhub_not_found');
    expect((await links.list(me.accountId))[0]?.state).toBe('connected');
    fail = false;
    await post({ action: 'analyze', modelId: identifier });
    await expect.poll(async () => (await read()).processedThrough).toBe(1);
    expect(await read()).toMatchObject({
      analysis: 'idle',
      error: '',
      sources: [{ text: '下午三点开会' }],
      digest: { notes: [{ text: '下午三点开会', sources: [1] }] }
    });
    expect(conversations).toHaveLength(2);
    expect(conversations[0]).toMatchObject({ tenantId, resourceId: modelId });
    await links.finish(connection);
    await post({ action: 'append', position: 2, elapsedMs: 2000, text: '请提前准备材料' });
    await post({ action: 'analyze', modelId: identifier });
    await expect.poll(async () => (await read()).analysis).toBe('failed');
    expect(conversations).toHaveLength(2);
    expect((await read()).sources).toHaveLength(2);
  } finally {
    await host?.close();
    await rm(root, { recursive: true, force: true });
  }
}, 30000);
