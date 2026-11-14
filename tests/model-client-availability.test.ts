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

it('does not bypass the catalog authority through a configured raw provider', async () => {
  const client = assembleModelClient(
    {
      governed: null,
      configuredProvider: {
        protocol: 'openai.chat',
        baseUrl: 'https://fixture.invalid',
        model: 'fixture',
        apiKey: 'fixture',
        timeoutMs: 10
      }
    },
    { anthropic: AnthropicMessagesModelAdapter, openai: OpenAIChatModelAdapter }
  );
  await expect(client.generate({ transcript: [], tools: [] })).rejects.toMatchObject({
    code: 'model_not_configured'
  });
});
