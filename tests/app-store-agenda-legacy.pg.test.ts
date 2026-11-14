import { expect, it } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { NativeAppStoreSource } from '../packages/plugins/dist/composition/app-store-native.js';
import { isolatedAppStorePg } from './helpers/app-store-pg.js';
import { testHost } from './helpers/app-store-preparation.js';

it('atomically retains PostgreSQL legacy inventory when stop fails and preserves managed history after retry', async () => {
  const f = await isolatedAppStorePg();
  try {
    const owner = { kind: 'local-owner' as const, id: newEntityId() };
    const native = new NativeAppStoreSource(f.catalog);
    const agenda = (await native.initialize(owner)).items.find(
      (item) => item.item.name === '日程'
    )!;
    const migrationId = newEntityId();
    await f.pool.query(
      "INSERT INTO plugin_resource_legacy_migrations(id,owner_kind,owner_id,item_id,source_identity,source_key,cutoff,facts_json,phase) VALUES($1,$2,$3,$4,'keeco.native-descriptions','agenda',$5,$6,'retained')",
      [
        migrationId,
        owner.kind,
        owner.id,
        agenda.item.id,
        new Date().toISOString(),
        JSON.stringify({ sources: [], events: [], projectId: null })
      ]
    );
    const plan = await f.store.createPlan(
      owner,
      {
        itemId: agenda.item.id,
        versionId: agenda.version.id,
        host: 'desktop',
        versionPolicy: 'fixed',
        configuration: []
      },
      testHost
    );
    const committed = await f.store.commit(owner, plan.id, 'legacy-pending');
    await f.pool.query(
      "CREATE FUNCTION isolated_fail_legacy() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'isolated_failure'; END $$"
    );
    await f.pool.query(
      'CREATE TRIGGER isolated_fail_legacy BEFORE INSERT ON plugin_resource_legacy_migration_events FOR EACH ROW EXECUTE FUNCTION isolated_fail_legacy()'
    );
    const stop = {
      action: 'disable' as const,
      expectedRevision: committed.installation.controlRevision,
      idempotencyKey: 'legacy-stop'
    };
    await expect(f.store.control(owner, committed.installation.id, stop)).rejects.toThrow();
    expect(await f.store.get(owner, committed.installation.id)).toEqual(committed.installation);
    expect(
      (await f.pool.query('SELECT phase FROM plugin_resource_legacy_migrations')).rows
    ).toEqual([{ phase: 'retained' }]);
    await f.pool.query(
      'DROP TRIGGER isolated_fail_legacy ON plugin_resource_legacy_migration_events'
    );
    await f.store.control(owner, committed.installation.id, stop);
    expect(
      (await f.pool.query('SELECT phase FROM plugin_resource_legacy_migrations')).rows
    ).toEqual([{ phase: 'managed' }]);
    await expect(
      f.pool.query("UPDATE plugin_resource_legacy_migrations SET phase='retained'")
    ).rejects.toThrow();
    await expect(
      f.pool.query('DELETE FROM plugin_resource_legacy_migration_events')
    ).rejects.toThrow();
  } finally {
    await f.close();
  }
});
