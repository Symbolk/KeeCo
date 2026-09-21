import { describe, expect, it } from 'vitest';
import {
  buildModelDocumentationPresentation,
  normalizeModelName
} from './modelDocumentationPresentation';

const authorizedModel = {
  modelCatalogId: 'catalog-claude',
  modelSpecId: 'anthropic/claude-sonnet-4.6',
  modelId: 'sophnet/claude-sonnet-4-6',
  upstreamModelId: 'claude-sonnet-4-6',
  upstreamModelName: 'claude-sonnet-4-6',
  baseModelName: 'Claude Sonnet 4.6',
  displayName: 'Claude Sonnet 4.6',
  modelVendor: 'Anthropic',
  modelSource: 'closed',
  modelTypes: ['代码模型', '推理模型'],
  modelFeatures: ['Coding', 'Reasoning'],
  tenantGrantEnabled: true,
  codingAgentReady: true,
  nativeProtocols: ['anthropic'],
  protocolCapabilities: {},
  contextLength: 1_000_000,
  providerId: 'provider-sophnet',
  providerKey: 'sophnet',
  providerName: 'SophNet',
  providerKind: 'sophnet',
  baseUrl: 'https://api.sophnet.example/v1',
  rpmLimit: 60,
  tpmLimit: 2_000_000,
  priceCurrency: 'USD',
  inputPriceCurrency: 'USD',
  outputPriceCurrency: 'USD',
  cachePriceCurrency: 'USD',
  inputPriceCentsPer1k: 0,
  outputPriceCentsPer1k: 0,
  cachePriceCentsPer1k: 0,
  implicitCacheHitPriceCentsPer1k: 0,
  explicitCacheReadPriceCentsPer1k: 0,
  explicitCacheCreate5mPriceCentsPer1k: 0,
  explicitCacheCreate1hPriceCentsPer1k: 0,
  inputPricePer1k: 0.003,
  outputPricePer1k: 0.015,
  maxOutputTokens: 32_000,
  priceTiers: [],
  modelAsset: {
    id: 'anthropic/claude-sonnet-4.6',
    vendor: 'Anthropic',
    publisher: 'Anthropic',
    officialName: 'Claude Sonnet 4.6',
    baseModelName: 'claude-sonnet-4-6',
    displayName: 'Claude Sonnet 4.6',
    modelTypes: ['代码模型', '推理模型'],
    capabilities: ['coding', 'Vision'],
    modalities: ['text', 'image'],
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    modelSource: 'closed',
    description: '面向代码与复杂推理任务的标准模型资产。',
    openDocUrl: 'https://docs.anthropic.com/models/claude-sonnet-4-6',
    releaseDate: '2026-02-17',
    status: 'stable',
    builtin: true,
    createdAt: '2026-02-17T00:00:00Z',
    updatedAt: '2026-07-25T00:00:00Z'
  }
} as const;

describe('model documentation presentation', () => {
  it('normalizes separated model-name tokens without merging meaningful digits', () => {
    expect(normalizeModelName('Claude Sonnet 4.6')).toBe('claude sonnet 4 6');
    expect(normalizeModelName('claude-sonnet-4-6')).toBe('claude sonnet 4 6');
    expect(normalizeModelName('GPT-4.1')).not.toBe(normalizeModelName('GPT-41'));
  });

  it('omits channel and asset names that repeat the page title', () => {
    const presentation = buildModelDocumentationPresentation(authorizedModel);

    expect(presentation.title).toBe('Claude Sonnet 4.6');
    expect(presentation.aliases).toEqual([]);
    expect(presentation.rows.some((row) => row.key === 'aliases')).toBe(false);
  });

  it('keeps each genuinely distinct alias once in source order', () => {
    const presentation = buildModelDocumentationPresentation({
      ...authorizedModel,
      upstreamModelName: 'Claude Sonnet Enterprise',
      baseModelName: 'Claude Sonnet Enterprise',
      modelAsset: {
        ...authorizedModel.modelAsset,
        officialName: 'Claude Sonnet 4.6 Extended',
        baseModelName: 'claude-sonnet-4-6-extended'
      }
    });

    expect(presentation.aliases).toEqual([
      'Claude Sonnet Enterprise',
      'Claude Sonnet 4.6 Extended'
    ]);
    expect(presentation.rows.find((row) => row.key === 'aliases')).toEqual({
      key: 'aliases',
      label: '其他名称',
      value: 'Claude Sonnet Enterprise、Claude Sonnet 4.6 Extended'
    });
  });

  it('merges real channel and asset facts while preserving differing asset specifications', () => {
    const presentation = buildModelDocumentationPresentation(authorizedModel);

    expect(presentation.summary).toBe(
      '由 Anthropic 发布，通过 SophNet 渠道提供；稳定版本，支持文本与图像输入。'
    );
    expect(presentation.rows).toEqual([
      { key: 'provider', label: '渠道', value: 'SophNet' },
      {
        key: 'upstreamModelId',
        label: '上游模型 ID',
        value: 'claude-sonnet-4-6',
        code: true
      },
      {
        key: 'specification',
        label: '上下文 / 最大输出',
        value: '上下文 1M / 最大输出 32K；资产标称：上下文 200K / 最大输出 64K'
      },
      {
        key: 'assetId',
        label: '资产 ID',
        value: 'anthropic/claude-sonnet-4.6',
        code: true
      },
      { key: 'publisher', label: '发布方', value: 'Anthropic' },
      {
        key: 'assetStatus',
        label: '资产状态 / 发布日期',
        value: '稳定 / 2026-02-17'
      },
      { key: 'modalities', label: '模态', value: 'text、image' },
      {
        key: 'documentation',
        label: '公开文档',
        value: '查看官方文档',
        href: 'https://docs.anthropic.com/models/claude-sonnet-4-6'
      }
    ]);
    expect(presentation.traits).toEqual([
      '代码模型',
      '推理模型',
      'Coding',
      'Reasoning',
      'Vision',
      '闭源'
    ]);
    expect(presentation.description).toBe('面向代码与复杂推理任务的标准模型资产。');
    expect(presentation.assetMissing).toBe(false);
    expect(presentation.rows.every((row) => row.value.trim().length > 0)).toBe(true);
  });

  it('falls back to asset specifications when channel specifications are missing', () => {
    const withAssetFallback = buildModelDocumentationPresentation({
      ...authorizedModel,
      contextLength: 0,
      maxOutputTokens: null
    });
    expect(withAssetFallback.rows.find((row) => row.key === 'specification')?.value).toBe(
      '上下文 200K / 最大输出 64K'
    );
  });

  it('emits no empty asset rows when the asset is missing', () => {
    const withoutAsset = buildModelDocumentationPresentation({
      ...authorizedModel,
      contextLength: 0,
      maxOutputTokens: null,
      modelAsset: null
    });
    expect(withoutAsset.assetMissing).toBe(true);
    expect(withoutAsset.description).toBe('');
    expect(withoutAsset.rows.map((row) => row.key)).toEqual(['provider', 'upstreamModelId']);
    expect(withoutAsset.rows.every((row) => row.value.trim().length > 0)).toBe(true);
  });

  it('describes a shared publisher and channel only once', () => {
    const presentation = buildModelDocumentationPresentation({
      ...authorizedModel,
      providerName: 'Anthropic'
    });

    expect(presentation.summary).toBe('由 Anthropic 提供；稳定版本，支持文本与图像输入。');
  });
});
