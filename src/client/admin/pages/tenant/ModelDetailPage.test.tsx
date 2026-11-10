import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp, Form } from 'antd';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ModelDetailPage from './ModelDetailPage';
import { ModelNativeCapabilitiesFields } from '@keeco/components/advanced/ModelNativeCapabilitiesFields';

it('saves the chosen native search interface under its protocol without modifying other capabilities', async () => {
  const save = vi.fn();
  render(
    <Form
      onFinish={save}
      initialValues={{ protocolCapabilities: { 'openai.responses': { tools: true } } }}
    >
      <ModelNativeCapabilitiesFields />
      <button type="submit">保存搜索设置</button>
    </Form>
  );
  fireEvent.mouseDown(screen.getByRole('combobox', { name: 'OpenAI Responses · 联网搜索' }));
  fireEvent.click(screen.getByText('Web Search'));
  fireEvent.click(screen.getByText('保存搜索设置'));
  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0]![0].protocolCapabilities['openai.responses'].webSearch).toBe(
    'web_search'
  );
  expect(screen.queryByText('File Search')).toBeNull();
  cleanup();
});

it('saves a ModelHub parameter DSL as structured protocol capability data', async () => {
  const save = vi.fn();
  render(
    <Form onFinish={save}>
      <ModelNativeCapabilitiesFields />
      <button type="submit">保存参数配置</button>
    </Form>
  );

  fireEvent.click(screen.getByText('模型参数 DSL'));
  const editors = await screen.findAllByRole('textbox', { name: '模型参数 DSL' });
  fireEvent.change(editors[0]!, {
    target: {
      value: JSON.stringify({
        revision: 'qwen-v1',
        controls: [
          {
            id: 'reasoning.effort',
            label: '思考强度',
            widget: 'select',
            options: [{ value: 'high', label: '高' }],
            bindings: [{ target: 'body', path: 'reasoning_effort' }]
          }
        ]
      })
    }
  });
  fireEvent.click(screen.getByText('保存参数配置'));

  await waitFor(() => expect(save).toHaveBeenCalled());
  expect(save.mock.calls[0]![0].protocolCapabilities['openai.chat'].parameterProfile.revision).toBe(
    'qwen-v1'
  );
  cleanup();
});

const { catalogRows, providerRows, refetch, protocolRouteGraphData } = vi.hoisted(() => ({
  catalogRows: [] as Array<Record<string, unknown>>,
  providerRows: [] as Array<Record<string, unknown>>,
  refetch: vi.fn(),
  protocolRouteGraphData: {
    modelId: 'model-1',
    protocols: [
      'openai.chat',
      'openai.responses',
      'anthropic.messages',
      'gemini.generate_content',
      'openai.embeddings',
      'ark.chat'
    ],
    edges: Array.from({ length: 36 }, (_, index) => ({
      ingressProtocol: [
        'openai.chat',
        'openai.responses',
        'anthropic.messages',
        'gemini.generate_content',
        'openai.embeddings',
        'ark.chat'
      ][Math.floor(index / 6)],
      upstreamProtocol: [
        'openai.chat',
        'openai.responses',
        'anthropic.messages',
        'gemini.generate_content',
        'openai.embeddings',
        'ark.chat'
      ][index % 6],
      strategy: index === 0 ? 'native' : 'reject'
    }))
  }
}));

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: { tenantId: 'Tenant123456' } })
}));

vi.mock('@keeco/components/advanced', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/components/advanced')>();
  return {
    ...actual,
    ProtocolRouteGraphView: () => <div data-testid="protocol-route-graph-view" />
  };
});

vi.mock('@keeco/shared/hooks', () => ({
  useCatalog: () => ({
    data: catalogRows,
    isLoading: false,
    error: null,
    refetch
  }),
  useGrants: () => ({ data: [], isLoading: false, error: null }),
  useModelSpecs: () => ({ data: [], isLoading: false, error: null }),
  useProtocolSpecs: () => ({ data: [], isLoading: false, error: null }),
  useProviderRoutes: () => ({ data: [], isLoading: false, error: null, refetch }),
  useProtocolRouteGraph: () => ({
    data: protocolRouteGraphData,
    dataUpdatedAt: 1,
    isSuccess: true,
    isLoading: false,
    error: null,
    refetch
  }),
  useProviders: () => ({ data: providerRows, isLoading: false, error: null, refetch }),
  useUpdateCatalog: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useUpdateProtocolRouteGraph: () => ({ isPending: false, mutateAsync: vi.fn() }),
  useVerifyProtocolRouteGraph: () => ({ isPending: false, mutateAsync: vi.fn() })
}));

describe('ModelDetailPage', () => {
  beforeEach(() => {
    catalogRows.length = 0;
    providerRows.length = 0;
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: true,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    catalogRows.push({
      id: 'model-1',
      tenantId: 'Tenant123456',
      providerId: 'provider-1',
      modelId: 'gpt-test',
      upstreamModelId: 'gpt-test',
      upstreamModelName: 'GPT Test',
      baseModelName: 'GPT Test',
      displayName: 'GPT Test',
      modelTypes: ['chat'],
      modelFeatures: ['tools'],
      contextLength: 128000,
      modelSource: 'closed',
      priceCurrency: 'CNY',
      inputPriceCurrency: 'CNY',
      outputPriceCurrency: 'CNY',
      cachePriceCurrency: 'CNY',
      inputPriceCentsPer1k: 100,
      outputPriceCentsPer1k: 200,
      cachePriceCentsPer1k: 0,
      implicitCacheHitPriceCentsPer1k: 0,
      explicitCacheReadPriceCentsPer1k: 0,
      explicitCacheCreate5mPriceCentsPer1k: 0,
      explicitCacheCreate1hPriceCentsPer1k: 0,
      status: 'enabled'
    });
    providerRows.push({
      id: 'provider-1',
      name: 'OpenAI',
      providerKey: 'openai',
      baseUrl: 'https://api.openai.com',
      status: 'active'
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders read-only detail blocks and an edit action', () => {
    render(
      <AntdApp>
        <MemoryRouter initialEntries={['/tenant/models?tid=Tenant123456&id=model-1']}>
          <Routes>
            <Route path="/tenant/models" element={<ModelDetailPage />} />
          </Routes>
        </MemoryRouter>
      </AntdApp>
    );

    expect(screen.getAllByText('GPT Test').length).toBeGreaterThan(0);
    expect(screen.getByText('渠道配置')).toBeTruthy();
    expect(screen.getByText('模型资产')).toBeTruthy();
    expect(screen.getByText('分段计价')).toBeTruthy();
    expect(screen.queryByText('候选路由')).toBeNull();
    expect(screen.getByText('协议路由图')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '编辑' })).toHaveLength(3);
    expect(screen.getByRole('columnheader', { name: '输入 Token' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '缓存创建' })).toBeTruthy();
  });
});
