import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { expect, it } from 'vitest';
import { isEntityId, newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage/local';
import {
  openExperienceIds,
  type ReserveExperienceId
} from '../apps/api/src/memory-library-experience-ids.js';

const entry = {
  title: 'Check the chart',
  context: 'Before sailing',
  procedure: 'Compare bearings.'
};
async function retryCreation(
  reserve: ReserveExperienceId,
  reopen: () => Promise<ReserveExperienceId>
) {
  const key = newEntityId();
  const args = ['tenant', 'owner', 'library', key, entry] as const;
  const [first, concurrent] = await Promise.all([reserve(...args), reserve(...args)]);
  expect(isEntityId(first)).toBe(true);
  expect(first).not.toBe(key);
  expect(concurrent).toBe(first);
  const retry = await reopen();
  expect(await retry(...args)).toBe(first);
  await expect(
    retry('tenant', 'owner', 'library', key, { ...entry, title: 'Changed' })
  ).rejects.toMatchObject({ code: 'experience_conflict' });
  expect(await retry('tenant', 'owner', 'another-library', key, entry)).not.toBe(first);
}

it('replays one SQLite-issued experience ID after an ambiguous write and a host restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-experience-ids-'));
  const file = join(root, 'host.sqlite');
  let db = await SqliteDatabase.open(file);
  try {
    await retryCreation(await openExperienceIds(db), async () => {
      await db.close();
      db = await SqliteDatabase.open(file);
      return openExperienceIds(db);
    });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

it.runIf(process.env.KEECO_A2A_PG_TEST_URL)(
  'replays one PostgreSQL-issued experience ID across concurrent requests and connections',
  async () => {
    const schema = 'linkeemem_' + newEntityId().replaceAll('-', '');
    const config = {
      connectionString: process.env.KEECO_A2A_PG_TEST_URL,
      options: '-c search_path=' + schema
    };
    const db = new Pool(config);
    const reopened = new Pool(config);
    try {
      await db.query('CREATE SCHEMA ' + schema);
      await db.query(await readFile('migrations/0413_linkeemem_experience_requests.sql', 'utf8'));
      await retryCreation(await openExperienceIds(db), () => openExperienceIds(reopened));
    } finally {
      await reopened.end();
      await db.query('DROP SCHEMA ' + schema + ' CASCADE');
      await db.end();
    }
  }
);
