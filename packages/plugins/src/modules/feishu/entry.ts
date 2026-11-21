export * from './index.js';
import { createFeishuPlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/feishu', createFeishuPlugin);
export * from './connection/index.js';
export * from './provider/index.js';
