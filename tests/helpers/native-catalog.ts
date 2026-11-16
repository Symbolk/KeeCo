import type { AppStoreCatalog } from '@keeco/app-store';
import type { AppStoreOwner } from '@keeco/contracts';
import { nativeAppStoreDescriptions } from '../../packages/plugins/dist/composition/app-store-native-definitions.js';

/** Query the current catalog description; this does not assemble or authorize a runtime. */
export async function currentNativeCatalogItem(
  catalog: AppStoreCatalog,
  owner: AppStoreOwner,
  key: string
) {
  const definition = nativeAppStoreDescriptions().find((row) => row.sourceKey === key);
  if (!definition) throw new Error(`Unknown native catalog key: ${key}`);
  return catalog.findSource(owner, definition.sourceIdentity, key, definition.revision);
}
