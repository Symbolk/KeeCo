import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import {
  InMemoryMemoryWorkbenchStore,
  MemoryWorkbenchService,
  type MemoryWorkbenchPlugin
} from '@keeco/memory-workbench';
import { buildApp } from '../apps/api/src/app.js';
import { registerMemoryWorkbenchRoutes } from '../apps/api/src/memory-workbench.js';

/**
 * P16 batch 5 wiring: the memory-workbench REST surface — legacy wire shapes
 * (omitempty item fields, {data}/imported/bundleName envelopes, raw plugin
 * pass-through), the error-code mapping, and the session-guard buildApp
 * integration. Store/service semantics live in tests/memory-workbench.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const ACTOR = { tenantId: 't-1', userId: 'usr-1' };

const PROBE_PLUGIN: MemoryWorkbenchPlugin = {
  id: 'openviking',
  name: 'OpenViking',
  baseUrl: 'http://viking.local',
  health: async () => ({ status: 'ok' }),
  sessions: async () => [{ session_id: 's-1' }],
  listDirectory: async (_t, _u, uri) => ({ uri, entries: [] }),
  readFile: async (_t, _u, uri) => ({ uri, content: '# note' }),
  search: async (_t, _u, mode, query, topK) => ({ mode, query, topK, hits: [] }),
  push: async () => 'sess-9'
};

function wireItem(id: string): Record<string, unknown> {
  return {
    id,
    occurredAt: '2026-07-07T18:43:25+08:00',
    title: `title-${id}`,
    summary: 's',
    source: 'upload',
    kind: 'memory',
    links: [],
    rawMarkdown: '# body'
  };
}

async function makeRest(
  options: { plugins?: MemoryWorkbenchPlugin[]; nullService?: boolean } = {}
): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  registerMemoryWorkbenchRoutes(app, {
    service:
      options.nullService === true
        ? null
        : new MemoryWorkbenchService(new InMemoryMemoryWorkbenchStore(), options.plugins ?? []),
    resolveActor: () => ACTOR
  });
  cleanup.push(() => app.close());
  await app.ready();
  return app;
}

describe('memory workbench REST wiring', () => {
  it('imports and lists items with the legacy wire shape', async () => {
    const app = await makeRest();
    const imported = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/import',
      payload: { adapter: 'upload', bundleName: 'bundle-1', items: [wireItem('a')] }
    });
    expect(imported.statusCode).toBe(200);
    const body = imported.json();
    expect(body.imported).toBe(1);
    expect(body.bundleName).toBe('bundle-1');
    const item = body.data[0];
    expect(item).toMatchObject({
      id: 'a',
      title: 'title-a',
      kind: 'memory',
      pluginStatus: 'none',
      revision: 1
    });
    expect(item.contentDigest).toMatch(/^sha256:/);
    expect(item.importBatchId).toMatch(/^sha256:/);
    expect(item.sessionId).toBeUndefined(); // omitempty
    expect(item.attachmentCount).toBeUndefined(); // zero omitted

    const list = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/items/list',
      payload: {}
    });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);

    const detail = await app.inject({ url: '/api/v1/memory-workbench/items/detail?id=a' });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().data.id).toBe('a');

    const missing = await app.inject({ url: '/api/v1/memory-workbench/items/detail?id=nope' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('memory_workbench_item_not_found');
  });

  it('maps invalid and conflict to the legacy codes and messages', async () => {
    const app = await makeRest();
    const invalid = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/import',
      payload: { adapter: 'upload', items: [] }
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error).toMatchObject({
      code: 'memory_workbench_invalid',
      message: 'Memory workbench request is invalid.'
    });

    await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/import',
      payload: { adapter: 'upload', items: [wireItem('dup')] }
    });
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/import',
      payload: { adapter: 'upload', items: [{ ...wireItem('dup'), summary: 'changed' }] }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('memory_workbench_conflict');
  });

  it('serves the graph envelope and health aggregation', async () => {
    const app = await makeRest({ plugins: [PROBE_PLUGIN] });
    await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/import',
      payload: {
        adapter: 'upload',
        items: [
          { ...wireItem('center'), links: [{ to: 'peer', rel: 'relates' }] },
          wireItem('peer')
        ]
      }
    });
    const graph = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/graph',
      payload: { centerId: 'center' }
    });
    expect(graph.statusCode).toBe(200);
    expect(graph.json().data.nodes).toHaveLength(2);
    expect(graph.json().data.edges).toEqual([{ from: 'center', to: 'peer', rel: 'relates' }]);

    const health = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/health',
      payload: {}
    });
    expect(health.statusCode).toBe(200);
    expect(health.json()).toMatchObject({ status: 'online', connected: true });
    expect(health.json().plugins[0]).toMatchObject({
      id: 'openviking',
      status: 'online',
      data: { status: 'ok' }
    });
    expect(health.json().adapters).toHaveLength(2);
  });

  it('proxies plugin calls with raw pass-through envelopes', async () => {
    const app = await makeRest({ plugins: [PROBE_PLUGIN] });
    const sessions = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/sessions/list',
      payload: {}
    });
    expect(sessions.json()).toEqual({ data: [{ session_id: 's-1' }] });

    const read = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/files/read',
      payload: { uri: 'viking://user/usr-1/notes/a.md' }
    });
    expect(read.json()).toEqual({
      data: { uri: 'viking://user/usr-1/notes/a.md', content: '# note' }
    });

    const outside = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/files/read',
      payload: { uri: 'viking://user/other/notes/a.md' }
    });
    expect(outside.statusCode).toBe(400);

    const search = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/search',
      payload: { query: 'q' }
    });
    expect(search.json().data).toMatchObject({ mode: 'find', topK: 5 });
  });

  it('pushes items with the legacy result envelope', async () => {
    const app = await makeRest({ plugins: [PROBE_PLUGIN] });
    await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/import',
      payload: { adapter: 'upload', items: [wireItem('m1')] }
    });
    const pushed = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/push',
      payload: { ids: ['m1'] }
    });
    expect(pushed.statusCode).toBe(200);
    expect(pushed.json().data[0]).toMatchObject({
      id: 'm1',
      status: 'synced',
      sessionId: 'sess-9',
      pluginId: 'openviking'
    });
    expect(pushed.json().data[0].attemptId).not.toBe('');

    const empty = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/push',
      payload: { ids: [] }
    });
    expect(empty.statusCode).toBe(400);
  });

  it('answers plugin calls invalid when no plugin is configured', async () => {
    const app = await makeRest();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/plugin/sessions/list',
      payload: {}
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('memory_workbench_invalid');
  });

  it('degrades to 503 when no service is wired', async () => {
    const app = await makeRest({ nullService: true });
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/items/list',
      payload: {}
    });
    expect(response.statusCode).toBe(503);
    expect(response.json().error.code).toBe('memory_workbench_storage_unavailable');
  });
});

describe('memory workbench wiring without a database', () => {
  it('leaves routes unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect(
      (await built.app.inject({ url: '/api/v1/memory-workbench/items/list', method: 'POST' }))
        .statusCode
    ).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('memory workbench wiring (PostgreSQL + session identity)', () => {
  it('serves the surface behind the session guard', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const runId = randomBytes(4).toString('hex');
    const participationStore = new InMemoryIdentityStore();
    const identity = new IdentityService({
      store: participationStore,
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: `workbench-${runId}@example.com`,
      displayName: 'Member',
      password: 'member-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    await mirrorDirectorySubjects(fileConfig.database, participationStore, 'local');
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());
    expect(
      (
        await built.app.inject({
          method: 'POST',
          url: '/api/v1/memory-workbench/items/list',
          payload: {}
        })
      ).statusCode
    ).toBe(401);
    const login = await identity.login({
      email: `workbench-${runId}@example.com`,
      password: 'member-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;
    const response = await built.app.inject({
      method: 'POST',
      url: '/api/v1/memory-workbench/items/list',
      headers: { cookie },
      payload: {}
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: [] });
  });
});
