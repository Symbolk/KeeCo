import { describe, expect, it, vi } from 'vitest';
import {
  createModelDocumentationDataSource,
  filterModelDocumentationList,
  isModelDocumentationPath,
  modelDocumentationKey,
  resolveModelDocumentationPagination,
  toModelDocumentationSearchDocuments
} from './modelDocumentationData';

describe('model documentation data source', () => {
  it('loads the directory once and fetches model documentation only when requested', async () => {
    const fetchJSON = vi.fn(async (path: string) => {
      if (path === '/api/self/v1/models') {
        return { data: [{ modelCatalogId: 'catalog-1', modelId: 'qwen-plus' }] };
      }
      return { modelCatalogId: 'catalog-1', modelId: 'qwen-plus' };
    });
    const source = createModelDocumentationDataSource(fetchJSON);

    const [firstList, secondList] = await Promise.all([source.list(), source.list()]);
    expect(firstList).toEqual(secondList);
    expect(fetchJSON).toHaveBeenCalledTimes(1);

    await source.detail('catalog-1');
    await source.detail('catalog-1');
    expect(fetchJSON).toHaveBeenCalledTimes(2);
    expect(fetchJSON).toHaveBeenLastCalledWith('/api/self/v1/models/detail?modelId=catalog-1');
  });

  it('builds the complete left-side model directory without another backend query', () => {
    const models = [
      {
        modelCatalogId: 'catalog-qwen',
        modelId: 'sophnet/qwen3.7-plus',
        displayName: 'Qwen3.7-Plus',
        providerName: 'SophNet'
      },
      {
        modelCatalogId: 'catalog-claude',
        modelId: 'sophnet/claude-sonnet-4-6',
        displayName: 'Claude Sonnet 4.6',
        providerName: 'SophNet'
      }
    ];

    expect(filterModelDocumentationList(models, '')).toEqual(models);
    expect(filterModelDocumentationList(models, 'claude')).toEqual([models[1]]);
    expect(modelDocumentationKey(models[0])).toBe('catalog-qwen');
    expect(isModelDocumentationPath('/docs/app/models')).toBe(true);
    expect(isModelDocumentationPath('/docs/app/maas')).toBe(false);
  });

  it('lets runtime models participate in previous/next pagination', () => {
    const models = [
      {
        modelCatalogId: 'catalog-qwen',
        modelId: 'sophnet/qwen3.7-plus',
        displayName: 'Qwen3.7-Plus'
      },
      {
        modelCatalogId: 'catalog-claude',
        modelId: 'sophnet/claude-sonnet-4-6',
        displayName: 'Claude Sonnet 4.6'
      }
    ];
    const previous = { permalink: '/docs/app/agent-creation', title: '创作' };
    const next = { permalink: '/docs/app/api-keys', title: 'API Keys' };
    const modelsPath = '/docs/app/models';

    expect(
      resolveModelDocumentationPagination({
        models,
        modelKey: '',
        modelsPath,
        previous,
        next
      })
    ).toEqual({
      previous,
      next: {
        permalink: '/docs/app/models?model=catalog-qwen',
        title: 'Qwen3.7-Plus'
      }
    });

    expect(
      resolveModelDocumentationPagination({
        models,
        modelKey: 'catalog-qwen',
        modelsPath,
        previous,
        next
      })
    ).toEqual({
      previous: { permalink: modelsPath, title: '模型' },
      next: {
        permalink: '/docs/app/models?model=catalog-claude',
        title: 'Claude Sonnet 4.6'
      }
    });

    expect(
      resolveModelDocumentationPagination({
        models,
        modelKey: 'catalog-claude',
        modelsPath,
        previous,
        next
      })
    ).toEqual({
      previous: {
        permalink: '/docs/app/models?model=catalog-qwen',
        title: 'Qwen3.7-Plus'
      },
      next
    });
  });

  it('converts runtime models into searchable documentation entries', () => {
    expect(
      toModelDocumentationSearchDocuments([
        {
          modelCatalogId: 'catalog-qwen',
          modelId: 'sophnet/qwen3.7-plus',
          displayName: 'Qwen3.7-Plus',
          providerName: 'SophNet',
          modelVendor: 'Alibaba',
          modelTypes: ['文本生成'],
          modelFeatures: ['tools']
        }
      ])
    ).toEqual([
      {
        id: 'app/models/catalog-qwen',
        title: 'Qwen3.7-Plus',
        label: 'Qwen3.7-Plus',
        sectionKey: 'app',
        section: '模型',
        path: '/app/models?model=catalog-qwen',
        productRoute: null,
        productActions: [],
        headings: [],
        summary: 'sophnet/qwen3.7-plus · SophNet · Alibaba',
        text: 'Qwen3.7-Plus sophnet/qwen3.7-plus Alibaba SophNet 文本生成 tools'
      }
    ]);
  });
});
