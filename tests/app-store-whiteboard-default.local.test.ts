import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { startPersonalLocal } from '../apps/api/src/local-entry.js';

it('prepares the original whiteboard library without creating a board and persists its current policy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-whiteboard-app-'));
  const key = randomBytes(32);
  const config = configSchema.parse({
    identity: {
      mode: 'local-default',
      localOrigin: 'http://127.0.0.1',
      cookieName: 'isolated_whiteboard'
    },
    personal: { dataRoot: join(root, 'data') },
    artifacts: { directory: join(root, 'attachments') },
    logging: { level: 'silent' }
  });
  const options = {
    hostProfile: 'desktop' as const,
    admissionRuns: true,
    userTerminalHome: join(root, 'home'),
    hostKey: {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    }
  };
  let host = await startPersonalLocal(config, options);
  try {
    const boot = await host.owners.bootstrap({ ip: '127.0.0.1', userAgent: 'isolated' });
    const headers = {
      host: '127.0.0.1',
      origin: 'http://127.0.0.1',
      cookie: `isolated_whiteboard=${boot.token}`
    };
    const get = (url: string) => host.app.inject({ url, headers });
    const post = (url: string, payload: object) =>
      host.app.inject({ method: 'POST', url, headers, payload });
    const item = (await get('/api/v1/app-store/items?category=builtin-app'))
      .json()
      .find((row: { item: { name: string } }) => row.item.name === '白板');
    const path = `/api/v1/app-store/items/${item.item.id}/permissions`;
    const permissions = await get(path);
    expect(permissions.statusCode, permissions.body).toBe(200);
    expect(
      permissions
        .json()
        .capabilities.map((row: { id: string }) => row.id)
        .sort()
    ).toEqual([
      'whiteboard.create',
      'whiteboard.edit',
      'whiteboard.export',
      'whiteboard.notes',
      'whiteboard.read',
      'whiteboard.share'
    ]);
    await expect.poll(async () => (await get('/api/v1/whiteboards')).statusCode).toBe(200);
    expect((await get('/api/v1/whiteboards')).json()).toEqual([]);
    const created = await post('/api/v1/whiteboards', { title: 'Isolated board' });
    expect(created.statusCode, created.body).toBe(200);
    const board = created.json();
    const changed = await post(`/api/v1/whiteboards/${board.id}`, {
      action: 'apply',
      batch: {
        key: 'source',
        creates: [
          {
            ref: 'a',
            body: { kind: 'rect', x: 0, y: 0, width: 120, height: 80, text: 'Snapshot source' }
          }
        ]
      }
    });
    expect(changed.statusCode, changed.body).toBe(200);
    const original = changed.json();
    const selection = {
      version: original.version,
      ids: original.objects.map((object: { id: string }) => object.id)
    };
    const foreign = await post(`/api/v1/whiteboards/${board.id}/share`, {
      ...selection,
      sessionId: newEntityId()
    });
    expect(foreign.statusCode, foreign.body).toBe(403);
    expect((await get(`/api/v1/whiteboards/${board.id}`)).json()).toMatchObject({
      version: original.version,
      scopes: []
    });
    const shared = await post(`/api/v1/whiteboards/${board.id}/share`, selection);
    expect(shared.statusCode, shared.body).toBe(200);
    const attachmentId = shared.json().attachmentId;
    expect(
      (await get(`/api/self/v1/agent-attachments/download?attachmentId=${attachmentId}`)).statusCode
    ).toBe(200);
    const mode = async (capability: string, value: string) => {
      const row = (await get(path))
        .json()
        .capabilities.find((entry: { id: string }) => entry.id === capability);
      const result = await post(`${path}/mode`, {
        capability,
        mode: value,
        revision: row.settingsRevision,
        definitionDigest: row.definitionDigest
      });
      expect(result.statusCode, result.body).toBe(200);
    };
    await mode('whiteboard.create', 'deny');
    expect((await post('/api/v1/whiteboards', { title: 'Denied' })).statusCode).toBe(403);
    await mode('whiteboard.read', 'deny');
    expect((await get('/api/v1/whiteboards')).statusCode).toBe(403);
    expect((await get(`/api/v1/whiteboards/${board.id}`)).statusCode).toBe(403);
    expect(
      (await get(`/api/self/v1/agent-attachments/detail?attachmentId=${attachmentId}`)).statusCode
    ).toBe(403);
    await host.close();
    host = await startPersonalLocal(config, options);
    const deniedAfterRestart = await get('/api/v1/whiteboards');
    // Preparation of the new host incarnation is a recoverable unavailable
    // state, never a generic internal failure.
    expect([403, 409, 503], deniedAfterRestart.body).toContain(deniedAfterRestart.statusCode);
    await expect.poll(async () => (await get('/api/v1/whiteboards')).statusCode).toBe(403);
    await mode('whiteboard.read', 'allow');
    await expect
      .poll(async () => (await get(`/api/v1/whiteboards/${board.id}`)).statusCode)
      .toBe(200);
    expect((await get(`/api/v1/whiteboards/${board.id}`)).json()).toMatchObject({
      id: board.id,
      version: original.version,
      title: 'Isolated board'
    });
    expect(
      (await get(`/api/self/v1/agent-attachments/detail?attachmentId=${attachmentId}`)).statusCode
    ).toBe(200);
  } finally {
    await host.close();
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
