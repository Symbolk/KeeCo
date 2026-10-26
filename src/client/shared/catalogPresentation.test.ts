import { describe, expect, it } from 'vitest';
import {
  catalogCategories,
  modelCatalogDescription,
  modelCatalogTags
} from './catalogPresentation';

describe('catalog metadata presentation', () => {
  it('keeps category filter values stable across languages and excludes runtime structure', () => {
    const asset = {
      tags: ['写作', '写作', ''],
      graph: { kinds: [{ kind: 'ModelCall', count: 2 }] },
      i18n: { defaultLocale: 'zh-CN', translations: { en: { 'tags.0': 'Writing' } } }
    };
    expect(catalogCategories(asset, 'en-US')).toEqual([{ value: '写作', label: 'Writing' }]);
    expect(catalogCategories(asset, 'zh-CN')).toEqual([{ value: '写作', label: '写作' }]);
  });
  it('uses the configured description before reference text and leaves missing descriptions empty', () => {
    const model = {
      description: '配置的用途',
      i18n: { defaultLocale: 'zh-CN', translations: { en: { description: 'Configured purpose' } } }
    };
    expect(modelCatalogDescription(model, { description: 'Reference purpose' }, 'en')).toBe(
      'Configured purpose'
    );
    expect(modelCatalogDescription({}, { description: 'Reference purpose' }, 'en')).toBe(
      'Reference purpose'
    );
    expect(modelCatalogDescription({}, undefined, 'zh-CN')).toBe('');
  });
  it('normalizes declared model categories without fabricating capabilities from names or missing data', () => {
    const model = {
      modelTypes: ['chat', 'embedding'],
      capabilities: ['tool-calling', '工具调用', 'reasoning', 'custom-feature']
    };
    const original = structuredClone(model);
    expect(modelCatalogTags(model, undefined, 'zh-CN')).toEqual([
      '对话',
      '向量嵌入',
      '工具调用',
      '推理',
      'custom-feature'
    ]);
    expect(modelCatalogTags(model, undefined, 'en-US')).toEqual([
      'Chat',
      'Embeddings',
      'Tool calling',
      'Reasoning',
      'custom-feature'
    ]);
    expect(modelCatalogTags({})).toEqual([]);
    expect(model).toEqual(original);
  });
});
