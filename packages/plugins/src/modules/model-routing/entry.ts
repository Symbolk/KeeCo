import type { Plugin } from '@keeco/cordis';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
import { sessionCapabilityModule } from '@keeco/plugin-metadata';
import { modelOperationIds } from './tool-contract.js';
export * from './index.js';

// The host supplies the routing implementation with its authorized model catalog and store.
export default {
  ...hostedPlugin('@keeco/plugins/model-routing', (plugin: Plugin) => plugin),
  session: sessionCapabilityModule('model-operations', Object.values(modelOperationIds))
};
