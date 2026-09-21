import { describe, expect, it } from 'vitest';
import type { ModelSpecView } from '@tlaic/shared/api';
import {
  buildModelSpecPayload,
  filterModelSpecs,
  formatOfficialTokenLimit
} from './ModelSpecsPage';

const model: ModelSpecView = {
  id: 'zai/glm-5.2',
  vendor: 'zai',
  publisher: 'Z.AI',
  officialName: 'GLM-5.2',
  baseModelName: 'GLM-5.2',
  displayName: 'GLM-5.2',
  modelTypes: ['推理模型'],
  modelFeatures: ['Reasoning', 'Tools'],
  modalities: ['text'],
  contextWindow: 1_000_000,
  maxOutputTokens: 128_000,
  modelSource: 'open',
  description: '旗舰模型',
  openDocUrl: 'https://docs.z.ai/guides/llm/glm-5.2',
  releaseDate: '2026-07-01',
  status: 'stable',
  builtin: true
};

describe('ModelSpecsPage helpers', () => {
  it('filters platform assets across identity and descriptive fields', () => {
    expect(
      filterModelSpecs([model], { keyword: '旗舰', status: 'all', modelSource: 'all' })
    ).toEqual([model]);
    expect(
      filterModelSpecs([model], { keyword: '', status: 'preview', modelSource: 'all' })
    ).toEqual([]);
  });

  it('normalizes a CRUD form payload without exposing builtin', () => {
    expect(
      buildModelSpecPayload({
        ...model,
        id: ' zai/glm-5.2 ',
        vendor: ' zai ',
        openDocUrl: ' https://docs.z.ai/guides/llm/glm-5.2 '
      })
    ).toEqual(
      expect.objectContaining({
        id: 'zai/glm-5.2',
        vendor: 'zai',
        openDocUrl: 'https://docs.z.ai/guides/llm/glm-5.2'
      })
    );
    expect(buildModelSpecPayload(model)).not.toHaveProperty('builtin');
    expect(buildModelSpecPayload(model)).not.toHaveProperty('defaultModelId');
    expect(buildModelSpecPayload(model)).not.toHaveProperty('upstreamModelIds');
    expect(buildModelSpecPayload(model)).not.toHaveProperty('aliases');
    expect(buildModelSpecPayload({ ...model, releaseDate: null }).releaseDate).toBeNull();
  });

  it('renders officially undisclosed token limits without inventing zero-token limits', () => {
    expect(formatOfficialTokenLimit(0)).toBe('未公布');
    expect(formatOfficialTokenLimit(128_000)).toBe('128,000');
  });
});
