import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { createPool } from '@keeco/storage';
import {
  MemoryTemplateBlobs,
  pgOfficeTemplateCatalog
} from '../../packages/plugins/src/builtin/office/template-catalog.js';

const configPath = process.env['OFFICE_TEST_DATABASE_CONFIG'] ?? '.local/test-database.yaml';
const test = existsSync(configPath) ? it : it.skip;

test('stores a personal brand kit in PostgreSQL', async () => {
  const loaded = await loadConfig(configPath);
  if (!loaded.database) throw new Error('isolated_test_database_required');
  const schema = `office_brands_${randomBytes(8).toString('hex')}`;
  const pool = createPool({ ...loaded.database, schema }, () => {});
  const person = { tenantId: newEntityId(), userId: newEntityId() };
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    await pool.query(await readFile('migrations/0341_office_brand_kits.sql', 'utf8'));
    const catalog = pgOfficeTemplateCatalog(
      async (sql, params) =>
        (await pool.query(sql, params as never[])).rows as Record<string, unknown>[],
      new MemoryTemplateBlobs(),
      async (actor) => [actor.tenantId]
    );
    const saved = await catalog.saveBrand({
      actor: person,
      key: 'keeco',
      name: 'KeeCo',
      colors: { accent: '#112233' },
      fonts: { majorLatin: 'Arial' }
    });
    expect((await catalog.resolveBrand(person, saved.brandId)).kit.fonts.majorLatin).toBe('Arial');
    await catalog.revokeBrand(person, saved.brandId);
    await expect(catalog.resolveBrand(person, saved.brandId)).rejects.toMatchObject({
      code: 'not_found'
    });
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await pool.end();
  }
});

test('stores a personal template revision in PostgreSQL and refuses it after revoke', async () => {
  const loaded = await loadConfig(configPath);
  if (!loaded.database) throw new Error('isolated_test_database_required');
  const schema = `office_templates_${randomBytes(8).toString('hex')}`;
  const pool = createPool({ ...loaded.database, schema }, () => {});
  const person = { tenantId: newEntityId(), userId: newEntityId() };
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    await pool.query(await readFile('migrations/0339_office_templates.sql', 'utf8'));
    await pool.query(await readFile('migrations/0409_office_project_templates.sql', 'utf8'));
    const catalog = pgOfficeTemplateCatalog(
      async (sql, params) =>
        (await pool.query(sql, params as never[])).rows as Record<string, unknown>[],
      new MemoryTemplateBlobs(),
      async (actor) => [actor.tenantId]
    );
    const saved = await catalog.save({
      actor: person,
      key: 'weekly',
      name: '周报',
      format: 'pptx',
      kind: 'template',
      bytes: new Uint8Array([1, 2, 3, 4]),
      manifestStatus: 'confirmed'
    });
    const a = catalog.forProject(newEntityId());
    const b = catalog.forProject(newEntityId());
    const privateRow = await a.save({
      actor: person,
      key: 'internal',
      name: '内部',
      format: 'docx',
      kind: 'template',
      bytes: new Uint8Array([7])
    });
    expect((await a.list(person, {})).map((item) => item.templateId)).toEqual([
      privateRow.templateId
    ]);
    expect(await b.list(person, {})).toEqual([]);
    await expect(catalog.resolve(person, privateRow)).rejects.toMatchObject({ code: 'not_found' });
    await expect(b.resolve(person, privateRow)).rejects.toMatchObject({ code: 'not_found' });
    await expect(
      catalog.resolve({ ...person, userId: newEntityId() }, saved)
    ).rejects.toMatchObject({ code: 'not_found' });
    const resolved = await catalog.resolve(person, { templateId: saved.templateId });
    expect(resolved.bytes).toEqual(new Uint8Array([1, 2, 3, 4]));
    await catalog.revoke(person, saved.revisionId);
    await expect(catalog.resolve(person, { templateId: saved.templateId })).rejects.toMatchObject({
      code: 'not_found'
    });
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await pool.end();
  }
});

test('commits PostgreSQL metadata and receipts on one acquired connection and rolls back interruption', async () => {
  const loaded = await loadConfig(configPath);
  if (!loaded.database) throw new Error('isolated_test_database_required');
  const schema = `office_receipts_${randomBytes(8).toString('hex')}`;
  const pool = createPool({ ...loaded.database, schema }, () => {});
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    for (const file of [
      '0339_office_templates.sql',
      '0341_office_brand_kits.sql',
      '0373_office_template_receipts.sql',
      '0409_office_project_templates.sql'
    ])
      await pool.query(await readFile(`migrations/${file}`, 'utf8'));
    const query = async (sql: string, params: readonly unknown[]) =>
      (await pool.query(sql, [...params])).rows as Record<string, unknown>[];
    const blobs = new MemoryTemplateBlobs();
    const noTransaction = pgOfficeTemplateCatalog(query, blobs, async () => [actor.tenantId]);
    const request = { actor, key: 'receipt', digest: 'original', assertCommit: async () => {} };
    await expect(noTransaction.mutate(request, async () => ({}))).rejects.toMatchObject({
      code: 'unavailable'
    });
    const catalog = pgOfficeTemplateCatalog(
      query,
      blobs,
      async () => [actor.tenantId],
      undefined,
      async (action) => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const value = await action(
            async (sql, params) =>
              (await client.query(sql, [...params])).rows as Record<string, unknown>[]
          );
          await client.query('COMMIT');
          return value;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally {
          client.release();
        }
      }
    );
    let live = true;
    const guarded = {
      ...request,
      assertCommit: async () => {
        if (!live) throw new Error('cancelled');
      }
    };
    const save = (
      scope: Parameters<typeof catalog.mutate>[1] extends (value: infer T) => Promise<unknown>
        ? T
        : never
    ) => scope.saveBrand({ actor, key: 'brand', name: '原品牌', colors: { accent: '#112233' } });
    await expect(
      catalog.mutate(guarded, async (scope) => {
        const value = await save(scope);
        live = false;
        return value;
      })
    ).rejects.toThrow('cancelled');
    expect((await pool.query('SELECT * FROM office_brand_kits')).rows).toHaveLength(0);
    expect((await pool.query('SELECT * FROM office_template_receipts')).rows).toHaveLength(0);
    live = true;
    const saved = await catalog.mutate(guarded, save);
    expect(await catalog.mutate(guarded, save)).toEqual(saved);
    await expect(catalog.mutate({ ...guarded, digest: 'different' }, save)).rejects.toMatchObject({
      code: 'idempotency_conflict'
    });
    expect((await pool.query('SELECT * FROM office_brand_kits')).rows).toHaveLength(1);
    expect((await pool.query('SELECT * FROM office_template_receipts')).rows).toHaveLength(1);
    live = false;
    await expect(catalog.mutate(guarded, save)).rejects.toThrow('cancelled');
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await pool.end();
  }
});
