/** Trusted portable hosts use the same Loader composition without Node assembly barrels. */
export { openComposition, type Composition, type PluginRegistration } from './mount.js';
export { mobileProfile } from './profiles/index.js';
export { createUIPluginStateReader } from './ui-state.js';

export {
  HostBundleOwner,
  initializeHostBundle,
  hostBundleRestoreFilter,
  isHostBundleInstallation
} from './host-bundle-owner.js';
export { readHostBundle, supportsHostPlatform, type HostBundle } from './host-bundle.js';

export { createCordisInventory } from './cordis-inventory.js';
