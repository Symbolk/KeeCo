import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ModelDetails } from './ModelCatalogDetails';

vi.mock('@tlaic/shared/ui', () => ({
  ProtocolRouteGraphView: ({ mode, graph }: { mode: string; graph: { edges?: unknown[] } }) => (
    <div data-testid="protocol-route-graph" data-mode={mode}>
      {graph.edges?.length || 0} 条协议边
    </div>
  )
}));

const modelFixture = {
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
  implicitCacheHitPricePer1k: 0.0003,
  explicitCacheReadPricePer1k: 0.0003,
  cacheCreationPricePer1k: 0.00375,
  reasoningOutputPricePer1k: 0.015,
  imageOutputPricePer1k: 0.02,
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

let docsStyleElement: HTMLStyleElement;

beforeAll(() => {
  docsStyleElement = document.createElement('style');
  docsStyleElement.textContent = readFileSync(
    resolve(process.cwd(), 'docs/src/css/custom.css'),
    'utf8'
  );
  document.head.append(docsStyleElement);
});

afterAll(() => {
  docsStyleElement.remove();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderDetails({
  model = modelFixture,
  graph = null
}: {
  model?: Record<string, unknown>;
  graph?: Record<string, unknown> | null;
} = {}) {
  return render(
    <ModelDetails
      state={{
        status: 'ready',
        model,
        graph,
        error: ''
      }}
    />
  );
}

describe('model documentation details', () => {
  it('renders one consolidated model overview with real channel and asset facts', () => {
    renderDetails();

    expect(screen.getByRole('heading', { level: 1, name: 'Claude Sonnet 4.6' })).toBeTruthy();
    expect(screen.getAllByText('sophnet/claude-sonnet-4-6')).toHaveLength(1);
    expect(screen.getAllByRole('heading', { level: 2, name: '模型概览' })).toHaveLength(1);
    expect(screen.queryByRole('heading', { name: '渠道配置' })).toBeNull();
    expect(screen.queryByRole('heading', { name: '模型资产' })).toBeNull();

    const overview = screen.getByLabelText('模型概览');
    expect(overview.tagName).toBe('DL');
    expect(screen.queryByRole('table', { name: '模型概览' })).toBeNull();
    expect([...overview.querySelectorAll('dt')].map((term) => term.textContent)).toEqual([
      '渠道',
      '上游模型 ID',
      '上下文 / 最大输出',
      '资产 ID',
      '发布方',
      '资产状态 / 发布日期',
      '模态',
      '公开文档',
      '类型与能力'
    ]);
    expect(overview.querySelectorAll('dd')).toHaveLength(9);
    expect(screen.getByText('上游模型 ID')).toBeTruthy();
    expect(screen.getByText('资产 ID')).toBeTruthy();
    expect(
      screen.getByText('上下文 1M / 最大输出 32K；资产标称：上下文 200K / 最大输出 64K')
    ).toBeTruthy();
    expect(
      screen.getByText('由 Anthropic 发布，通过 SophNet 渠道提供；稳定版本，支持文本与图像输入。')
    ).toBeTruthy();

    const documentationLink = screen.getByRole('link', { name: '查看官方文档' });
    expect(documentationLink.getAttribute('href')).toBe(
      'https://docs.anthropic.com/models/claude-sonnet-4-6'
    );
    expect(documentationLink.getAttribute('target')).toBe('_blank');
    expect(documentationLink.textContent).not.toContain('https://');

    const traits = screen.getByLabelText('类型与能力');
    expect(traits.textContent).toBe('代码模型、推理模型、Coding、Reasoning、Vision、闭源');
    expect(screen.getByRole('heading', { level: 3, name: '说明' })).toBeTruthy();
    expect(screen.getByText('面向代码与复杂推理任务的标准模型资产。')).toBeTruthy();
    expect(screen.queryByText('AI 工具支持')).toBeNull();
    expect(screen.queryByText('API 调用示例')).toBeNull();
  });

  it('keeps price, limits, and the read-only protocol route graph', () => {
    renderDetails({
      graph: {
        edges: [{ id: 'anthropic-to-openai' }],
        nodes: []
      }
    });

    expect(screen.getByRole('heading', { level: 2, name: '价格与限流' })).toBeTruthy();
    for (const column of [
      '输入 Token',
      '输出 Token',
      '输入',
      '输出',
      '隐式缓存命中',
      '显式缓存读取',
      '缓存创建',
      '推理输出',
      '图像输出'
    ]) {
      expect(screen.getByRole('columnheader', { name: column })).toBeTruthy();
    }
    expect(screen.getByText('RPM')).toBeTruthy();
    expect(screen.getByText('TPM')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: '协议路由线路图' })).toBeTruthy();
    expect(screen.getByTestId('protocol-route-graph').getAttribute('data-mode')).toBe('readonly');
  });

  it('shows a real asset state without rendering empty asset rows', () => {
    renderDetails({
      model: {
        ...modelFixture,
        modelAsset: null
      }
    });

    expect(screen.getByText('未关联标准模型资产')).toBeTruthy();
    expect(screen.queryByText('资产 ID')).toBeNull();
    expect(screen.queryByText('发布方')).toBeNull();
    expect(screen.queryByText('公开文档')).toBeNull();
    expect(screen.queryByRole('heading', { level: 3, name: '说明' })).toBeNull();
  });

  it('reports a successful model ID copy only after the clipboard write resolves', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    });
    renderDetails();

    const copyButton = screen.getByRole('button', {
      name: '复制模型 ID sophnet/claude-sonnet-4-6'
    });
    fireEvent.click(copyButton);

    await waitFor(() => expect(copyButton.textContent).toBe('已复制'));
    expect(writeText).toHaveBeenCalledWith('sophnet/claude-sonnet-4-6');
  });

  it('keeps the copy action unchanged when the clipboard write is rejected', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('Clipboard unavailable'));
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText }
    });
    renderDetails();

    const copyButton = screen.getByRole('button', {
      name: '复制模型 ID sophnet/claude-sonnet-4-6'
    });
    fireEvent.click(copyButton);

    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(copyButton.textContent).toBe('复制');
  });

  it('uses document-flow sections while containing horizontal scrolling to pricing', () => {
    renderDetails();

    const overviewHeading = screen.getByRole('heading', { level: 2, name: '模型概览' });
    const overviewSection = overviewHeading.closest<HTMLElement>('.model-docs-section');
    const overviewList = screen.getByLabelText('模型概览');
    const overviewValue = screen
      .getByText('anthropic/claude-sonnet-4.6')
      .closest<HTMLElement>('dd');
    const overviewRow = overviewValue?.parentElement;
    const article = overviewHeading.closest<HTMLElement>('.model-docs-detail');
    const pricingScroll = document.querySelector<HTMLElement>('.model-docs-pricing-scroll');

    expect(overviewSection).toBeTruthy();
    expect(window.getComputedStyle(overviewSection!).borderTopStyle).toBe('none');
    expect(['', '0px']).toContain(window.getComputedStyle(overviewSection!).borderRadius);
    expect(window.getComputedStyle(overviewList).width).toBe('100%');
    expect(window.getComputedStyle(overviewRow!).display).toBe('grid');
    expect(window.getComputedStyle(overviewRow!).gridTemplateColumns).toBe(
      'minmax(0, 1fr) minmax(0, 4fr)'
    );
    expect(window.getComputedStyle(overviewValue!).whiteSpace).toBe('normal');
    expect(window.getComputedStyle(overviewValue!).overflowWrap).toBe('anywhere');
    expect(window.getComputedStyle(article!).overflowX).not.toBe('auto');
    expect(window.getComputedStyle(pricingScroll!).overflowX).toBe('auto');
  });
});
