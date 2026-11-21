export * from './index.js';
import { createWhiteboardPlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin('@keeco/plugins/whiteboard', createWhiteboardPlugin);
