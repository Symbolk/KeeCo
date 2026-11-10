import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { PgAppStoreCatalog } from '../packages/app-store/dist/index.js';
import { nativeAppStoreDescriptions } from '../packages/plugins/dist/composition/app-store-native-definitions.js';
import { isolatedAppStorePg } from './helpers/app-store-pg.js';
import { nativeSourceContract } from './helpers/app-store-native-source.js';
nativeSourceContract(async () => {
  const f = await isolatedAppStorePg();
  try {
    return {
      catalog: f.catalog,
      peer: new PgAppStoreCatalog(f.peer),
      installations: f.store,
      sql: (sql: string) => f.pool.query(sql),
      async allowCorruption() {
        await f.pool.query('ALTER TABLE store_versions DISABLE TRIGGER store_version_guard');
        await f.pool.query(
          'ALTER TABLE store_source_revisions DISABLE TRIGGER store_source_revision_immutable'
        );
      },
      close: () => f.close()
    };
  } catch (error) {
    await f.close();
    throw error;
  }
});
it('rolls back all source entities on a real PostgreSQL constraint failure', async () => {
  const f = await isolatedAppStorePg();
  try {
    const owner = { kind: 'account' as const, id: newEntityId() };
    await f.pool.query(
      "ALTER TABLE store_source_revisions ADD CONSTRAINT isolated_failure CHECK(source_revision='not-a-release')"
    );
    await expect(
      f.catalog.reserveSource(owner, nativeAppStoreDescriptions()[0]!)
    ).rejects.toThrow();
    for (const table of [
      'store_items',
      'store_item_heads',
      'store_versions',
      'store_source_items',
      'store_source_revisions'
    ])
      expect((await f.pool.query(`SELECT * FROM ${table}`)).rows).toEqual([]);
    await f.pool.query('ALTER TABLE store_source_revisions DROP CONSTRAINT isolated_failure');
    expect(
      (await f.catalog.reserveSource(owner, nativeAppStoreDescriptions()[0]!)).item.id
    ).toBeTruthy();
  } finally {
    await f.close();
  }
});
