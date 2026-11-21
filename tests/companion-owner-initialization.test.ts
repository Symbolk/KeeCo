import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteSessionStore } from '../packages/plugins/src/modules/sessions/service/src/sqlite.js';
import { SqlitePersonalCompanion } from '../packages/plugins/src/modules/sessions/service/src/personal-companion-sqlite.js';
import { ensureTestLocalOwner } from './helpers/local-owner.js';

let root: string;
let db: SqliteDatabase;
let sessions: SqliteSessionStore;
let owner: Awaited<ReturnType<typeof ensureTestLocalOwner>>;
let companion: SqlitePersonalCompanion;
const repository = () => new SqlitePersonalCompanion(db, sessions, newEntityId());
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'keeco-companion-initialization-'));
  db = await SqliteDatabase.open(join(root, 'state.sqlite'));
  owner = await ensureTestLocalOwner(db);
  sessions = new SqliteSessionStore(db, {
    bindSessionRun: async () => {
      throw Error('execution is outside this storage test');
    }
  });
  await sessions.initialize();
  companion = repository();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await db?.close();
  if (root) await rm(root, { recursive: true, force: true });
});

it('shares migration initialization across concurrent reads without caching live ownership', async () => {
  const migrate = vi.spyOn(db, 'migrate');
  expect(await Promise.all([companion.ownerOf(owner), companion.ownerOf(owner)])).toEqual([
    { ownerId: owner.ownerId },
    { ownerId: owner.ownerId }
  ]);
  const current = await companion.ensure(owner);
  expect(await companion.read(owner, current.sessionId)).toEqual(current);
  expect(
    migrate.mock.calls.filter(([domain]) => domain === 'companion-owner-history')
  ).toHaveLength(1);
  await db.query("UPDATE identity_users SET status='suspended' WHERE id=?", [owner.userId]);
  expect(await companion.ownerOf(owner)).toBeNull();
  expect(await companion.read(owner)).toBeNull();
  await db.query("UPDATE identity_users SET status='active' WHERE id=?", [owner.userId]);
  expect(await companion.read(owner)).toEqual(current);
  await db.query("UPDATE session_memberships SET status='removed' WHERE session_id=?", [
    current.sessionId
  ]);
  expect(await companion.read(owner)).toBeNull();
});

it('retries initialization after a storage failure without exposing a partially prepared owner', async () => {
  const original = db.migrate.bind(db);
  let failed = false;
  vi.spyOn(db, 'migrate').mockImplementation(async (domain, version, statements) => {
    if (domain === 'companion-owner-history' && version === 1 && !failed) {
      failed = true;
      throw Error('isolated_storage_failure');
    }
    return original(domain, version, statements);
  });
  const attempts = await Promise.allSettled([companion.ownerOf(owner), companion.ownerOf(owner)]);
  expect(attempts.map((result) => result.status)).toEqual(['rejected', 'rejected']);
  expect(await companion.ownerOf(owner)).toEqual({ ownerId: owner.ownerId });
  expect((await db.query('SELECT * FROM companion_goal_owner_backup')).rows).toEqual([]);
});

it.each([false, true])(
  'verifies persisted migration checksums after reopening (legacy=%s)',
  async (legacy) => {
    if (legacy) {
      // The previously shipped v1 statement and checksum belong to the existing database.
      await db.migrate('companion-owner-alias', 1, [
        {
          sql: `UPDATE session_aliases SET source_id=(SELECT owner_id FROM host_owner_legacy_accounts WHERE account_id=source_id) WHERE source_kind='personal-companion' AND source_id IN (SELECT account_id FROM host_owner_legacy_accounts)`
        }
      ]);
    }
    await companion.ownerOf(owner);
    expect(await repository().ownerOf(owner)).toEqual({ ownerId: owner.ownerId });
    await db.query(
      "UPDATE keeco_domain_migrations SET checksum='damaged' WHERE domain=? AND version=?",
      legacy ? ['companion-owner-alias', 2] : ['companion-owner-history', 1]
    );
    await expect(repository().ownerOf(owner)).rejects.toThrow('sqlite_migration_checksum_mismatch');
  }
);
