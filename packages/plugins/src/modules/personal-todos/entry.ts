export * from './index.js';
export { createMobilePlugin } from './mobile.js';
import { createPersonalTodosPlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/todos', createPersonalTodosPlugin);
