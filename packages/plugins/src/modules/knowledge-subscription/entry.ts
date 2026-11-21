export * from './index.js';
import { createKnowledgeSubscriptionPlugin } from './index.js';
import { hostedPlugin } from '@keeco/plugin-metadata/host';
export default hostedPlugin(
  '@keeco/plugins/knowledge-subscription',
  createKnowledgeSubscriptionPlugin
);
