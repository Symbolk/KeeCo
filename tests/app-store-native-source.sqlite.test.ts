import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { SqliteAppStoreCatalog, descriptionDigest } from '../packages/app-store/dist/index.js';

it('reserves one durable source projection and exact revision under concurrent initialization', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-native-source-'));
  let db = await SqliteDatabase.open(join(root, 'store.sqlite'));
  try {
    let catalog = await SqliteAppStoreCatalog.open(db);
    const owner = { kind: 'local-owner' as const, id: newEntityId() };
    const input = {
      sourceIdentity: 'keeco.native-descriptions',
      sourceKey: 'agenda',
      revision: '1',
      predecessor: null,
      item: {
        kind: 'system-app' as const,
        name: '日程',
        summary: '',
        publisherName: 'KeeCo',
        visibility: 'owner' as const
      },
      version: {
        label: '1',
        artifactDigest: descriptionDigest('exact description bytes'),
        manifest: {
          schemaVersion: 1 as const,
          hosts: ['desktop' as const],
          capabilities: [],
          permissions: []
        }
      },
      artifact: 'exact description bytes'
    };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => catalog.reserveSource(owner, input))
    );
    expect(new Set(results.map((r) => r.item.id)).size).toBe(1);
    expect(new Set(results.map((r) => r.version.id)).size).toBe(1);
    expect(await catalog.hasNativeProvenance(owner, results[0]!.item.id)).toBe(true);
    await db.close();
    db = await SqliteDatabase.open(join(root, 'store.sqlite'));
    catalog = await SqliteAppStoreCatalog.open(db);
    expect(await catalog.reserveSource(owner, input)).toEqual(results[0]);
    const source = await catalog.getSource(owner, results[0]!.item.id, results[0]!.version.id);
    expect(
      await catalog.findSource(owner, input.sourceIdentity, input.sourceKey, input.revision)
    ).toEqual({ item: results[0]!.item, source });
    expect(
      await catalog.findSource(owner, input.sourceIdentity, input.sourceKey, 'absent')
    ).toEqual({ item: results[0]!.item, source: null });
    const other = { ...owner, id: newEntityId() };
    expect(
      await catalog.findSource(other, input.sourceIdentity, input.sourceKey, input.revision)
    ).toBeNull();
    await db.query('UPDATE plugin_resource_items SET owner_id=? WHERE id=?', [
      other.id,
      results[0]!.item.id
    ]);
    await expect(
      catalog.findSource(owner, input.sourceIdentity, input.sourceKey, input.revision)
    ).rejects.toMatchObject({ code: 'app_store_source_drift' });
  } finally {
    await db.close();
    await rm(root, { recursive: true, force: true });
  }
});

import { SqliteAppStoreInstallations } from '../packages/app-store/dist/index.js';
import { nativeSourceContract } from './helpers/app-store-native-source.js';
import { nativeAppStoreDescriptions } from '../packages/plugins/dist/composition/app-store-native-definitions.js';
nativeSourceContract(async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-native-contract-'));
  const database = await SqliteDatabase.open(join(root, 'store.sqlite'));
  try {
    return {
      catalog: await SqliteAppStoreCatalog.open(database),
      peer: await SqliteAppStoreCatalog.open(database),
      installations: await SqliteAppStoreInstallations.open(database),
      sql: (sql: string) => database.query(sql),
      async allowCorruption() {
        await database.query('DROP TRIGGER store_version_content_immutable');
        await database.query('DROP TRIGGER store_source_revision_immutable');
      },
      async close() {
        await database.close();
        await rm(root, { recursive: true, force: true });
      }
    };
  } catch (error) {
    await database.close();
    await rm(root, { recursive: true, force: true });
    throw error;
  }
});
it('rolls back item, head and version if a source mapping insert fails inside the SQLite batch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-native-rollback-'));
  const database = await SqliteDatabase.open(join(root, 'store.sqlite'));
  try {
    const catalog = await SqliteAppStoreCatalog.open(database),
      owner = { kind: 'local-owner' as const, id: newEntityId() };
    await database.query(
      "CREATE TRIGGER fail_source BEFORE INSERT ON plugin_resource_source_revisions BEGIN SELECT RAISE(ABORT,'isolated_failure'); END"
    );
    await expect(catalog.reserveSource(owner, nativeAppStoreDescriptions()[0]!)).rejects.toThrow();
    for (const table of [
      'plugin_resource_items',
      'plugin_resource_item_heads',
      'plugin_resource_versions',
      'plugin_resource_source_items',
      'plugin_resource_source_revisions'
    ])
      expect((await database.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    await database.query('DROP TRIGGER fail_source');
    expect(
      (await catalog.reserveSource(owner, nativeAppStoreDescriptions()[0]!)).item.id
    ).toBeTruthy();
  } finally {
    await database.close();
    await rm(root, { recursive: true, force: true });
  }
});
