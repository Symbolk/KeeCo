import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify, { type FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { registerAgentConvRoutes } from '../apps/api/src/agent-conversations.js';

/**
 * Self agent conversation surface against real PostgreSQL (migration 0064
 * tables): runtime-config read, conversation create → list → detail →
 * update → message append (visible in detail) → delete (detail 404s
 * after). Live-stack verification of the same contract lives in
 * 873f8bd83:scripts/acceptance/p19-live-batch18-agent-executions.mjs.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent conversations self surface (PostgreSQL)', () => {
  it('serves the conversation lifecycle with message append', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool: Pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);

    const app: FastifyInstance = Fastify({ logger: false });
    registerAgentConvRoutes(app, {
      pool,
      resolveActor: () => ({ tenantId: 'local', userId: 'usr-conv-test' })
    });
    cleanup.push(() => app.close());
    await app.ready();

    const runtimeConfig = await app.inject({ url: '/api/self/v1/agent/runtime-config' });
    expect(runtimeConfig.statusCode).toBe(200);
    expect(typeof runtimeConfig.json().streamingEnabled).toBe('boolean');

    const created = await app.inject({
      method: 'POST',
      url: '/api/self/v1/agent/conversations',
      payload: { agentId: 'ag-it', agentName: 'IT Agent', title: 'it conv' }
    });
    expect(created.statusCode).toBe(201);
    const conversationId = created.json().id as string;
    expect(conversationId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);

    const listed = await app.inject({
      method: 'POST',
      url: '/api/self/v1/agent/conversations/list',
      payload: {}
    });
    expect(listed.statusCode).toBe(200);
    expect((listed.json().data as { id: string }[]).some((c) => c.id === conversationId)).toBe(
      true
    );

    const detail = await app.inject({
      url: `/api/self/v1/agent/conversations/detail?id=${conversationId}`
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().messages).toEqual([]);

    const updated = await app.inject({
      method: 'POST',
      url: `/api/self/v1/agent/conversations/update?id=${conversationId}`,
      payload: { title: 'it conv renamed', pinned: true }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json()).toMatchObject({ title: 'it conv renamed', pinned: true });

    const message = await app.inject({
      method: 'POST',
      url: `/api/self/v1/agent/conversations/messages?id=${conversationId}`,
      payload: { content: 'hello from it' }
    });
    expect(message.statusCode).toBe(201);
    expect(message.json().role).toBe('user');
    const detailAfter = await app.inject({
      url: `/api/self/v1/agent/conversations/detail?id=${conversationId}`
    });
    expect(
      (detailAfter.json().messages as { id: string }[]).some((m) => m.id === message.json().id)
    ).toBe(true);

    const deleted = await app.inject({
      method: 'POST',
      url: `/api/self/v1/agent/conversations/delete?id=${conversationId}`
    });
    expect(deleted.statusCode).toBe(200);
    expect(deleted.json()).toEqual({ id: conversationId, status: 'deleted' });
    const gone = await app.inject({
      url: `/api/self/v1/agent/conversations/detail?id=${conversationId}`
    });
    expect(gone.statusCode).toBe(404);
  });
});
