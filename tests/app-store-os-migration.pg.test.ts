import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { descriptionDigest } from '@keeco/app-store';
import { isolatedAppStorePg } from './helpers/app-store-pg.js';

it('expands the PostgreSQL kind constraint forward while retaining native records and version guards', async () => {
  const f = await isolatedAppStorePg();
  try {
    await f.pool.query(
      "ALTER TABLE store_items DROP CONSTRAINT store_items_kind_check; ALTER TABLE store_items ADD CONSTRAINT store_items_kind_check CHECK(kind IN ('system-app','external-app','agent','skill','workflow','model','plugin'))"
    );
    const owner = { kind: 'account' as const, id: newEntityId() };
    const item = await f.catalog.createItem(owner, {
      kind: 'system-app',
      name: '日程',
      summary: 'retained',
      publisherName: 'KeeCo',
      visibility: 'owner'
    });
    const version = await f.catalog.appendVersion(owner, item.id, {
      label: 'old',
      artifactDigest: descriptionDigest('retained'),
      manifest: { schemaVersion: 1, hosts: ['desktop'], capabilities: [], permissions: [] }
    });
    const osItem = {
      kind: 'os-app' as const,
      name: '相册',
      summary: '',
      publisherName: 'KeeCo',
      visibility: 'owner' as const
    };
    await expect(f.catalog.createItem(owner, osItem)).rejects.toThrow();
    await f.pool.query(await readFile('migrations/0374_app_store_os_kind.sql', 'utf8'));
    expect(await f.catalog.getItem(owner, item.id)).toEqual(item);
    expect(await f.catalog.getVersion(owner, item.id, version.id)).toEqual(version);
    expect((await f.catalog.createItem(owner, osItem)).kind).toBe('os-app');
    await expect(
      f.pool.query("UPDATE store_versions SET manifest_json='{}' WHERE id=$1", [version.id])
    ).rejects.toThrow();
    await expect(f.pool.query('DELETE FROM store_items WHERE id=$1', [item.id])).rejects.toThrow();
  } finally {
    await f.close();
  }
});
