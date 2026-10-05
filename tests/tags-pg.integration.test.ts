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
  type Tag,
  type TagsActor,
  type TagsAuditWriter,
  type TagsPermissionPort,
  type TagsServiceDeps
} from '@keeco/tags';
import {
  createAgentCatalogFixture,
  createModelsFixture,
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
  label: 'New Tag',
  iconKey: '',
  avatarUrl: '',
  badge: '',
  colorTheme: 'system',
  colorHex: '',
  type: 'general',
  description: '',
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
): Promise<Array<{ id: string; label: string; label_key: string; badge: string }>> {
  const result = await pool.query<{
    id: string;
    label: string;
    label_key: string;
    badge: string;
  }>('SELECT id, label, label_key, badge FROM global_tags ORDER BY label_key');
  return result.rows;
}

describeP21a('global tags PostgreSQL persistence (exclusive schema)', () => {
  let db: P21aDatabase | undefined;
  afterEach(async () => {
    const closing = db;
    db = undefined;
    if (closing) await closing.close();
  });

  async function database(): Promise<P21aDatabase> {
    if (!db) db = await openP21aDatabase();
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

  it('creates once and merges same-label creates without losing detail', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    const first = await service.create(
      MANAGER,
      createCommand({
        label: 'Vision',
        iconKey: 'eye',
        badge: 'HOT',
        colorTheme: 'violet',
        colorHex: '#7C3AED',
        type: 'feature',
        description: 'vision models',
        sortOrder: 7
      })
    );
    expect(first.id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
    const merged = await service.create(
      MANAGER,
      createCommand({ label: '  vision ', badge: 'NEW', status: 'disabled' })
    );
    expect(merged.id).toBe(first.id);
    expect(merged.label).toBe('vision'); // display case follows the newest create
    expect(merged.iconKey).toBe('eye'); // empty keeps the stored value
    expect(merged.badge).toBe('NEW');
    expect(merged.colorTheme).toBe('violet');
    expect(merged.colorHex).toBe('#7C3AED');
    expect(merged.type).toBe('feature');
    expect(merged.description).toBe('vision models');
    expect(merged.status).toBe('disabled'); // status is always taken
    expect(merged.sortOrder).toBe(7); // zero keeps the stored value
    expect(await tagRows(harness.pool)).toHaveLength(1);
    expect(await auditCount(harness.pool)).toBe(2);
  });

  it('adjudicates concurrent renames onto one label with exactly one conflict', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    const alpha = await service.create(MANAGER, createCommand({ label: 'Alpha' }));
    const beta = await service.create(MANAGER, createCommand({ label: 'Beta' }));
    const outcome = await Promise.allSettled([
      service.update(MANAGER, alpha.id, { label: 'Gamma' }),
      service.update(MANAGER, beta.id, { label: 'gamma' })
    ]);
    const rejected = outcome.filter((result) => result.status === 'rejected');
    const fulfilled = outcome.filter((result) => result.status === 'fulfilled');
    expect(rejected).toHaveLength(1);
    expect(fulfilled).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      kind: 'conflict',
      code: 'tag_conflict'
    });
    // The winner is nondeterministic; the loser rolled back to its own label.
    const keys = (await tagRows(harness.pool)).map((row) => row.label_key);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe('gamma');
    expect(['alpha', 'beta']).toContain(keys[0]);
    // The failed rename left no audit row: 2 creates + 1 winning rename.
    expect(await auditCount(harness.pool)).toBe(3);
  });

  it('merges concurrent same-label creates onto one row (both commit)', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    const outcome = await Promise.allSettled([
      service.create(MANAGER, createCommand({ label: 'Vision', badge: 'A' })),
      service.create(MANAGER, createCommand({ label: 'VISION', badge: 'B' }))
    ]);
    expect(outcome.map((result) => result.status)).toEqual(['fulfilled', 'fulfilled']);
    const rows = await tagRows(harness.pool);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.label.toLowerCase()).toBe('vision');
    expect(['A', 'B']).toContain(rows[0]!.badge); // last committer wins
    expect(await auditCount(harness.pool)).toBe(2);
  });

  it('applies partial updates with unset-vs-empty semantics', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    const created = await service.create(
      MANAGER,
      createCommand({ label: 'Keep', badge: 'KEEP', description: 'kept' })
    );
    const touched = await service.update(MANAGER, created.id, { badge: 'NEW' });
    expect(touched.badge).toBe('NEW');
    expect(touched.description).toBe('kept'); // unset stays
    const cleared = await service.update(MANAGER, created.id, { description: '' });
    expect(cleared.description).toBe(''); // explicit empty clears
    expect(cleared.badge).toBe('NEW');
    const reset = await service.update(MANAGER, created.id, { colorTheme: ' ' });
    expect(reset.colorTheme).toBe('system'); // blank resets to the default
    const id = (await tagRows(harness.pool)).find((row) => row.label_key === 'keep')!.id;
    const selfRename = await service.update(MANAGER, id, { label: 'keep' });
    expect(selfRename.labelKey).toBe('keep'); // re-setting the own key is fine
    await expect(service.update(MANAGER, id, { label: ' ' })).rejects.toMatchObject({
      kind: 'invalid',
      code: 'invalid_tag_input'
    });

    await service.create(MANAGER, createCommand({ label: 'Occupied' }));
    await expect(service.update(MANAGER, id, { label: 'occupied' })).rejects.toMatchObject({
      kind: 'conflict',
      code: 'tag_conflict'
    });
  });

  it('counts usage per referencing row with exact legacy label matching', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    await service.create(MANAGER, createCommand({ label: 'Vision' }));
    await service.create(MANAGER, createCommand({ label: 'Beta' }));
    await createModelsFixture(harness.pool, [
      // One model: duplicate elements AND the label in both columns — the
      // legacy count(*) counts the MODEL once, not three array hits.
      { id: 'm1', types: ['Vision', 'Vision'], features: ['Vision'] },
      // A second referencing model counts a second time.
      { id: 'm2', types: ['Vision'] },
      // Deleted models are excluded (legacy NOT deleted).
      { id: 'm3', types: ['Vision'], deleted: true },
      // Legacy matching is EXACT: 'vision'/'beta' never match 'Vision'/'Beta'.
      { id: 'm4', types: ['vision'], features: ['beta'] },
      { id: 'm5', features: ['Beta'] }
    ]);

    const counts = (page: { items: Tag[] }): Map<string, number> =>
      new Map(page.items.map((tag) => [tag.label, tag.usageCount]));

    // Without agent_catalog (today's production schema) the list still works
    // — regression for the 42P01 from a usage term referencing a join that
    // was never added — counts are real and the missing source is disclosed.
    const storeOnly = makeService(harness.pool, { usage: null });
    const pageStore = await storeOnly.list(ACTOR, listQuery());
    expect(pageStore.usageUnavailable).toEqual(['agents']);
    expect(counts(pageStore).get('Vision')).toBe(2); // m1 (once) + m2
    expect(counts(pageStore).get('Beta')).toBe(1); // m5; m4's 'beta' never matched

    // The reader snapshot agrees, one aggregate read per source.
    const reader = new PgTagUsageReader(harness.pool);
    const snapshot = await reader.usageByLabels(['Vision', 'Beta']);
    expect(snapshot.sources).toEqual(['models']);
    expect(snapshot.unavailable).toEqual(['agents']);
    expect(snapshot.counts.get('Vision')).toBe(2);
    expect(snapshot.counts.get('Beta')).toBe(1);

    const page = await service.list(ACTOR, listQuery());
    expect(page.usageUnavailable).toEqual(['agents']);
    expect(counts(page).get('Vision')).toBe(2);

    // Once agent_catalog exists the source contributes — per agent ROW, so
    // duplicate tags in one row count once — and the marker drops.
    await createAgentCatalogFixture(harness.pool, [
      { id: 'ag1', tags: ['Vision', 'Vision', 'Beta'] },
      { id: 'ag2', tags: ['vision'] } // exact match only: no contribution
    ]);
    const combined = await service.list(ACTOR, listQuery());
    expect(combined.usageUnavailable).toBeUndefined();
    expect(counts(combined).get('Vision')).toBe(3); // 2 models + ag1 counted once
    expect(counts(combined).get('Beta')).toBe(2); // m5 + ag1
  });

  it('listByLabels returns active tags only, deduplicated case-insensitively', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    await service.create(MANAGER, createCommand({ label: 'Alpha' }));
    await service.create(MANAGER, createCommand({ label: 'Beta', status: 'disabled' }));
    const found = await service.listByLabels(['alpha', 'ALPHA', 'beta', 'ghost']);
    expect(found.map((tag) => tag.label)).toEqual(['Alpha']);
  });

  it('rolls back create when the audit insert fails', async () => {
    const harness = await database();
    const failing = makeService(harness.pool, { audit: new FailingAudit() });
    await expect(failing.create(MANAGER, createCommand({ label: 'Rollback' }))).rejects.toThrow(
      'audit write failed'
    );
    expect(await tagRows(harness.pool)).toHaveLength(0);
    expect(await auditCount(harness.pool)).toBe(0);
  });

  it('keeps committed tags after the pool is closed and a new service reads them', async () => {
    const harness = await database();
    const service = makeService(harness.pool);
    const created = await service.create(
      MANAGER,
      createCommand({ label: '持久标签', type: 'feature' })
    );
    await service.update(MANAGER, created.id, { badge: 'PERSISTED' });
    // The production list path joins models unconditionally (guaranteed by
    // migrations/0006_model_catalog.sql) — mount the same projection the
    // other fixtures use, with one referencing row, so the reopened read
    // exercises the REAL query and proves the usage aggregate reads
    // persisted model rows through a fresh pool.
    await createModelsFixture(harness.pool, [{ id: 'm-persisted', types: ['持久标签'] }]);
    await harness.pool.end();

    const reopened = await harness.reopen();
    const store = new PgTagStore(reopened);
    const page = await store.list(listQuery());
    expect(page.total).toBe(1);
    expect(page.items[0]).toMatchObject({
      label: '持久标签',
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

    const inFlight = service.create(MANAGER, createCommand({ label: '延迟标签' }));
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
    await expect(inFlight).resolves.toMatchObject({ label: '延迟标签' });
    const after = await observer.query<{ n: string }>('SELECT count(*) AS n FROM global_tags');
    expect(Number(after.rows[0]!.n)).toBe(1);
    expect(await auditCount(observer)).toBe(1); // mutation AND audit committed together
    await expect(service.listByLabels(['延迟标签'])).rejects.toMatchObject({
      kind: 'unavailable',
      code: 'tags_unavailable'
    });
  });
});
