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
test('migrates existing PostgreSQL template uses and retains owner-scoped editing contracts', async () => {
  const loaded = await loadConfig(configPath);
  if (!loaded.database) throw new Error('isolated_test_database_required');
  const schema = `office_contract_${randomBytes(8).toString('hex')}`;
  const pool = createPool({ ...loaded.database, schema }, () => {});
  const actor = { tenantId: newEntityId(), userId: newEntityId() };
  try {
    await pool.query(`CREATE SCHEMA "${schema}"`);
    await pool.query(await readFile('migrations/0339_office_templates.sql', 'utf8'));
    await pool.query(await readFile('migrations/0409_office_project_templates.sql', 'utf8'));
    await pool.query(
      await readFile('migrations/0403_office_template_editing_contract.sql', 'utf8')
    );
    const query = async (sql: string, params: readonly unknown[]) =>
      (await pool.query(sql, [...params])).rows as Record<string, unknown>[];
    const catalog = pgOfficeTemplateCatalog(query, new MemoryTemplateBlobs(), async () => [
      actor.tenantId
    ]);
    const saved = await catalog.save({
      actor,
      key: 'article',
      name: '文章',
      format: 'docx',
      kind: 'template',
      bytes: new Uint8Array([1, 2, 3]),
      manifestStatus: 'confirmed'
    });
    const source = (await catalog.resolve(actor, { templateId: saved.templateId })).source;
    const documentId = newEntityId();
    const editingContract = {
      preserveStructure: true as const,
      structureFingerprint: 'shape',
      fields: [{ blockId: 'p2', labels: ['[作者]'] }]
    };
    await catalog.recordUse(actor, documentId, { ...source, editingContract });
    await catalog.revoke(actor, saved.revisionId);
    expect((await catalog.readUse(actor, documentId))?.editingContract).toEqual(editingContract);
    expect(await catalog.readUse({ ...actor, userId: newEntityId() }, documentId)).toBeNull();
    await catalog.recordUse(actor, documentId, source);
    expect((await catalog.readUse(actor, documentId))?.editingContract).toBeUndefined();
  } finally {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
    await pool.end();
  }
});
