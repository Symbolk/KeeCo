import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { Context } from '@keeco/cordis';
import { newEntityId } from '@keeco/ids';
import {
  appStoreRegistration,
  openComposition,
  sqliteOwnerRegistration
} from '@keeco/plugins/composition';

it('releases the store fiber without closing its borrowed database, and remounts the same durable authority', async () => {
  const root = await mkdtemp(join(tmpdir(), 'keeco-store-lifecycle-'));
  const context = new Context();
  const composition = openComposition(context, [
    { id: 'db', name: '@keeco/storage-sqlite' },
    { id: 'store', name: '@keeco/app-store' }
  ]);
  try {
    await composition.mount(sqliteOwnerRegistration(join(root, 'store.sqlite')));
    const database = context.sqliteDatabase;
    const fiber = await composition.mount(appStoreRegistration({ sqlite: true }));
    const owner = { kind: 'local-owner' as const, id: newEntityId() };
    const item = await context.appStore.management.createItem(owner, {
      kind: 'skill',
      name: 'Lifecycle',
      summary: '',
      publisherName: 'Owner',
      visibility: 'owner'
    });
    await expect(
      context.appStore.management.resolveOwner(
        { owner: { kind: 'account', id: newEntityId() } },
        newEntityId()
      )
    ).rejects.toMatchObject({ code: 'app_store_unavailable' });
    await fiber.dispose();
    expect(context.appStore).toBeUndefined();
    expect(context.sqliteDatabase).toBe(database);
    expect((await database.query('SELECT id FROM store_items')).rows).toEqual([{ id: item.id }]);
    // Recreate the provider under the same root after official Fiber disposal.
    const replacement = context.plugin(appStoreRegistration({ sqlite: true }).plugin);
    await replacement;
    expect((await context.appStore.management.managedItems(owner))[0]?.id).toBe(item.id);
    await replacement.dispose();
    expect((await database.query('SELECT 1 AS alive')).rows).toEqual([{ alive: 1 }]);
  } finally {
    await composition.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
