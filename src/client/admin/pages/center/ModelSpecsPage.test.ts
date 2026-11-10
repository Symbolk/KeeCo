import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { render, within } from '@testing-library/react';
import type { CommunityModelAsset } from '@keeco/shared/hooks/useCommunityModelHub';
import type { ModelSpecView } from '@keeco/shared/api';
import {
  buildModelSpecPayload,
  filterModelSpecs,
  formatOfficialTokenLimit,
  ReferencePrices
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

it('keeps contract test prices in their original currencies, units and validity groups', () => {
  // Contract fixtures only. These are not published model prices.
  const base: CommunityModelAsset['officialPrices'][number] = {
    dimension: 'input',
    amount: '0.000012345',
    currency: 'USD',
    unit: 'tokens',
    unitQuantity: 1000000,
    modelVersion: '契约测试版本',
    region: '测试地区',
    conditions: '契约测试条件 A',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2026-06-30',
    sourceUrl: 'https://example.test/test-price',
    checkedAt: '2026-01-02'
  };
  const { getAllByRole, unmount } = render(
    createElement(ReferencePrices, {
      prices: [
        base,
        { ...base, dimension: 'output', amount: '0', currency: 'CNY', unitQuantity: 1000 },
        {
          ...base,
          conditions: '契约测试条件 B',
          dimension: 'request',
          unit: 'requests',
          unitQuantity: 1
        },
        { ...base, effectiveFrom: '2026-07-01', effectiveTo: null }
      ]
    })
  );
  try {
    const tables = getAllByRole('table', { name: '公开参考价格' });
    expect(tables).toHaveLength(3);
    expect(
      within(tables[0]!)
        .getAllByRole('row')
        .map((row) => Array.from(row.children, (cell) => cell.textContent))
    ).toEqual([
      ['计费项', '金额', '单位'],
      ['输入', 'USD 0.000012345', '每 1,000,000 Token'],
      ['输出', 'CNY 0', '每 1,000 Token']
    ]);
    const descriptions = tables.map((table) => table.parentElement!.querySelector('dl')!);
    expect(descriptions[0]!.textContent).toContain('适用条件契约测试条件 A');
    expect(descriptions[0]!.textContent).toContain('截止日期2026-06-30');
    expect(descriptions[1]!.textContent).toContain('适用条件契约测试条件 B');
    expect(within(tables[1]!).getByText('每 1 次')).toBeTruthy();
    expect(descriptions[2]!.textContent).toContain('生效日期2026-07-01截止日期未公布');
    for (const group of descriptions) {
      expect(within(group).getByRole('link').getAttribute('href')).toBe(base.sourceUrl);
      expect(group.textContent).toContain('核验时间2026-01-02');
    }
  } finally {
    unmount();
  }
});
