export * from './index.js';
import { createLingjiCommunityPlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/lingji-community', createLingjiCommunityPlugin);
