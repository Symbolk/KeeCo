import { readFile } from 'node:fs/promises';
import { afterEach, expect, it } from 'vitest';
import type { Pool } from 'pg';
import {
  PgTagStore,
  PgTagUsageReader,
  PgTagsAuditWriter,
  PgTagsTransactor,
  TagsService,
  type CreateCommand,
  type ListQuery,
  type TagsActor,
  type TagsAuditWriter,
  type TagsPermissionPort,
  type TagsServiceDeps
} from '@keeco/tags';
import {
  createModelsFixture,
  createAgentCatalogFixture,
  describeP21a,
  openP21aDatabase,
  type P21aDatabase
} from './helpers/p21a-pg.js';

/**
 * P21a rounds 2+3 — the global-tag PostgreSQL path against a REAL database,
 * in an exclusive throwaway schema (see helpers/p21a-pg.ts): merge-upsert
 * guards, database-adjudicated concurrent label conflicts, partial-update
 * semantics, usage aggregation with the LEGACY counting semantics (one count
 * per referencing model/agent row, exact display-label match) over available
 * and unavailable sources, transactional audit rollback, persistence across
 * pool replacement, and service close waiting for a genuinely open
 * transaction. The models/agent_catalog tables here are minimal in-schema
 * TEST FIXTURES for the aggregates — not production wiring (E01 owns the
 * real agent_catalog, unreleased in this repo).
 */

const FIXED_NOW = new Date('2026-01-01T00:00:00Z');
const ACTOR: TagsActor = { tenantId: 'tenant-1', userId: 'user-1' };
const MANAGER: TagsActor = { tenantId: 'tenant-1', userId: 'user-1' };
const allowPort: TagsPermissionPort = { authorize: async () => 'allow' };

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/**
 * Poll a condition with a wall-clock deadline. A bare setImmediate spin gives
 * a real database round-trip (connect + BEGIN + INSERT through the Docker
 * port forward) almost no time to land, so turn-counted spins are racy under
 * full-suite load; the deadline keeps the intent without the flake.
 */
const until = async (condition: () => boolean, timeoutMs = 5_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await tick();
};

const listQuery = (): ListQuery => ({
  page: 1,
  pageSize: 10,
  offset: 0,
  search: '',
  type: '',
  status: '',
  sort: 'sort_order',
  order: 'asc'
});

const createCommand = (over: Partial<CreateCommand> = {}): CreateCommand => ({
  label: { zh: 'New Tag' },
  iconKey: '',
  avatarUrl: '',
  badge: '',
  colorTheme: 'system',
  colorHex: '',
  type: 'general',
  description: { zh: '' },
  status: 'active',
  sortOrder: 0,
  ...over
});

class FailingAudit implements TagsAuditWriter {
  async record(): Promise<void> {
    throw new Error('audit write failed');
  }
}

async function auditCount(pool: Pool): Promise<number> {
  const result = await pool.query<{ n: string }>('SELECT count(*) AS n FROM tags_audit_log');
  return Number(result.rows[0]!.n);
}

async function tagRows(
  pool: Pool
): Promise<Array<{ id: string; label: { zh: string; en?: string }; badge: string }>> {
  return (await pool.query('SELECT id,label,badge FROM global_tags ORDER BY id')).rows;
}

describeP21a('global tags PostgreSQL persistence (exclusive schema)', () => {
  let db: P21aDatabase | undefined;
  afterEach(async () => {
    const closing = db;
    db = undefined;
    if (closing) await closing.close();
  });

  async function database(): Promise<P21aDatabase> {
    if (!db) {
      db = await openP21aDatabase();
      await createModelsFixture(db.pool, []);
      await db.pool.query(
        await readFile(
          new URL('../migrations/0304_localized_tag_catalog.sql', import.meta.url),
          'utf8'
        )
      );
    }
    return db;
  }

  function makeService(pool: Pool, over: Partial<TagsServiceDeps> = {}): TagsService {
    return new TagsService({
      store: new PgTagStore(pool),
      audit: new PgTagsAuditWriter(pool),
      transactor: new PgTagsTransactor(pool),
      permission: allowPort,
      usage: new PgTagUsageReader(pool),
      now: () => FIXED_NOW,
      ...over
    });
  }

  it('keeps equal names as separate entities and merges locale patches by ID', async () => {
    const { pool } = await database();
    const service = makeService(pool);
    const a = await service.create(MANAGER, createCommand({ label: { zh: '视觉', en: 'Vision' } }));
    const b = await service.create(MANAGER, createCommand({ label: { zh: '视觉', en: 'Vision' } }));
    expect(a.id).not.toBe(b.id);
    const changed = await service.update(MANAGER, a.id, {
      label: { en: 'Image' },
      description: { en: 'Details' }
    });
    expect(changed.label).toEqual({ zh: '视觉', en: 'Image' });
    expect(changed).not.toHaveProperty('labelKey');
    expect((await service.listByIds([a.id, a.id, b.id])).map((t) => t.id)).toEqual(
      expect.arrayContaining([a.id, b.id])
    );
    expect(await auditCount(pool)).toBe(3);
  });
  it('counts stable references after changing a tag label', async () => {
    const { pool } = await database();
    const service = makeService(pool);
    const tag = await service.create(MANAGER, createCommand({ label: { zh: '视觉' } }));
    await createModelsFixture(pool, [{ id: 'm1', types: [] }]);
    await createAgentCatalogFixture(pool, [{ id: 'a1', tags: [] }]);
    await pool.query("INSERT INTO asset_tag_links VALUES('model','m1',$1),('agent','a1',$1)", [
      tag.id
    ]);
    await service.update(MANAGER, tag.id, { label: { en: 'Vision' } });
    expect((await service.list(ACTOR, listQuery())).items[0]?.usageCount).toBe(2);
    expect((await new PgTagUsageReader(pool).usageByIds([tag.id])).counts.get(tag.id)).toBe(2);
  });

  it('rolls back create when the audit insert fails', async () => {
    const harness = await database();
    const failing = makeService(harness.pool, { audit: new FailingAudit() });
    await expect(
      failing.create(MANAGER, createCommand({ label: { zh: 'Rollback' } }))
    ).rejects.toThrow('audit write failed');
    expect(await tagRows(harness.pool)).toHaveLength(0);
    expect(await auditCount(harness.pool)).toBe(0);
  });

  it('keeps committed tags after the pool is closed and a new service reads them', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    const created = await service.create(
      MANAGER,
      createCommand({ label: { zh: '持久标签' }, type: 'feature' })
    );
    await service.update(MANAGER, created.id, { badge: 'PERSISTED' });
    // The production list path joins models unconditionally (guaranteed by
    // migrations/0006_model_catalog.sql) — mount the same projection the
    // other fixtures use, with one referencing row, so the reopened read
    // exercises the REAL query and proves the usage aggregate reads
    // persisted model rows through a fresh pool.
    await createModelsFixture(harness.pool, [{ id: 'm-persisted', types: [] }]);
    await harness.pool.query("INSERT INTO asset_tag_links VALUES('model','m-persisted',$1)", [
      created.id
    ]);
    await harness.pool.end();

    const reopened = await harness.reopen();
    const store = new PgTagStore(reopened);
    const page = await store.list(listQuery());
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      label: { zh: '持久标签' },
      badge: 'PERSISTED',
      type: 'feature',
      usageCount: 1
    });
    expect(page.usageUnavailable).toEqual(['agents']); // still no agent_catalog here
    expect(await auditCount(reopened)).toBe(2);
  });

  it('service close waits for an in-flight delayed PostgreSQL transaction to commit', async () => {
    const harness = await database();
    const real = new PgTagsAuditWriter(harness.pool);
    let releaseGate: (() => void) | undefined;
    const gated: TagsAuditWriter = {
      record: async (entry, tx) => {
        await new Promise<void>((resolve) => {
          releaseGate = resolve;
        });
        await real.record(entry, tx); // same transaction: commits with it
      }
    };
    const service = makeService(harness.pool, { audit: gated });

    const inFlight = service.create(MANAGER, createCommand({ label: { zh: '延迟标签' } }));
    await until(() => releaseGate !== undefined);
    expect(releaseGate).toBeDefined(); // the INSERT has run inside the open transaction

    // REAL-transaction proof: another connection cannot see the uncommitted row.
    const observer = await harness.reopen();
    const before = await observer.query<{ n: string }>('SELECT count(*) AS n FROM global_tags');
    expect(Number(before.rows[0]!.n)).toBe(0);

    service.close();
    const drained = service.drain();
    let settled = false;
    void drained.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      }
    );
    for (let turn = 0; turn < 10; turn += 1) await tick();
    expect(settled).toBe(false); // drain is waiting for the in-flight write

    releaseGate!();
    await drained;
    await expect(inFlight).resolves.toMatchObject({ label: { zh: '延迟标签' } });
    const after = await observer.query<{ n: string }>('SELECT count(*) AS n FROM global_tags');
    expect(Number(after.rows[0]!.n)).toBe(1);
    expect(await auditCount(observer)).toBe(1); // mutation AND audit committed together
    await expect(service.listByIds(['延迟标签'])).rejects.toMatchObject({
      kind: 'unavailable',
      code: 'tags_unavailable'
    });
  });
});
