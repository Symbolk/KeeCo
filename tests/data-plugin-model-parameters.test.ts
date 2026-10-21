import { expect, it } from 'vitest';
import {
  parameterProfileOf,
  parameterProfileDigest
} from '@keeco/model-adapters/providers/parameters';
import { dataGenerationBody } from '../apps/api/src/local-data-models.js';
const capabilities = {
  'openai.chat': {
    parameterProfile: {
      revision: 'profile-v1',
      controls: [
        {
          id: 'reasoning.mode',
          label: 'Thinking',
          widget: 'select',
          default: 'disabled',
          options: [
            { value: 'enabled', label: 'Enabled' },
            { value: 'disabled', label: 'Disabled' }
          ],
          bindings: [
            {
              target: 'body',
              path: 'thinking.type',
              values: { enabled: 'enabled', disabled: 'disabled' }
            }
          ]
        }
      ]
    }
  }
};
const profileDigest = parameterProfileDigest(parameterProfileOf('openai.chat', capabilities))!;
it('inherits sealed model parameters for plugin generation without rewriting the prompt', () => {
  const body = { messages: [{ role: 'user', content: 'original question' }], max_tokens: 8192 };
  expect(
    dataGenerationBody({
      protocol: 'openai.chat',
      capabilities,
      profileDigest,
      selections: { 'reasoning.mode': 'disabled' },
      body
    })
  ).toEqual({ ...body, thinking: { type: 'disabled' } });
  expect(body).not.toHaveProperty('thinking');
});
it('refuses profile drift rather than silently changing model behavior', () => {
  expect(() =>
    dataGenerationBody({
      protocol: 'openai.chat',
      capabilities,
      profileDigest: 'sha256:changed',
      body: {}
    })
  ).toThrow('data_model_parameter_profile_drift');
});
it('does not invent vendor parameters when none are declared', () => {
  expect(
    dataGenerationBody({ protocol: 'openai.chat', capabilities: null, body: { messages: [] } })
  ).toEqual({ messages: [] });
});
