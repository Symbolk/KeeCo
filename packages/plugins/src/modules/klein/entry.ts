export * from './index.js';
import { createKleinPlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/klein', createKleinPlugin);
