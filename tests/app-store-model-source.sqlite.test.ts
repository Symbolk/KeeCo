import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { expect } from 'vitest';
import { SqliteDatabase } from '@keeco/storage';
import { SqliteModelCatalogStore } from '@keeco/model-gateway';
import {
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations
} from '@keeco/plugin-platform/resources';
import { modelSourceContract } from './helpers/app-store-model-source.js';
modelSourceContract(async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-model-source-')),
    db = await SqliteDatabase.open(join(root, 'isolated.sqlite'));
  const store = new SqliteModelCatalogStore(db);
  await store.initialize();
  return {
    store,
    catalog: await SqliteAppStoreCatalog.open(db),
    installations: await SqliteAppStoreInstallations.open(db),
    async failWrite(on) {
      await db.query('DROP TRIGGER IF EXISTS fail_model_source_write');
      if (on)
        await db.query(
          "CREATE TRIGGER fail_model_source_write BEFORE INSERT ON model_source_evidence WHEN NEW.kind='route' BEGIN SELECT RAISE(ABORT,'isolated_source_failure'); END"
        );
    },
    async failPublication(on) {
      await db.query('DROP TRIGGER IF EXISTS fail_model_publication');
      if (on)
        await db.query(
          "CREATE TRIGGER fail_model_publication BEFORE INSERT ON plugin_resource_publication_admissions BEGIN SELECT RAISE(ABORT,'isolated_publication_failure'); END"
        );
    },
    async immutable() {
      for (const table of ['model_source_evidence', 'model_descriptor_revisions']) {
        await expect(db.query(`UPDATE ${table} SET body=body`)).rejects.toThrow();
        await expect(db.query(`DELETE FROM ${table}`)).rejects.toThrow();
      }
    },
    async close() {
      await db.close();
      await rm(root, { recursive: true, force: true });
    }
  };
});
