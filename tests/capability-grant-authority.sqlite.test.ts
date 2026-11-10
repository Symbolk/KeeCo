import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteRunStore } from '@keeco/agent-runtime';
import {
  CapabilityPermissions,
  SqliteCapabilityPermissionStorage,
  permissionDigest
} from '@keeco/execution-plane';
import { ensureTestLocalOwner } from './helpers/local-owner.js';

async function world() {
  const root = await mkdtemp(join(tmpdir(), 'keeco-grant-authority-'));
  const db = await SqliteDatabase.open(join(root, 'data.sqlite'));
  const close = async () => {
    await db.close();
    await rm(root, { recursive: true, force: true });
  };
  try {
    const owner = await ensureTestLocalOwner(db);
    const runs = await SqliteRunStore.open(db);
    const storage = await SqliteCapabilityPermissionStorage.open(db, runs);
    const catalog = ['files.read', 'files.write'].map((id) => ({
      id,
      capability: id,
      title: id,
      domain: '文件',
      registered: true,
      sideEffect: 'none' as const,
      schema: { type: 'object' }
    }));
    const permissions = new CapabilityPermissions(storage, () => catalog);
    return {
      root,
      db,
      owner,
      storage,
      permissions,
      catalog,
      close
    };
  } catch (error) {
    await close();
    throw error;
  }
}

it('rechecks the local grantor after waiting to write and rolls back the whole batch', async () => {
  const w = await world();
  try {
    const write = w.storage.updateSettings.bind(w.storage);
    vi.spyOn(w.storage, 'updateSettings').mockImplementationOnce(async (...args) => {
      await w.db.query("UPDATE identity_users SET status='disabled' WHERE id=?", [w.owner.userId]);
      return write(...args);
    });
    await expect(w.permissions.setEnabled(w.owner.userId, 'files.read', true, 0)).rejects.toThrow();
    expect((await w.db.query('SELECT * FROM account_capability_settings')).rows).toHaveLength(0);
    expect((await w.db.query('SELECT * FROM account_capability_setting_events')).rows).toHaveLength(
      0
    );
  } finally {
    await w.close();
  }
});

it('freezes the requested batch before asynchronous authority reads', async () => {
  const w = await world();
  try {
    const definitions = w.permissions.definitions();
    const items = [
      { capability: 'files.read', revision: 0, definitionDigest: permissionDigest(definitions[0]) }
    ];
    const executors = w.storage.executors.bind(w.storage);
    vi.spyOn(w.storage, 'executors').mockImplementationOnce(async (...args) => {
      items[0]!.capability = 'files.write';
      items[0]!.definitionDigest = permissionDigest(definitions[1]);
      return executors(...args);
    });
    await w.permissions.setEnabledBatch(w.owner.userId, items, true);
    const saved = await w.db.query('SELECT capability FROM account_capability_settings');
    expect(saved.rows).toEqual([{ capability: 'files.read' }]);
  } finally {
    await w.close();
  }
});

it('checks the local owner in the same SQLite transaction as all setting and event writes', async () => {
  const w = await world();
  try {
    const transaction = w.db.transaction.bind(w.db);
    const injection = vi.spyOn(w.db, 'transaction').mockImplementationOnce(async (statements) => {
      await w.db.query("UPDATE identity_users SET status='disabled' WHERE id=?", [w.owner.userId]);
      return transaction(statements);
    });
    await expect(
      w.permissions.setEnabledBatch(
        w.owner.userId,
        w.permissions.definitions().map((d) => ({
          capability: d.id,
          revision: 0,
          definitionDigest: permissionDigest(d)
        })),
        true
      )
    ).rejects.toThrow();
    expect(injection).toHaveBeenCalled();
    expect((await w.db.query('SELECT * FROM account_capability_settings')).rows).toHaveLength(0);
    expect((await w.db.query('SELECT * FROM account_capability_setting_events')).rows).toHaveLength(
      0
    );
  } finally {
    await w.close();
  }
});

it('rolls back a whole batch on an event failure and restores exact owner settings after reopening', async () => {
  const w = await world();
  let reopened: SqliteDatabase | undefined;
  try {
    const items = w.permissions.definitions().map((d) => ({
      capability: d.id,
      revision: 0,
      definitionDigest: permissionDigest(d)
    }));
    await w.db
      .query(`CREATE TRIGGER fail_second_setting_event BEFORE INSERT ON account_capability_setting_events
      WHEN NEW.capability='files.write' BEGIN SELECT RAISE(ABORT,'injected_event_failure'); END`);
    await expect(w.permissions.setEnabledBatch(w.owner.userId, items, true)).rejects.toThrow(
      'injected_event_failure'
    );
    expect((await w.db.query('SELECT * FROM account_capability_settings')).rows).toHaveLength(0);
    expect((await w.db.query('SELECT * FROM account_capability_setting_events')).rows).toHaveLength(
      0
    );
    await w.db.query('DROP TRIGGER fail_second_setting_event');
    await w.permissions.setEnabledBatch(w.owner.userId, items, true);
    const before = (
      await w.db.query('SELECT * FROM account_capability_setting_events ORDER BY capability')
    ).rows;
    expect(before).toHaveLength(2);
    await w.db.close();
    reopened = await SqliteDatabase.open(join(w.root, 'data.sqlite'));
    const runs = await SqliteRunStore.open(reopened);
    const storage = await SqliteCapabilityPermissionStorage.open(reopened, runs);
    const permissions = new CapabilityPermissions(storage, () => w.catalog);
    for (const item of items) {
      expect(await permissions.contexts(w.owner.userId, item.capability)).toMatchObject({
        mode: 'allow',
        settingsRevision: 1,
        authorizationScope: { contextIds: [w.owner.userId] }
      });
    }
    expect(
      (await reopened.query('SELECT * FROM account_capability_setting_events ORDER BY capability'))
        .rows
    ).toEqual(before);
    expect((await reopened.query('SELECT * FROM identity_accounts')).rows).toHaveLength(0);
  } finally {
    await reopened?.close();
    await w.close();
  }
});
