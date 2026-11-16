import { knowledgeSessionConfig } from '@keeco/contracts';
import { createProducerPlugin } from '../producer-plugin.js';

export function createKnowledgeSubscriptionPlugin(
  capabilities: readonly string[],
  instructions: string,
  activate: () => () => Promise<void>
): ReturnType<typeof createProducerPlugin> {
  return createProducerPlugin(
    'knowledge-subscription',
    capabilities,
    instructions,
    activate,
    knowledgeSessionConfig
  );
}
