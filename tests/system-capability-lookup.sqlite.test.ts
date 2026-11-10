import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import {
  CapabilityPermissions,
  SqliteCapabilityPermissionStorage,
  SystemCapabilityCatalog
} from '@keeco/execution-plane';
import { ensureTestLocalOwner } from './helpers/local-owner.js';

it('permission definition requests its exact live ID and preserves legacy sources without reading grants', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-capability-lookup-'));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  try {
    await ensureTestLocalOwner(db);
    const runs = await SqliteRunStore.open(db);
    const storage = await SqliteCapabilityPermissionStorage.open(db, runs);
    const catalog = new SystemCapabilityCatalog();
    let release = catalog.register([
      {
        name: 'data.query',
        description: '',
        parameters: { type: 'object', required: ['question'] },
        sideEffect: 'none'
      }
    ]);
    const source = vi.fn((id?: string) => catalog.list(id));
    const permissions = new CapabilityPermissions(storage, source);
    expect(permissions.definition('data.query')).toMatchObject({
      id: 'data.query',
      registered: true,
      schema: { required: ['question'] }
    });
    expect(source).toHaveBeenLastCalledWith('data.query');
    release();
    expect(permissions.definition('data.query')).toBeUndefined();
    release = catalog.declareUnavailable(
      [{ id: 'data.query', description: '', schema: {}, sideEffect: 'none' }],
      'not-mounted'
    );
    expect(permissions.definition('data.query')).toMatchObject({
      registered: false,
      unavailableReason: 'not-mounted'
    });
    expect(source).toHaveBeenCalledTimes(3);
    const legacy = new CapabilityPermissions(storage, () => catalog.list());
    expect(legacy.definition('data.query')).toEqual(permissions.definition('data.query'));
    expect(legacy.definition('missing')).toBeUndefined();
    release();
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
