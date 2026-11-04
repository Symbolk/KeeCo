import { SqliteDatabase, resolvePersonalDataRoot, ensurePersonalDataLayout } from '@keeco/storage';
import { SqliteLocalOwnerStore } from '@keeco/identity';
import { SecretsAccess } from '@keeco/secrets';
import {
  SqliteAppStoreCatalog,
  SqliteAppStoreInstallations,
  publicationBinding
} from '@keeco/app-store';
import { newEntityId } from '@keeco/ids';
import { SecretsAccessOutboundSealer } from '../../apps/api/src/outbound-enrollment.js';
import { NativeAppStoreSource } from '../../packages/plugins/dist/composition/app-store-native.js';
import { nativeAppStoreDescriptionHistory } from '../../packages/plugins/dist/composition/app-store-native-definitions.js';
/** Persist a real original .1 producer/plan intent before current-host startup; never rewrite immutable source rows. */
export async function seedFixedFilesOne(dataRoot: string, key: Uint8Array) {
  const layout = resolvePersonalDataRoot(dataRoot);
  await ensurePersonalDataLayout(layout);
  const db = await SqliteDatabase.open(layout.databaseFile);
  try {
    const hostKey = {
      id: 'isolated',
      state: async () => 'available' as const,
      current: async () => ({ keyId: 'isolated', key }),
      historical: async () => null,
      close: async () => {}
    };
    const owners = await SqliteLocalOwnerStore.open(db, {
      deviceName: 'Isolated fixed files',
      sessionTtlMs: 60000,
      sealer: new SecretsAccessOutboundSealer(new SecretsAccess(hostKey))
    });
    const local = await owners.ensure(),
      owner = { kind: 'local-owner' as const, id: local.ownerId };
    const catalog = await SqliteAppStoreCatalog.open(db),
      installations = await SqliteAppStoreInstallations.open(db);
    const definition = nativeAppStoreDescriptionHistory().find(
      (row) => row.sourceKey === 'files' && row.revision === '2026.11.01.1'
    )!;
    const reserved = await catalog.reserveSource(owner, definition),
      source = new NativeAppStoreSource(catalog);
    const evidence = (await source.verify(
      await publicationBinding(catalog, owner, reserved.item.id, reserved.version.id)
    ))!;
    await catalog.publishAdmitted(owner, reserved.item.id, reserved.version.id, 0, {
      id: newEntityId(),
      acceptedAt: new Date().toISOString(),
      evidence
    });
    const plan = await installations.createPlan(
      owner,
      {
        itemId: reserved.item.id,
        versionId: reserved.version.id,
        host: 'desktop',
        versionPolicy: 'fixed',
        configuration: []
      },
      { kind: 'local-device', host: 'desktop', hostId: local.deviceId }
    );
    await installations.commit(owner, plan.id, 'original-files-1-intent');
  } finally {
    await db.close();
  }
}
