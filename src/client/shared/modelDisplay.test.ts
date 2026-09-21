import { describe, expect, it } from 'vitest';
import { modelhubDisplayLabel, modelhubDisplayMeta, modelhubDisplayName } from './modelDisplay';

describe('modelhub display helpers', () => {
  it('prefers the modelhub display name over internal ids', () => {
    expect(
      modelhubDisplayName({
        displayName: 'GLM-5.2',
        modelId: 'sophnet/glm5.2',
        upstreamModelId: 'glm-5.2'
      })
    ).toBe('GLM-5.2');
  });

  it('marks the provider only when display names are duplicated across providers', () => {
    const models = [
      { displayName: 'GLM-5.2', modelId: 'glm-5.2-a', providerName: 'SophNet' },
      { displayName: 'GLM-5.2', modelId: 'glm-5.2-b', providerName: '智谱' },
      { displayName: 'Qwen Plus', modelId: 'qwen-plus', providerName: '百炼' }
    ];

    expect(modelhubDisplayMeta(models[0], models)).toEqual({
      name: 'GLM-5.2',
      providerLabel: 'SophNet',
      duplicateDisplayName: true
    });
    expect(modelhubDisplayLabel(models[1], models)).toBe('GLM-5.2（智谱）');
    expect(modelhubDisplayMeta(models[2], models)).toEqual({
      name: 'Qwen Plus',
      providerLabel: undefined,
      duplicateDisplayName: false
    });
  });
});
