import { mirrorDirectorySubjects } from './helpers/directory-subjects.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { InMemoryMemoryStoreRepository, MemoryService } from '@keeco/memory';
import { buildApp } from '../apps/api/src/app.js';
import { registerMemoryRoutes } from '../apps/api/src/memory.js';

/**
 * P16 batch 1 wiring: the memory-store REST surface — legacy wire shapes,
 * member-readable list/detail vs admin-gated writes (interim mapping), and
 * the session-guard buildApp integration. Store semantics live in
 * tests/memory.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const ADMIN = { tenantId: 't-1', userId: 'usr-1', admin: true };
const MEMBER = { tenantId: 't-1', userId: 'usr-1', admin: false };

async function makeRest(actor = ADMIN): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  registerMemoryRoutes(app, {
    service: new MemoryService(new InMemoryMemoryStoreRepository()),
    resolveActor: () => actor
  });
  cleanup.push(() => app.close());
  await app.ready();
  return app;
}

describe('memory REST wiring', () => {
  it('create/list/detail round-trip with the legacy wire shape', async () => {
    const app = await makeRest();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: { name: 'store-a', description: 'd', config: { engine: 'embedded' } }
    });
    expect(created.statusCode).toBe(201);
    const record = created.json();
    expect(record).toMatchObject({
      tenantId: 't-1',
      name: 'store-a',
      description: 'd',
      scope: 'tenant',
      enabled: true,
      config: { engine: 'embedded' }
    });
    expect(record.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    expect(typeof record.createdAt).toBe('string');

    const list = await app.inject({ url: '/api/v1/memory' });
    expect(list.statusCode).toBe(200);
    expect(list.json().data).toHaveLength(1);

    const detail = await app.inject({ url: `/api/v1/memory/detail?id=${record.id}` });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().name).toBe('store-a');

    const missing = await app.inject({ url: '/api/v1/memory/detail?id=missing00000' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error.code).toBe('resource_not_found');
  });

  it('update applies pointer fields and delete answers 204', async () => {
    const app = await makeRest();
    const created = await app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: { name: 'store-b' }
    });
    const id = created.json().id;
    const updated = await app.inject({
      method: 'POST',
      url: `/api/v1/memory/update?id=${id}`,
      payload: { enabled: false }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ name: 'store-b', enabled: false });
    const deleted = await app.inject({ method: 'POST', url: `/api/v1/memory/delete?id=${id}` });
    expect(deleted.statusCode).toBe(204);
    expect((await app.inject({ url: `/api/v1/memory/detail?id=${id}` })).statusCode).toBe(404);
  });

  it('validates names and duplicate conflicts with legacy codes', async () => {
    const app = await makeRest();
    const bad = await app.inject({ method: 'POST', url: '/api/v1/memory', payload: { name: ' ' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatchObject({
      code: 'memory_name_required',
      message: 'Memory store name is required.'
    });
    await app.inject({ method: 'POST', url: '/api/v1/memory', payload: { name: 'dup' } });
    const conflict = await app.inject({
      method: 'POST',
      url: '/api/v1/memory',
      payload: { name: 'dup' }
    });
    expect(conflict.statusCode).toBe(409);
    expect(conflict.json().error.code).toBe('resource_conflict');
  });

  it('write operations require the admin role (403 for members), reads stay member-readable', async () => {
    const app = await makeRest(MEMBER);
    expect((await app.inject({ url: '/api/v1/memory' })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/memory', payload: { name: 'x' } }))
        .statusCode
    ).toBe(403);
    expect(
      (await app.inject({ method: 'POST', url: '/api/v1/memory/delete?id=whatever0000' }))
        .statusCode
    ).toBe(403);
  });
});

describe('memory wiring without a database', () => {
  it('leaves routes unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    expect((await built.app.inject({ url: '/api/v1/memory' })).statusCode).toBe(404);
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('memory wiring (PostgreSQL + session identity)', () => {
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
      email: `memory-${runId}@example.com`,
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
    expect((await built.app.inject({ url: '/api/v1/memory' })).statusCode).toBe(401);
    const login = await identity.login({
      email: `memory-${runId}@example.com`,
      password: 'member-password-1',
      ip: null,
      userAgent: null
    });
    if (!login.ok) throw new Error('test login failed');
    const cookie = `${config.identity.cookieName}=${login.sessionToken}`;
    const response = await built.app.inject({ url: '/api/v1/memory', headers: { cookie } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: [] });
  });
});
