import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { deferred } from './helpers/resource-deferred.js';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { beforeAll, afterAll, describe, it, expect } from 'vitest';
import { SqliteDatabase, createPool } from '@keeco/storage';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import {
  MemoryBudgetReservations,
  PgBudgetReservations,
  SqliteBudgetReservations,
  type BudgetReservationStore
} from '@keeco/quota';
import {
  ArtifactService,
  FsBlobStore,
  InMemoryArtifactMetaStore,
  PgArtifactMetaStore,
  SqliteArtifactMetaStore,
  type ArtifactMetaStore
} from '@keeco/artifacts';

for (const backend of ['memory', 'sqlite', 'pg'] as const)
  describe(backend + ' resource contracts (isolated)', () => {
    let directory: string, sqlite: SqliteDatabase | undefined;
    let pool: ReturnType<typeof createPool> | undefined,
      secondPool: ReturnType<typeof createPool> | undefined,
      admin: ReturnType<typeof createPool> | undefined;
    let schema: string,
      meta: ArtifactMetaStore,
      otherMeta: ArtifactMetaStore,
      budget: BudgetReservationStore,
      otherBudget: BudgetReservationStore;
    beforeAll(async () => {
      directory = await mkdtemp(join(tmpdir(), 'keeco-resource-contract-'));
      if (backend === 'memory') {
        meta = otherMeta = new InMemoryArtifactMetaStore();
        budget = otherBudget = new MemoryBudgetReservations();
      } else if (backend === 'sqlite') {
        sqlite = await SqliteDatabase.open(join(directory, 'authority.db'));
        const artifacts = new SqliteArtifactMetaStore(sqlite);
        await artifacts.initialize();
        const reservations = new SqliteBudgetReservations(sqlite);
        await reservations.initialize();
        meta = artifacts;
        otherMeta = new SqliteArtifactMetaStore(sqlite);
        budget = reservations;
        otherBudget = new SqliteBudgetReservations(sqlite);
      } else {
        const config = await loadConfig(resolve('.local/test-database.yaml'));
        if (!config.database) throw new Error('Dedicated test database required');
        schema = 'resource_' + newEntityId().replaceAll('-', '');
        admin = createPool({ ...config.database, maxConnections: 2 }, () => {});
        await admin.query('CREATE SCHEMA "' + schema + '"');
        pool = createPool({ ...config.database, schema, maxConnections: 3 }, () => {});
        secondPool = createPool({ ...config.database, schema, maxConnections: 3 }, () => {});
        for (const file of ['0014_artifacts.sql', '0244_resource_budget_reservations.sql'])
          await pool.query(await readFile(resolve('migrations', file), 'utf8'));
        meta = new PgArtifactMetaStore(pool);
        otherMeta = new PgArtifactMetaStore(secondPool);
        budget = new PgBudgetReservations(pool);
        otherBudget = new PgBudgetReservations(secondPool);
      }
    });
    afterAll(async () => {
      await sqlite?.close();
      await pool?.end();
      await secondPool?.end();
      if (admin) {
        try {
          if (schema) await admin.query('DROP SCHEMA IF EXISTS "' + schema + '" CASCADE');
        } finally {
          await admin.end();
        }
      }
      if (directory) await rm(directory, { recursive: true, force: true });
    });
    it('reserves atomically across independent clients, settles idempotently and retains unknown usage', async () => {
      const tenantId = newEntityId(),
        bucket = 'provider:' + newEntityId();
      const reserve = (amount: number, store = budget) =>
        store.reserve({ id: newEntityId(), tenantId, bucket, limit: 100, amount, windowMs: 60000 });
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, index) => reserve(30, index % 2 ? otherBudget : budget))
      );
      expect(results.filter(Boolean)).toHaveLength(3);
      const id = newEntityId(),
        another = {
          id,
          tenantId,
          bucket: bucket + ':settle',
          limit: 100,
          amount: 90,
          windowMs: 60000
        };
      expect(await budget.reserve(another)).toBe(true);
      expect(await otherBudget.reserve(another)).toBe(true);
      await expect(otherBudget.reserve({ ...another, amount: 1 })).rejects.toThrow('conflict');
      await budget.settle(id, 20);
      await otherBudget.settle(id, 20);
      await expect(budget.settle(id, 0)).rejects.toThrow();
      expect(await otherBudget.reserve({ ...another, id: newEntityId(), amount: 80 })).toBe(true);
      expect(await budget.reserve({ ...another, id: newEntityId(), amount: 1 })).toBe(false);
      const unknown = { ...another, id: newEntityId(), bucket: bucket + ':unknown' };
      await budget.reserve(unknown);
      await budget.settle(unknown.id, null);
      expect(await otherBudget.reserve({ ...unknown, id: newEntityId(), amount: 11 })).toBe(false);
    });
    it('deduplicates safely across owners and protects live bytes during deletion and collection', async () => {
      const blobs = new FsBlobStore(join(directory, 'attachments'));
      const a = new ArtifactService(meta, blobs),
        b = new ArtifactService(otherMeta, blobs);
      const tenantId = newEntityId(),
        createdBy = newEntityId();
      const put = (service: ArtifactService) =>
        service.put({
          tenantId,
          createdBy,
          name: 'same',
          mediaType: 'text/plain',
          content: (async function* () {
            yield Buffer.from('durable bytes');
          })()
        });
      const first = await put(a),
        second = await put(b);
      expect(first.record.blobKey).toBe(second.record.blobKey);
      const [third] = await Promise.all([
        put(b),
        a.remove(tenantId, first.record.id),
        a.collectGarbage()
      ]);
      await b.remove(tenantId, second.record.id);
      let text = '';
      for await (const chunk of (await b.open(tenantId, third.record.id)).stream)
        text += Buffer.from(chunk).toString();
      expect(text).toBe('durable bytes');
      await a.remove(tenantId, third.record.id);
      expect((await put(b)).record.blobKey).not.toBe(third.record.blobKey);
      await a.close();
      await b.close();
    });
    it('fences a collector while committed bytes await the publication receipt', async () => {
      const blobs = new FsBlobStore(join(directory, 'publication-barrier'));
      const first = new ArtifactService(meta, blobs),
        second = new ArtifactService(otherMeta, blobs);
      const entered = deferred<void>(),
        finish = deferred<void>();
      const commit = blobs.commit.bind(blobs);
      blobs.commit = async (...args) => {
        const key = await commit(...args);
        entered.resolve();
        await finish.promise;
        return key;
      };
      const tenantId = newEntityId();
      const upload = first.put({
        tenantId,
        createdBy: newEntityId(),
        name: 'barrier',
        mediaType: 'text/plain',
        content: (async function* () {
          yield Buffer.from('published');
        })()
      });
      await entered.promise;
      let completed = false;
      const gc = second.collectGarbage().then(() => {
        completed = true;
      });
      try {
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(completed).toBe(false);
        finish.resolve();
        const result = await upload;
        await gc;
        let bytes = '';
        for await (const chunk of (await second.open(tenantId, result.record.id)).stream)
          bytes += Buffer.from(chunk).toString();
        expect(bytes).toBe('published');
      } finally {
        finish.resolve();
        await Promise.allSettled([upload, gc]);
        await first.close();
        await second.close();
      }
    });
    it('keeps failed physical deletions charged until cleanup succeeds', async () => {
      const blobs = new FsBlobStore(join(directory, 'failed-delete'));
      const service = new ArtifactService(meta, blobs);
      const tenantId = newEntityId(),
        createdBy = newEntityId();
      const { record } = await service.put({
        tenantId,
        createdBy,
        name: 'held',
        mediaType: 'text/plain',
        content: (async function* () {
          yield Buffer.from('still on disk');
        })()
      });
      const remove = blobs.deleteBlob.bind(blobs);
      blobs.deleteBlob = async () => {
        throw new Error('disk unavailable');
      };
      await expect(service.remove(tenantId, record.id)).rejects.toThrow('disk unavailable');
      expect((await meta.storageUsage({ tenantId, createdBy })).bytes).toBe(13);
      blobs.deleteBlob = remove;
      await service.remove(tenantId, record.id);
      expect((await meta.storageUsage({ tenantId, createdBy })).bytes).toBe(0);
      await service.close();
    });
    it('correlates crash holds and conservatively confirms recovery before expiry', async () => {
      const store = budget as
        MemoryBudgetReservations | PgBudgetReservations | SqliteBudgetReservations;
      const id = newEntityId(),
        requestId = newEntityId(),
        tenantId = newEntityId();
      const input = {
        id,
        requestId,
        tenantId,
        bucket: 'recovery',
        amount: 10,
        limit: 10,
        windowMs: 10
      };
      await store.reserve(input);
      await store.settle(id, null);
      await new Promise((resolve) => setTimeout(resolve, 30));
      await store.collectExpired();
      expect(await store.pending()).toContainEqual(expect.objectContaining({ id, requestId }));
      expect(await store.reserve({ ...input, id: newEntityId() })).toBe(false);
      await store.confirmEnded(id);
      await store.confirmEnded(id);
      expect((await store.pending()).some((row) => row.id === id)).toBe(false);
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(await store.collectExpired()).toBeGreaterThanOrEqual(1);
      expect(await store.reserve({ ...input, id: newEntityId() })).toBe(true);
    });
  });

describe('SQLite owner', () => {
  it('enforces one owner, rolls back atomically and persists across restart', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'keeco-sqlite-owner-'));
    let db: SqliteDatabase | undefined;
    try {
      const file = join(dir, 'authority.db');
      db = await SqliteDatabase.open(file);
      await expect(SqliteDatabase.open(file)).rejects.toThrow(/locked/);
      await db.query('CREATE TABLE facts (id TEXT PRIMARY KEY, value TEXT NOT NULL)');
      await expect(
        db.transaction([
          { sql: 'INSERT INTO facts VALUES (?,?)', params: [newEntityId(), 'rollback'] },
          { sql: 'INSERT INTO missing VALUES (1)' }
        ])
      ).rejects.toThrow();
      expect((await db.query('SELECT * FROM facts')).rows).toEqual([]);
      const id = newEntityId();
      await db.query('INSERT INTO facts VALUES (?,?)', [id, 'persisted']);
      await db.close();
      db = await SqliteDatabase.open(file);
      expect((await db.query('SELECT value FROM facts WHERE id=?', [id])).rows[0]?.value).toBe(
        'persisted'
      );
      expect((await db.query('PRAGMA journal_mode')).rows[0]?.journal_mode).toBe('wal');
      expect((await db.query('PRAGMA foreign_keys')).rows[0]?.foreign_keys).toBe(1);
    } finally {
      await db?.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});
