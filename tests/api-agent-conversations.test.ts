import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Fastify from 'fastify';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { openMigratedTestPool } from './helpers/bounded-test-database.js';
import { registerAgentConvRoutes } from '../apps/api/src/agent-conversations.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
const databaseConfig = resolve(
  process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
);
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('legacy conversation read-only compatibility (isolated PostgreSQL)', () => {
  it('preserves history IDs, paginates messages, isolates owners and refuses every legacy write', async () => {
    const config = await loadConfig(databaseConfig);
    if (!config.database) throw new Error('Independent test database is required');
    const pool = await openMigratedTestPool(config.database, cleanup);
    const id = newEntityId();
    // Historical input fixture only; production no longer writes these tables.
    await pool.query(
      'INSERT INTO agent_conversations(id,tenant_id,user_id,title,message_count) VALUES($1,$2,$3,$4,105)',
      [id, 'tenant-a', 'owner-a', 'Historical title']
    );
    const messageIds = [];
    for (let i = 0; i < 105; i++) {
      const messageId = newEntityId();
      messageIds.push(messageId);
      await pool.query(
        "INSERT INTO agent_conversation_messages(id,conversation_id,role,content,created_at) VALUES($1,$2,'user',$3,$4)",
        [messageId, id, `Historical message ${i}`, new Date(1_700_000_000_000 + i)]
      );
    }
    let actor: { tenantId: string; userId: string } | null = {
      tenantId: 'tenant-a',
      userId: 'owner-a'
    };
    const app = Fastify();
    cleanup.push(() => app.close());
    registerAgentConvRoutes(app, { pool, resolveActor: () => actor });
    const prefix = '/api/self/v1/agent';
    for (const suffix of ['', '/update', '/messages', '/delete']) {
      const response = await app.inject({
        method: 'POST',
        url: `${prefix}/conversations${suffix}?id=${id}`,
        payload: { title: 'Overwrite', content: 'New work' }
      });
      expect(response.statusCode).toBe(410);
      expect(response.json().error.code).toBe('legacy_conversation_read_only');
    }
    expect((await app.inject(`${prefix}/runtime-config`)).statusCode).toBe(410);
    const listed = await app.inject({ method: 'POST', url: `${prefix}/conversations/list` });
    expect(listed.json().data).toEqual([
      expect.objectContaining({ id, title: 'Historical title', messageCount: 105, readOnly: true })
    ]);
    const first = await app.inject(`${prefix}/conversations/detail?id=${id}`);
    const second = await app.inject(
      `${prefix}/conversations/detail?id=${id}&offset=${first.json().nextOffset}`
    );
    expect(first.json().messages).toHaveLength(100);
    expect(second.json().nextOffset).toBeNull();
    expect(
      [...first.json().messages, ...second.json().messages].map((m: { id: string }) => m.id)
    ).toEqual(messageIds);
    expect(
      (await pool.query('SELECT count(*)::int count FROM agent_conversations')).rows[0].count
    ).toBe(1);
    for (const stranger of [
      { tenantId: 'tenant-a', userId: 'owner-b' },
      { tenantId: 'tenant-b', userId: 'owner-a' }
    ]) {
      actor = stranger;
      expect((await app.inject(`${prefix}/conversations/detail?id=${id}`)).statusCode).toBe(404);
      expect(
        (await app.inject({ method: 'POST', url: `${prefix}/conversations/list` })).json().data
      ).toEqual([]);
    }
    actor = null;
    expect((await app.inject({ method: 'POST', url: `${prefix}/conversations` })).statusCode).toBe(
      401
    );
    expect((await app.inject(`${prefix}/conversations/detail?id=${id}`)).statusCode).toBe(401);
  });
});
