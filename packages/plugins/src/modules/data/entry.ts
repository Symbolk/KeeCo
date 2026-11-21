export { createDataPluginHost } from './host.js';
export type { DataPluginHost } from './host.js';
import { createDataPluginHost } from './host.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/data', createDataPluginHost);
export * from './index.js';
