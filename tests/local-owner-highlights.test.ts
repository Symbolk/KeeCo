import { SqliteCoreMemory } from '@keeco/plugins/memory';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteAccountIdentityStore } from '@keeco/identity';
import { SqliteProjects, SqliteSessionStore } from '@keeco/session';
import { SqliteHighlights } from '@keeco/highlights';
import { openTestLocalOwner } from './helpers/local-owner.js';

it.each([false, true])(
  'migrates old favorite ownership atomically and preserves evidence (foreign=%s)',
  async (foreign) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-highlight-upgrade-'));
    const path = join(root, 'owner.sqlite');
    let db = await SqliteDatabase.open(path);
    try {
      const accounts = await SqliteAccountIdentityStore.open(db, {
        sessionTtlMs: 60_000,
        rememberMeTtlMs: 60_000
      });
      const previous = await accounts.localDefault({ ip: null, userAgent: null });
      const legacyId = previous.login.principal.authentication.accountId;
      const owner = await (await openTestLocalOwner(db)).ensure();
      const sessions = new SqliteSessionStore(db, {
        bindSessionRun: async () => {
          throw new Error('execution outside migration test');
        }
      });
      await sessions.initialize();
      const projects = await SqliteProjects.open(db);
      // Stop at the real immutable v1 schema, exactly like an upgrade from that release.
      const beforeUpgrade = new Proxy(db, {
        get(target, key) {
          if (key === 'migrate')
            return async (...args: Parameters<SqliteDatabase['migrate']>) => {
              if (args[0] === 'highlights' && args[1] === 2)
                throw new Error('before-owner-upgrade');
              return target.migrate(...args);
            };
          const value = Reflect.get(target, key);
          return typeof value === 'function' ? value.bind(target) : value;
        }
      });
      await expect(SqliteHighlights.open(beforeUpgrade, projects, sessions)).rejects.toThrow(
        'before-owner-upgrade'
      );
      const id = newEntityId(),
        subject = foreign ? newEntityId() : legacyId;
      const facts = JSON.stringify({
        id,
        scope: { kind: 'personal', id: subject },
        source: {
          kind: 'memory_record',
          id: newEntityId(),
          memoryScope: { kind: 'personal', id: subject }
        },
        note: '保留原文',
        eventKey: 'historical-memory'
      });
      await db.query('INSERT INTO highlights VALUES(?,?,?,?,?)', [
        id,
        owner.tenantId,
        owner.userId,
        'historical-memory',
        facts
      ]);
      await db.query('INSERT INTO highlight_preferences VALUES(?,?,?,?)', [id, subject, 1, 1]);
      if (foreign) {
        await expect(SqliteHighlights.open(db, projects, sessions)).rejects.toThrow();
        expect((await db.query('SELECT facts FROM highlights')).rows[0]?.facts).toBe(facts);
        expect(
          (await db.query('SELECT account_id FROM highlight_preferences')).rows[0]?.account_id
        ).toBe(subject);
        expect(
          (
            await db.query(
              "SELECT name FROM sqlite_master WHERE name='host_highlight_facts_backup'"
            )
          ).rows
        ).toHaveLength(0);
      } else {
        await SqliteHighlights.open(db, projects, sessions);
        await db.close();
        db = await SqliteDatabase.open(path);
        await SqliteHighlights.open(db, projects, sessions);
        const migrated = JSON.parse(
          String((await db.query('SELECT facts FROM highlights')).rows[0]?.facts)
        );
        expect(migrated).toEqual({
          ...JSON.parse(facts),
          scope: { kind: 'personal', id: owner.ownerId },
          source: {
            ...JSON.parse(facts).source,
            memoryScope: { kind: 'personal', id: owner.ownerId }
          }
        });
        expect((await db.query('SELECT * FROM highlight_preferences')).rows).toEqual([
          { highlight_id: id, owner_id: owner.ownerId, hidden: 1, pinned: 1 }
        ]);
        expect(
          (await db.query('SELECT facts FROM host_highlight_facts_backup')).rows[0]?.facts
        ).toBe(facts);
        expect(
          (await db.query('SELECT account_id FROM host_highlight_preferences_backup')).rows[0]
            ?.account_id
        ).toBe(legacyId);
        expect((await db.query('PRAGMA foreign_key_check')).rows).toEqual([]);
      }
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  }
);

it('upgrades v2 projections and recovery copies without erasing append-only memory or changing favorite IDs', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-withdrawal-upgrade-'));
  const path = join(root, 'owner.sqlite');
  let db = await SqliteDatabase.open(path);
  try {
    const owner = await (await openTestLocalOwner(db)).ensure();
    const sessions = new SqliteSessionStore(db, {
      bindSessionRun: async () => {
        throw Error('unexpected run');
      }
    });
    await sessions.initialize();
    const projects = await SqliteProjects.open(db);
    const legacy = new Proxy(db, {
      get(target, key) {
        if (key === 'migrate')
          return async (...args: Parameters<SqliteDatabase['migrate']>) => {
            if (args[0] === 'highlights' && args[1] === 3) throw Error('stop at v2');
            return target.migrate(...args);
          };
        const value = Reflect.get(target, key);
        return typeof value === 'function' ? value.bind(target) : value;
      }
    });
    await expect(SqliteHighlights.open(legacy, projects, sessions)).rejects.toThrow('stop at v2');
    await SqliteCoreMemory.open(db, async () => []);
    const markers = new Map<string, string>();
    for (const [scenario, bodies] of Object.entries({
      appended: ['retained', 'retained plus more'],
      restored: ['withdrawn', 'replacement', 'withdrawn'],
      orphaned: []
    })) {
      const id = newEntityId(),
        sourceId = newEntityId(),
        text = bodies[0] ?? 'missing source';
      markers.set(scenario, id);
      if (bodies.length) {
        await db.query("INSERT INTO memory_records VALUES(?1,'global',?1,?2,?3)", [
          sourceId,
          bodies.length,
          JSON.stringify({ body: bodies.at(-1), deleted: false })
        ]);
        for (const [index, body] of bodies.entries())
          await db.query('INSERT INTO memory_versions VALUES(?,?,?,?)', [
            sourceId,
            index + 1,
            JSON.stringify({ body, deleted: false }),
            newEntityId()
          ]);
      }
      const facts = JSON.stringify({
        id,
        revision: 1,
        title: text,
        note: text,
        excerpt: text,
        source: { id: sourceId, kind: 'memory_record', locator: { quote: text } },
        occurrence: { revision: 1 }
      });
      await db.query('INSERT INTO highlights VALUES(?,?,?,?,?)', [
        id,
        owner.tenantId,
        owner.userId,
        id,
        facts
      ]);
      await db.query('INSERT INTO host_highlight_facts_backup VALUES(?,?)', [id, facts]);
    }
    await SqliteHighlights.open(db, projects, sessions);
    await db.close();
    db = await SqliteDatabase.open(path);
    const reopenedProjects = await SqliteProjects.open(db);
    const reopenedSessions = new SqliteSessionStore(db, {
      bindSessionRun: async () => {
        throw Error('unexpected run');
      }
    });
    await reopenedSessions.initialize();
    await SqliteHighlights.open(db, reopenedProjects, reopenedSessions);
    for (const [scenario, id] of markers) {
      const result = await db.query(
        'SELECT facts FROM highlights WHERE id=?1 UNION ALL SELECT facts FROM host_highlight_facts_backup WHERE id=?1',
        [id]
      );
      expect(result.rows).toHaveLength(2);
      for (const row of result.rows) {
        const data = JSON.parse(String(row.facts));
        expect(data).toMatchObject(
          scenario === 'appended'
            ? { id, revision: 1, excerpt: 'retained' }
            : { id, revision: 2, redacted: true, excerpt: null, note: null, occurrence: null }
        );
        if (scenario !== 'appended')
          expect(row.facts).not.toContain(scenario === 'restored' ? 'withdrawn' : 'missing source');
      }
    }
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});
