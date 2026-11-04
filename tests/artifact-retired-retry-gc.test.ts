import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteArtifactMetaStore, FsBlobStore } from '@keeco/artifacts';
import { ensureTestLocalOwner } from './helpers/local-owner.js';
import { exerciseRetiredRetryGc, retiredGcSchedules } from './helpers/artifact-retired-retry-gc.js';

it.each(retiredGcSchedules)(
  'retains the original guarded retry receipt and bytes across SQLite GC: %s',
  async (schedule) => {
    const root = await mkdtemp(join(tmpdir(), 'keeco-retired-gc-'));
    const db = await SqliteDatabase.open(join(root, 'test.sqlite'));
    try {
      const owner = await ensureTestLocalOwner(db);
      const meta = new SqliteArtifactMetaStore(db);
      await meta.initialize();
      await exerciseRetiredRetryGc(
        meta,
        new SqliteArtifactMetaStore(db),
        new FsBlobStore(join(root, 'blobs')),
        owner,
        schedule
      );
    } finally {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  },
  15000
);
