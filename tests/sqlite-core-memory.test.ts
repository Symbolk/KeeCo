import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteCoreMemory } from '@keeco/memory';

it('keeps current Markdown, versions and receipts durable; enforces CAS, authorization and erasure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-core-memory-sqlite-'));
  let db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  const localOwner = await ensureTestLocalOwner(db);
  const scope = { kind: 'personal' as const, id: localOwner.ownerId };
  let allowed = true;
  const open = () =>
    SqliteCoreMemory.open(db, async (actor: string) =>
      actor === scope.id && allowed ? [{ ...scope, label: '个人记忆', writable: true }] : []
    );
  let memory = await open();
  try {
    const save = {
      commandId: 'save',
      scope,
      memory: { text: '保留原始 Markdown' },
      enabled: true,
      private: true
    };
    const first = await memory.saveDocument(scope.id, save);
    expect(first.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    );
    memory.close();
    await memory.drain();
    await db.close();
    db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
    memory = await open();
    expect(await memory.saveDocument(scope.id, save)).toEqual({ ...first, replayed: true });
    await expect(
      memory.saveDocument(scope.id, { ...save, memory: { text: 'changed' } })
    ).rejects.toMatchObject({ code: 'memory_conflict' });
    await expect(memory.document('other', scope)).rejects.toMatchObject({ code: 'memory_denied' });
    const disabled = await memory.save(scope.id, {
      commandId: 'disable',
      scope,
      title: '',
      body: '保留原始 Markdown',
      enabled: false,
      private: true,
      expectedRevision: 1
    });
    expect(disabled.revision).toBe(2);
    await expect(
      memory.save(scope.id, {
        commandId: 'stale',
        scope,
        title: '',
        body: 'overwrite',
        enabled: true,
        private: true,
        expectedRevision: 1
      })
    ).rejects.toMatchObject({ code: 'memory_conflict' });
    allowed = false;
    await expect(memory.forget(scope.id, { commandId: 'forget', scope })).rejects.toMatchObject({
      code: 'memory_denied'
    });
    allowed = true;
    await memory.forget(scope.id, { commandId: 'forget', scope });
    expect(await memory.document(scope.id, scope)).toMatchObject({
      memory: { text: '' },
      enabled: true,
      revision: 3
    });
    const history = await memory.history(scope.id, scope);
    expect(history).toHaveLength(3);
    expect(history.every((r) => r.memory.text === '' && r.erased)).toBe(true);
    expect(JSON.stringify((await db.query('SELECT data FROM memory_versions')).rows)).not.toContain(
      '保留原始 Markdown'
    );
  } finally {
    memory.close();
    await memory.drain();
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
