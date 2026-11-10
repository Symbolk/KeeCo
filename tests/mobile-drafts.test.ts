import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';

import {
  createMobileDrafts,
  mobileDraftLabel,
  type MobileDraft,
  type MobileDraftGuard,
  type MobileDraftStore
} from '../apps/mobile/src/index.js';
import { MobileDraftSqliteStore } from '../apps/mobile/host/drafts-sqlite.js';
import { MobileSqliteDriver } from '../apps/mobile/host/sqlite-driver.js';
import { NodeSqliteBinding } from './helpers/mobile-sqlite-binding.js';

/**
 * M1 local drafts (A05 host side).
 *
 * The engine assertions pin the versioning and bounds; the SQLite assertions
 * pin that a restart reads rows back exactly and that the compare-and-swap
 * guard is enforced by the statement, not by a prior read in this process.
 * Sources only — nothing here runs during development.
 */

class MemoryStore implements MobileDraftStore {
  readonly rows = new Map<string, MobileDraft>();

  async list(): Promise<readonly MobileDraft[]> {
    return [...this.rows.values()]
      .sort(
        (left, right) => right.updatedAt - left.updatedAt || left.target.localeCompare(right.target)
      )
      .map((draft) => ({ ...draft }));
  }

  async read(target: string): Promise<MobileDraft | null> {
    const row = this.rows.get(target);
    return row === undefined ? null : { ...row };
  }

  async put(
    draft: MobileDraft,
    guard: MobileDraftGuard
  ): Promise<'created' | 'updated' | 'conflict'> {
    const existing = this.rows.get(draft.target);
    if (guard.kind === 'create-only' && existing !== undefined) return 'conflict';
    if (guard.kind === 'version' && existing?.version !== guard.version) return 'conflict';
    this.rows.set(draft.target, { ...draft });
    return existing === undefined ? 'created' : 'updated';
  }

  async remove(target: string): Promise<void> {
    this.rows.delete(target);
  }

  async prune(before: number): Promise<number> {
    let removed = 0;
    for (const [target, draft] of [...this.rows.entries()]) {
      if (draft.updatedAt < before) {
        this.rows.delete(target);
        removed += 1;
      }
    }
    return removed;
  }
}

const clock = (start = 1000) => {
  let current = start;
  return {
    now: () => current,
    advance(ms: number) {
      current += ms;
    }
  };
};

function engine(store: MobileDraftStore, start = 1000) {
  const time = clock(start);
  return {
    time,
    drafts: createMobileDrafts({ store, now: time.now })
  };
}

describe('data: M1 mobile drafts engine', () => {
  it('creates version 1 and replaces with an incremented version', async () => {
    const { drafts, time } = engine(new MemoryStore());
    const created = await drafts.save({ target: 'session:1', body: '第一稿' });
    expect(created.ok && created.draft.version).toBe(1);
    expect(created.ok && created.draft.createdAt).toBe(1000);
    time.advance(50);
    const replaced = await drafts.save({
      target: 'session:1',
      body: '第二稿',
      expectedVersion: 1
    });
    expect(replaced.ok && replaced.draft.version).toBe(2);
    expect(replaced.ok && replaced.draft.createdAt).toBe(1000);
    expect(replaced.ok && replaced.draft.updatedAt).toBe(1050);
  });

  it('a stale version is a conflict with the current version, never an overwrite', async () => {
    const store = new MemoryStore();
    const { drafts } = engine(store);
    await drafts.save({ target: 'session:1', body: 'a' });
    await drafts.save({ target: 'session:1', body: 'b', expectedVersion: 1 });
    const stale = await drafts.save({ target: 'session:1', body: 'c', expectedVersion: 1 });
    expect(stale).toMatchObject({ ok: false, reason: 'mobile_draft_conflict', currentVersion: 2 });
    expect((await store.read('session:1'))?.body).toBe('b');
  });

  it('null expects a missing draft and conflicts when one exists', async () => {
    const { drafts } = engine(new MemoryStore());
    expect((await drafts.save({ target: 'x', body: 'a', expectedVersion: null })).ok).toBe(true);
    expect(await drafts.save({ target: 'x', body: 'b', expectedVersion: null })).toMatchObject({
      ok: false,
      reason: 'mobile_draft_conflict',
      currentVersion: 1
    });
    expect(await drafts.save({ target: 'y', body: 'a', expectedVersion: 3 })).toMatchObject({
      ok: false,
      reason: 'mobile_draft_conflict'
    });
  });

  it('omitting the version overwrites unconditionally', async () => {
    const { drafts } = engine(new MemoryStore());
    await drafts.save({ target: 'x', body: 'a' });
    const next = await drafts.save({ target: 'x', body: 'b' });
    expect(next.ok && next.draft.version).toBe(2);
  });

  it('refuses an empty body instead of storing a blank draft', async () => {
    const { drafts } = engine(new MemoryStore());
    expect(await drafts.save({ target: 'x', body: '' })).toMatchObject({
      ok: false,
      reason: 'mobile_draft_empty'
    });
  });

  it('bounds one body and the number of targets', async () => {
    const store = new MemoryStore();
    const time = clock();
    const drafts = createMobileDrafts({ store, now: time.now, maxBodyBytes: 4, maxDrafts: 2 });
    expect(await drafts.save({ target: 'a', body: '五字节' })).toMatchObject({
      ok: false,
      reason: 'mobile_draft_too_large'
    });
    expect((await drafts.save({ target: 'a', body: 'abc' })).ok).toBe(true);
    expect((await drafts.save({ target: 'b', body: 'abc' })).ok).toBe(true);
    expect(await drafts.save({ target: 'c', body: 'abc' })).toMatchObject({
      ok: false,
      reason: 'mobile_drafts_full'
    });
    // Replacing an existing target is not blocked by the cap.
    expect((await drafts.save({ target: 'a', body: 'abcd' })).ok).toBe(true);
  });

  it('clear is idempotent and reports whether something was removed', async () => {
    const { drafts } = engine(new MemoryStore());
    expect(await drafts.clear('missing')).toBe(false);
    await drafts.save({ target: 'x', body: 'a' });
    expect(await drafts.clear('x')).toBe(true);
    expect(await drafts.read('x')).toBeNull();
  });

  it('prunes only drafts older than the retention window', async () => {
    const store = new MemoryStore();
    const time = clock();
    const drafts = createMobileDrafts({ store, now: time.now, retentionMs: 100 });
    await drafts.save({ target: 'old', body: 'a' });
    time.advance(60);
    await drafts.save({ target: 'new', body: 'b' });
    time.advance(60);
    expect(await drafts.prune()).toBe(1);
    expect((await drafts.list()).map((draft) => draft.target)).toEqual(['new']);
  });

  it('never labels a draft as sent', () => {
    expect(
      mobileDraftLabel({ target: 'x', body: 'a', createdAt: 0, updatedAt: 0, version: 1 })
    ).toEqual({ label: '草稿（未提交）', tone: 'pending' });
  });
});

async function openStore(): Promise<{
  store: MobileDraftSqliteStore;
  reopen: () => Promise<MobileDraftSqliteStore>;
  cleanup: () => Promise<void>;
}> {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-mobile-drafts-'));
  const path = join(directory, 'keeco.sqlite3');
  let database = new DatabaseSync(path);
  let driver = MobileSqliteDriver.open(new NodeSqliteBinding(path, database));
  const store = await MobileDraftSqliteStore.open(driver);
  return {
    store,
    async reopen() {
      await driver.close();
      database = new DatabaseSync(path);
      driver = MobileSqliteDriver.open(new NodeSqliteBinding(path, database));
      return MobileDraftSqliteStore.open(driver);
    },
    async cleanup() {
      try {
        await driver.close();
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
    }
  };
}

describe('data: mobile drafts sqlite store', () => {
  it('survives a restart with body, timestamps and version intact', async () => {
    const handle = await openStore();
    try {
      const drafts = createMobileDrafts({ store: handle.store, now: () => 7000 });
      expect((await drafts.save({ target: 'session:9', body: '草稿内容' })).ok).toBe(true);
      const reopened = createMobileDrafts({ store: await handle.reopen(), now: () => 9000 });
      expect(await reopened.read('session:9')).toEqual({
        target: 'session:9',
        body: '草稿内容',
        createdAt: 7000,
        updatedAt: 7000,
        version: 1
      });
    } finally {
      await handle.cleanup();
    }
  });

  it('enforces the version guard in SQL, not in a prior read', async () => {
    const handle = await openStore();
    try {
      const drafts = createMobileDrafts({ store: handle.store, now: () => 7000 });
      await drafts.save({ target: 'session:9', body: 'a' });
      const reopened = await handle.reopen();
      // A second writer advanced the row after this engine's read.
      const concurrent = createMobileDrafts({ store: reopened, now: () => 7100 });
      await concurrent.save({ target: 'session:9', body: 'b', expectedVersion: 1 });
      expect(
        await reopened.put(
          {
            target: 'session:9',
            body: 'c',
            createdAt: 7000,
            updatedAt: 7200,
            version: 2
          },
          { kind: 'version', version: 1 }
        )
      ).toBe('conflict');
      expect((await reopened.read('session:9'))?.body).toBe('b');
    } finally {
      await handle.cleanup();
    }
  });

  it('a duplicate create fails the guard instead of overwriting', async () => {
    const handle = await openStore();
    try {
      const drafts = createMobileDrafts({ store: handle.store, now: () => 7000 });
      await drafts.save({ target: 'session:9', body: 'first' });
      expect(
        await handle.store.put(
          { target: 'session:9', body: 'second', createdAt: 1, updatedAt: 1, version: 1 },
          { kind: 'create-only' }
        )
      ).toBe('conflict');
      expect((await handle.store.read('session:9'))?.body).toBe('first');
    } finally {
      await handle.cleanup();
    }
  });

  it('prunes by updated_at and returns the removed count', async () => {
    const handle = await openStore();
    try {
      const drafts = createMobileDrafts({ store: handle.store, now: () => 1000 });
      await drafts.save({ target: 'old', body: 'a' });
      const later = createMobileDrafts({ store: handle.store, now: () => 5000 });
      await later.save({ target: 'new', body: 'b' });
      expect(await handle.store.prune(2000)).toBe(1);
      expect((await handle.store.list()).map((draft) => draft.target)).toEqual(['new']);
    } finally {
      await handle.cleanup();
    }
  });
});
