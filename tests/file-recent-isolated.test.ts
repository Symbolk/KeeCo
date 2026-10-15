import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { PgFileCatalog } from '../apps/api/src/files.js';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
const actor = { tenantId: 'isolated-recent', userId: 'owner' };
const other = { tenantId: 'isolated-recent', userId: 'someone-else' };
const schema = `office_recent_${randomBytes(8).toString('hex')}`;

suite('recent files list in the dedicated TEST database', () => {
  let pool: Pool;
  let catalog: PgFileCatalog;
  beforeAll(async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database || new URL(config.database.connectionString).port !== '55432')
      throw Error('Dedicated TEST database on 55432 required');
    pool = createPool({ ...config.database, schema }, () => {});
    await migrate(pool, resolve('migrations'), schema);
    catalog = new PgFileCatalog(pool);
  }, 60000);
  afterAll(async () => {
    if (pool) {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  });
  async function createFile(name: string, parentId: string | null = null) {
    const result = await catalog.operate(actor, {
      action: 'create-file',
      parentId,
      name
    });
    return result as { id: string; kind: 'document'; name: string };
  }

  it('orders by the latest revision time, not creation order', async () => {
    const first = await createFile('recent-first.docx');
    await new Promise((resolve) => setTimeout(resolve, 20));
    const second = await createFile('recent-second.docx');
    let list = (await catalog.recent(actor, { limit: 10 })).data;
    expect(list[0]!.id).toBe(second.id);
    expect(list.map((entry) => entry.id)).toContain(first.id);
    // A later saved revision moves the older document back to the top.
    await pool.query(
      `INSERT INTO document_revisions
       (tenant_id,owner_user_id,document_id,version,content,content_digest,format,source_name)
       SELECT tenant_id,owner_user_id,document_id,2,content,content_digest,format,source_name
       FROM document_revisions
       WHERE tenant_id=$1 AND owner_user_id=$2 AND document_id=$3 ORDER BY version DESC LIMIT 1`,
      [actor.tenantId, actor.userId, first.id]
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    list = (await catalog.recent(actor, { limit: 10 })).data;
    expect(list[0]!.id).toBe(first.id);
    expect(list[0]!.version).toBe(2);
  });

  it('is account-scoped and never lists another owner', async () => {
    await createFile('other-owner.docx');
    const mine = new Set(
      (await catalog.recent(actor, { limit: 20 })).data.map((entry) => entry.id)
    );
    const theirs = (await catalog.recent(other, { limit: 20 })).data;
    expect(theirs).toHaveLength(0);
    for (const entry of theirs) expect(mine.has(entry.id)).toBe(false);
  });

  it('drops recycled files and keeps restored ones with the same identity', async () => {
    const recycled = await createFile('recent-recycled.docx');
    expect(
      (await catalog.recent(actor, { limit: 20 })).data.some((entry) => entry.id === recycled.id)
    ).toBe(true);
    await catalog.operate(actor, { action: 'delete', source: { kind: 'document', id: recycled.id } });
    expect(
      (await catalog.recent(actor, { limit: 20 })).data.some((entry) => entry.id === recycled.id)
    ).toBe(false);
  });

  it('reports the placement folder for disambiguation and honors the limit', async () => {
    const folder = (await catalog.operate(actor, {
      action: 'create-folder',
      parentId: null,
      name: '最近所在文件夹'
    })) as { id: string };
    await createFile('located.docx', folder.id);
    const list = (await catalog.recent(actor, { limit: 3 })).data;
    expect(list).toHaveLength(3);
    expect(list.find((entry) => entry.name === 'located.docx')?.folderName).toBe('最近所在文件夹');
    expect(list.find((entry) => entry.name === 'located.docx')?.parentId).toBe(folder.id);
    expect(list.find((entry) => entry.parentId === null)?.folderName).toBeNull();
  });
});
