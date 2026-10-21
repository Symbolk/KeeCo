import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { AgentAuthoringService, SqliteAgentPlatformStore } from '@keeco/agent-platform';

it('stages bounded immutable chunks and preserves the previous checkpoint when staging is interrupted', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-agent-checkpoint-'));
  let db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  try {
    let store = await SqliteAgentPlatformStore.open(db);
    let author = new AgentAuthoringService(store);
    const tenantId = newEntityId(),
      actor = newEntityId();
    const { agent } = await author.createAgent({ tenantId, actor, name: 'Checkpoint fixture' });
    const original = await author.getDraft(tenantId, agent.id);
    const input = {
      tenantId,
      agentId: agent.id,
      expectedVersion: 1,
      actor,
      spec: {
        ...original.spec,
        instructions: {
          ...original.spec.instructions,
          system: randomBytes(1700_000).toString('base64')
        }
      }
    };
    const query = db.query.bind(db);
    let chunks = 0;
    const fault = vi.spyOn(db, 'query').mockImplementation(async (sql, params) => {
      if (sql.startsWith('INSERT INTO agent_platform_state_chunks') && ++chunks === 2)
        throw new Error('isolated staging interruption');
      return query(sql, params);
    });
    await expect(author.updateDraft(input)).rejects.toThrow('isolated staging interruption');
    fault.mockRestore();
    expect(await author.getDraft(tenantId, agent.id)).toEqual(original);
    await author.updateDraft(input);
    expect(
      Number((await db.query('SELECT count(*) AS n FROM agent_platform_state_chunks')).rows[0]!.n)
    ).toBeGreaterThan(1);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
    store = await SqliteAgentPlatformStore.open(db);
    author = new AgentAuthoringService(store);
    const restored = await author.getDraft(tenantId, agent.id);
    expect(restored.spec.instructions.system).toBe(input.spec.instructions.system);
    expect(restored.updatedAt).toBeInstanceOf(Date);
    expect(restored.version).toBe(2);
    expect(await store.getAgent(newEntityId(), agent.id)).toBeNull();
    await expect(author.updateDraft(input)).rejects.toMatchObject({
      code: 'agent_version_conflict'
    });
  } finally {
    vi.restoreAllMocks();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
