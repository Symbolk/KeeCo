export * from './index.js';
export { createMobilePlugin } from './mobile.js';
import { createOfficePlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/documents', createOfficePlugin);
export * from '@keeco/office';
