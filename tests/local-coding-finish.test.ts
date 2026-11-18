import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { verifyLocalCodingFinish } from '../apps/api/src/local-coding-finish.js';

it('lets read-only work finish without a runner and verifies workspace changes against the selected root', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-coding-finish-'));
  const db = await SqliteDatabase.open(join(directory, 'test.db'));
  try {
    const actor = { tenantId: newEntityId(), userId: newEntityId() };
    const root = newEntityId(),
      session = newEntityId(),
      run = newEntityId();
    const verifyTestedSource = vi.fn(async () => true);
    const verify = (withRunner = false) =>
      verifyLocalCodingFinish(
        db,
        withRunner ? { verifyTestedSource } : undefined,
        actor,
        root,
        session,
        run
      );
    await db.query(
      'CREATE TABLE agent_call_correlations(run_id,kind,provider_or_tool,intent,dispatch_state,receipt)'
    );
    await expect(verify()).resolves.toBeUndefined();
    const record = (tool: string, path: string) =>
      db.query("INSERT INTO agent_call_correlations VALUES(?,'tool',?,?,'completed',?)", [
        run,
        tool,
        JSON.stringify({ arguments: { path } }),
        JSON.stringify({ outcome: 'succeeded' })
      ]);
    await record('project.files.read', 'index.ts');
    await record('project.files.edit', 'README.md');
    await expect(verify()).resolves.toBeUndefined();
    await record('project.files.write', 'index.ts');
    await expect(verify()).rejects.toThrow('unavailable');
    await verify(true);
    expect(verifyTestedSource).toHaveBeenCalledWith(actor, root, session, run, true);
    verifyTestedSource.mockResolvedValue(false);
    await expect(verify(true)).rejects.toThrow('No passing test receipt');
  } finally {
    await db.close();
    await rm(directory, { recursive: true, force: true });
  }
});
