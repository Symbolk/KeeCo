import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteGenuiStore } from '@keeco/genui';
import { newEntityId } from '@keeco/ids';

it('persists surface revisions, claims and outcomes across reopen; fences conflicting actions and foreign tenants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-genui-store-'));
  let db = await SqliteDatabase.open(join(root, 'test.sqlite'));
  try {
    let store = await SqliteGenuiStore.open(db);
    const tenantId = newEntityId(),
      surfaceId = newEntityId(),
      sessionId = newEntityId();
    const now = new Date();
    const row = {
      surfaceId,
      tenantId,
      sessionId,
      schemaVersion: 1,
      rendererKey: 'default',
      dataRevision: 1,
      components: [{ component: 'text' as const, text: 'original' }],
      actions: [],
      now
    };
    await store.insertSurface(row);
    const claim = {
      tenantId,
      sessionId,
      surfaceId,
      actionToken: 'one-time-secret',
      actionKey: 'session.input',
      baseDataRevision: 1,
      draftParams: { text: 'execute once' },
      now
    };
    expect(
      await Promise.all([
        store.claimAction(claim),
        store.claimAction({ ...claim, actionToken: 'another' })
      ])
    ).toEqual(['claimed', 'conflict']);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'test.sqlite'));
    store = await SqliteGenuiStore.open(db);
    expect((await store.getSurface({ tenantId }, surfaceId))?.dataRevision).toBe(2);
    expect(await store.getActionIntent({ tenantId }, claim.actionToken)).toEqual(claim);
    expect(await store.getActionIntent({ tenantId: 'foreign' }, claim.actionToken)).toBeNull();
    expect(await store.claimAction({ ...claim, draftParams: { text: 'changed' } })).toBe(
      'rejected'
    );
    expect(await store.claimAction({ ...claim, tenantId: 'foreign' })).toBe('rejected');
    await expect(store.insertSurface({ ...row, sessionId: newEntityId() })).rejects.toThrow(
      'surface_identity_conflict'
    );
    const later = new Date(now.getTime() + 31_000);
    expect(await store.claimPendingActions(later, 10)).toHaveLength(1);
    expect(await store.claimPendingActions(later, 10)).toEqual([]);
    const receipt = { ...claim, outcome: 'accepted' as const, inputRef: 'durable-input' };
    expect(await store.recordExecution(receipt)).toBe('inserted');
    expect(await store.recordExecution(receipt)).toBe('exists');
    expect(await store.getExecution({ tenantId }, claim.actionToken)).toEqual({
      outcome: 'accepted',
      inputRef: 'durable-input'
    });
    await store.markActionProjected({ tenantId }, claim.actionToken, later);
    expect(await store.claimPendingActions(new Date(later.getTime() + 31_000), 10)).toEqual([]);
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
