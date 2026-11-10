import { describe, expect, it } from 'vitest';
import {
  compileModelParameters,
  parameterProfileDigest,
  parameterProfileOf
} from '@keeco/agent-runtime';
import { reasoningProfile } from './fixtures/model-parameters.js';

describe('original frontend protocol capability maps', () => {
  it.each([
    ['openai.chat', 'reasoning_effort', { reasoning_effort: 'high' }],
    ['openai.responses', 'reasoning.effort', { reasoning: { effort: 'high' } }],
    ['anthropic.messages', 'output_config.effort', { output_config: { effort: 'high' } }],
    [
      'gemini.generate_content',
      'generationConfig.thinkingConfig.thinkingLevel',
      { generationConfig: { thinkingConfig: { thinkingLevel: 'high' } } }
    ],
    ['ark.chat', 'thinking.type', { thinking: { type: 'high' } }]
  ])('compiles the profile scoped to the actual %s route', (protocol, path, expected) => {
    const profile = structuredClone(reasoningProfile);
    profile.controls[0]!.bindings = [{ target: 'body', path }];
    delete profile.compatibilityRules;
    const capabilities = {
      'openai.embeddings': { parameterProfile: { revision: 'unrelated-malformed-profile' } },
      [protocol]: { tools: true, reasoning: true, parameterProfile: profile }
    };
    const selected = parameterProfileOf(protocol, capabilities);
    expect(selected).toEqual(profile);
    expect(parameterProfileDigest(selected)).toBe(parameterProfileDigest(profile));
    expect(
      compileModelParameters({
        protocol,
        profile: selected,
        selections: { 'reasoning.effort': 'high' },
        body: {},
        headers: {},
        url: 'https://provider.example/request'
      }).body
    ).toEqual(expected);
  });

  it('does not use another protocol profile when the selected route has none', () => {
    const capabilities = { 'openai.chat': { parameterProfile: reasoningProfile } };
    expect(parameterProfileOf('openai.responses', capabilities)).toBeNull();
    expect(parameterProfileOf('openai.chat', { 'openai.chat': { tools: true } })).toBeNull();
  });

  it('preserves historical flat profiles but refuses ambiguous mixed declarations', () => {
    const flat = { parameterProfile: reasoningProfile };
    expect(parameterProfileOf('openai.chat', flat)).toEqual(reasoningProfile);
    expect(() =>
      parameterProfileOf('openai.chat', {
        ...flat,
        'openai.chat': { parameterProfile: reasoningProfile }
      })
    ).toThrow('model_parameters_invalid');
    expect(() =>
      parameterProfileOf('openai.responses', {
        ...flat,
        'openai.chat': { parameterProfile: reasoningProfile }
      })
    ).toThrow('model_parameters_invalid');
  });

  it.each([null, false, [], 'invalid', { parameterProfile: { revision: 'incomplete' } }])(
    'refuses malformed selected protocol capabilities: %j',
    (entry) => {
      expect(() => parameterProfileOf('openai.chat', { 'openai.chat': entry })).toThrow(
        'model_parameters_invalid'
      );
    }
  );
});
