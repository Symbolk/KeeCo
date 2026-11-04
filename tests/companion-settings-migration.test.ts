import { expect, it } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ensureTestLocalOwner, seedLegacyLocalAccount } from './helpers/local-owner.js';
import { SqliteDatabase } from '@keeco/storage/local';
import { PersistentCompanionSettings } from '../apps/api/src/companion-settings.js';
it('preserves the applied v1 checksum and settings while upgrading the account foreign key, including restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-companion-migration-'));
  const db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  try {
    const id = await seedLegacyLocalAccount(db);
    await db.migrate('companion-settings', 1, [
      {
        sql: `CREATE TABLE companion_settings (
        account_id TEXT PRIMARY KEY REFERENCES identity_accounts(id),
        revision INTEGER NOT NULL CHECK(revision > 0),
        settings TEXT NOT NULL, updated_at TEXT NOT NULL
      );`
      }
    ]);
    await db.query('INSERT INTO companion_settings VALUES(?,?,?,?)', [
      id,
      3,
      '{"preserved":true}',
      '2026-10-25T00:00:00Z'
    ]);
    const owner = await ensureTestLocalOwner(db);
    await PersistentCompanionSettings.sqlite(db);
    await PersistentCompanionSettings.sqlite(db);
    expect((await db.query('SELECT revision,settings FROM companion_settings')).rows).toEqual([
      { revision: 3, settings: '{"preserved":true}' }
    ]);
    expect((await db.query('PRAGMA foreign_key_list(companion_settings)')).rows[0]).toMatchObject({
      table: 'host_owners',
      from: 'owner_id',
      on_delete: 'NO ACTION'
    });
    expect((await db.query('SELECT owner_id FROM companion_settings')).rows).toEqual([
      { owner_id: owner.ownerId }
    ]);
    expect((await db.query('SELECT id FROM identity_accounts WHERE id=?', [id])).rows).toHaveLength(
      1
    );
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
