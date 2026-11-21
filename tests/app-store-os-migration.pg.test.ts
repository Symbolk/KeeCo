import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { descriptionDigest } from '@keeco/plugin-platform/resources';
import { isolatedAppStorePg } from './helpers/app-store-pg.js';

it('preserves a populated PostgreSQL catalog, publication head and immutable version through the plugin migration', async () => {
  const owner = { kind: 'account' as const, id: newEntityId() };
  const item = newEntityId();
  const version = newEntityId();
  const created = new Date().toISOString();
  const manifest = { schemaVersion: 1, hosts: ['desktop'], capabilities: [], permissions: [] };
  const f = await isolatedAppStorePg(async (pool) => {
    await pool.query(
      "INSERT INTO store_items VALUES ($1,'account',$2,'system-app','日程','retained','KeeCo','owner',$3)",
      [item, owner.id, created]
    );
    await pool.query("INSERT INTO store_versions VALUES ($1,$2,'old',$3,$4,$5,$5,NULL)", [
      version,
      item,
      descriptionDigest('retained'),
      JSON.stringify(manifest),
      created
    ]);
    await pool.query('INSERT INTO store_item_heads VALUES ($1,$2,1)', [item, version]);
  });
  try {
    expect(await f.catalog.getItem(owner, item)).toMatchObject({
      owner,
      kind: 'system-app',
      name: '日程',
      head: { versionId: version, revision: 1 }
    });
    expect(await f.catalog.getVersion(owner, item, version)).toMatchObject({
      id: version,
      itemId: item,
      manifest
    });
    expect((await f.pool.query("SELECT to_regclass('store_items') AS old")).rows).toEqual([
      { old: null }
    ]);
    await expect(
      f.pool.query("UPDATE plugin_resource_versions SET manifest_json='{}' WHERE id=$1", [version])
    ).rejects.toThrow('immutable');
    await expect(
      f.pool.query('DELETE FROM plugin_resource_items WHERE id=$1', [item])
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
});
