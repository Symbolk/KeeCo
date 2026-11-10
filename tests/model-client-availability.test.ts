import { expect, it } from 'vitest';
import { AnthropicMessagesModelAdapter, OpenAIChatModelAdapter } from '@keeco/model-adapters';
import { assembleModelClient } from '../packages/execution-plane/src/model-governance.js';

it('refuses a request when neither a governed model nor a provider is configured', async () => {
  const client = assembleModelClient(
    { governed: null, configuredProvider: null },
    { anthropic: AnthropicMessagesModelAdapter, openai: OpenAIChatModelAdapter }
  );
  await expect(client.generate({ transcript: [], tools: [] })).rejects.toMatchObject({
    code: 'model_not_configured',
    retryable: false
  });
});
