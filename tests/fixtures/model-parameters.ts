import type { ModelParameterProfile } from '@keeco/agent-runtime';

export const executionPreferenceProfile: ModelParameterProfile = {
  revision: 'preferences-1',
  controls: [
    {
      id: 'reasoning.effort',
      label: 'Reasoning',
      widget: 'select',
      default: 'medium',
      options: ['low', 'medium', 'high'].map((value) => ({ value, label: value })),
      bindings: [{ target: 'body', path: 'reasoning_effort' }]
    },
    {
      id: 'execution.speed',
      label: 'Speed',
      widget: 'select',
      default: 'balanced',
      options: ['fast', 'balanced', 'stable'].map((value) => ({ value, label: value })),
      bindings: [
        {
          target: 'body',
          path: 'service_tier',
          values: { fast: 'priority', balanced: 'auto', stable: 'default' }
        }
      ]
    }
  ]
};

export const reasoningProfile: ModelParameterProfile = {
  revision: 'profile-1',
  controls: [
    {
      id: 'reasoning.effort',
      label: 'Reasoning',
      widget: 'select',
      default: 'medium',
      options: [
        { value: 'medium', label: 'Standard' },
        { value: 'high', label: 'High' }
      ],
      bindings: [
        { target: 'body', path: 'reasoning_effort' },
        { target: 'header', path: 'X-Model-Tier', values: { medium: 'standard', high: 'premium' } },
        { target: 'query', path: 'service_tier', values: { medium: 'default', high: 'priority' } }
      ]
    }
  ],
  compatibilityRules: [
    {
      when: 'forced_tool_choice',
      actions: [
        { target: 'body', path: 'reasoning_effort', operation: 'remove' },
        { target: 'body', path: 'enable_thinking', value: false }
      ]
    }
  ]
};
