import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import type { ComponentType, ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GatewayRequestTracesPage from './GatewayRequestTracesPage';
import SpanDetailPage from './SpanDetailPage';
import TraceDetailPage from './TraceDetailPage';

const { detailTrace, refetch, statisticsRef, traces, viewport } = vi.hoisted(() => ({
  detailTrace: {
    data: undefined as Record<string, unknown> | undefined,
    isLoading: false,
    error: null as Error | null,
    refetch: vi.fn()
  },
  refetch: vi.fn(),
  statisticsRef: {
    data: undefined as Record<string, unknown> | undefined
  },
  traces: [] as Array<Record<string, unknown>>,
  viewport: { width: 1440 }
}));

vi.mock('@keeco/shared/hooks', () => ({
  useGatewayLLMContext: () => ({
    data: undefined,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn()
  }),
  useGatewayRequestTraces: () => ({
    data: { data: traces },
    isLoading: false,
    isFetching: false,
    error: null,
    refetch
  }),
  useGatewayRequestTraceStatistics: () => ({
    data: statisticsRef.data,
    isLoading: false,
    isFetching: false,
    error: null,
    refetch: vi.fn()
  }),
  useGatewayRequestTrace: () => detailTrace
}));

type MockEdgeProps = {
  id: string;
  data?: unknown;
  sourceX: number;
  sourceY: number;
  targetX: number;
  targetY: number;
  sourcePosition: string;
  targetPosition: string;
};

vi.mock('@xyflow/react', () => {
  return {
    ReactFlowProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
    ReactFlow: ({
      children,
      edges = [],
      edgeTypes = {}
    }: {
      children?: ReactNode;
      edges?: Array<{ id: string; type?: string; data?: unknown }>;
      edgeTypes?: Record<string, ComponentType<MockEdgeProps>>;
    }) => (
      <div data-testid="react-flow">
        {edges.map((edge) => {
          const EdgeComponent = edge.type ? edgeTypes[edge.type] : undefined;
          if (!EdgeComponent) return null;
          return (
            <EdgeComponent
              key={edge.id}
              id={edge.id}
              data={edge.data}
              sourceX={0}
              sourceY={0}
              targetX={100}
              targetY={0}
              sourcePosition="right"
              targetPosition="left"
            />
          );
        })}
        {children}
      </div>
    ),
    Background: () => null,
    Handle: () => null,
    BaseEdge: ({ className }: { className?: string }) => (
      <div className={className} data-testid="base-edge" />
    ),
    EdgeLabelRenderer: ({ children }: { children: ReactNode }) => <>{children}</>,
    Position: { Left: 'left', Right: 'right' },
    getSmoothStepPath: () => ['M0 0', 0, 0],
    useNodesState: (initial: unknown) => [initial, vi.fn(), vi.fn()],
    useEdgesState: (initial: unknown) => [initial, vi.fn(), vi.fn()],
    useReactFlow: () => ({ fitView: vi.fn() })
  };
});

function renderTraceStudio(initialEntry: string) {
  return render(
    <AntdApp>
      <MemoryRouter initialEntries={[initialEntry]}>
        <Routes>
          <Route path="/:console/traces" element={<GatewayRequestTracesPage />} />
          <Route path="/:console/traces/span" element={<SpanDetailPage />} />
          <Route path="/:console/traces/detail" element={<TraceDetailPage />} />
        </Routes>
      </MemoryRouter>
    </AntdApp>
  );
}

function getElement(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  if (!element) {
    throw new Error(`Element not found: ${selector}`);
  }
  return element;
}

function getRoleElement(scope: ParentNode, role: 'button' | 'tab', name: string): HTMLElement {
  const normalizedName = name.replace(/\s+/g, '');
  const selector = role === 'button' ? 'button, [role="button"]' : '[role="tab"]';
  const element = Array.from(scope.querySelectorAll<HTMLElement>(selector)).find(
    (candidate) =>
      candidate.getAttribute('aria-label')?.replace(/\s+/g, '') === normalizedName ||
      candidate.textContent?.replace(/\s+/g, '') === normalizedName
  );
  if (!element) {
    throw new Error(`${role} not found: ${name}`);
  }
  return element;
}

describe('GatewayRequestTracesPage layout', () => {
  beforeEach(() => {
    traces.length = 0;
    statisticsRef.data = undefined;
    detailTrace.data = undefined;
    detailTrace.isLoading = false;
    detailTrace.error = null;
    detailTrace.refetch.mockReset();
    refetch.mockReset();
    viewport.width = 1440;
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: String(query).includes('min-width'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn()
      }))
    );
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      get: () => viewport.width
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('uses a concise DataProTable workspace on the traces list route', () => {
    renderTraceStudio('/tenant/traces?tid=Tenant123456');

    expect(document.querySelector('.gateway-request-page')).toBeTruthy();
    expect(document.querySelector('.data-pro-table')).toBeTruthy();
    expect(screen.getByText('请求列表')).toBeTruthy();
    expect(document.querySelector('button[aria-label="刷新"]')).toBeNull();
    expect(screen.getByRole('columnheader', { name: '请求' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: '调用方' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Token' })).toBeTruthy();
    expect(screen.queryByRole('columnheader', { name: '隐式缓存命中' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: '输入 Token' })).toBeNull();
    expect(screen.queryByText('本页请求')).toBeNull();
    expect(screen.queryByText('请求详情')).toBeNull();
  });

  it('renders compact two-line cells without decorative list chrome', () => {
    traces.push({
      requestId: '20260717120000abcdef123456',
      tenantId: 'Tenant123456',
      userId: 'user-1',
      userDisplayName: '张三',
      userEmail: 'zhangsan@example.com',
      callerType: 'tl_agent',
      agentId: 'coding-api',
      clientApp: 'tl-agent',
      clientDetection: 'header',
      operation: 'chat.completions',
      platformModel: 'sophnet/gpt-5.5',
      provider: 'sophnet',
      streaming: false,
      status: 'failed',
      stage: 'completed',
      statusCode: 500,
      promptTokens: 1200,
      completionTokens: 340,
      totalTokens: 1540,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreate5mTokens: 0,
      explicitCacheCreate1hTokens: 0,
      costCents: 12,
      costCurrency: 'CNY',
      latencyMs: 120,
      createdAt: '2026-07-17T12:00:00Z',
      updatedAt: '2026-07-17T12:00:00Z',
      routeDecision: {
        gatewayRevision: '89c09c12d3f8',
        gatewayInstance: 'gateway-a'
      }
    });

    renderTraceStudio('/tenant/traces?tid=Tenant123456');

    expect(screen.getByText('TL-Agent')).toBeTruthy();
    expect(screen.getByText('coding-api')).toBeTruthy();
    expect(screen.getByText('张三')).toBeTruthy();
    expect(screen.getByText('sophnet/gpt-5.5')).toBeTruthy();
    expect(screen.getByText('sophnet')).toBeTruthy();
    expect(screen.getByText(/入 .* · 出 /)).toBeTruthy();
    expect(getRoleElement(document, 'button', '查看请求')).toBeTruthy();
    expect(document.querySelector('.gateway-icon-button')).toBeNull();
    expect(document.querySelector('.gateway-caller-cell')).toBeNull();
  });

  it('navigates to trace detail route with DataProDetail sections', () => {
    const detail = {
      requestId: '20260717120000abcdef123456',
      tenantId: 'Tenant123456',
      userId: 'user-1',
      userDisplayName: '张三',
      userEmail: 'zhangsan@example.com',
      callerType: 'tl_agent',
      agentId: 'coding-api',
      clientApp: 'tl-agent',
      clientDetection: 'header',
      operation: 'chat.completions',
      platformModel: 'sophnet/gpt-5.5',
      provider: 'sophnet',
      streaming: true,
      status: 'succeeded',
      stage: 'completed',
      statusCode: 200,
      promptTokens: 10,
      completionTokens: 20,
      totalTokens: 30,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreate5mTokens: 0,
      explicitCacheCreate1hTokens: 0,
      costCents: 1,
      costCurrency: 'CNY',
      latencyMs: 80,
      createdAt: '2026-07-17T12:00:00Z',
      updatedAt: '2026-07-17T12:00:00Z',
      spans: [
        {
          spanId: 'span-root',
          name: 'gateway.request',
          kind: 'agent_request',
          status: 'ok',
          startedAt: '2026-07-17T12:00:00Z',
          endedAt: '2026-07-17T12:00:01Z',
          durationMs: 1000
        },
        {
          spanId: 'span-llm',
          parentSpanId: 'span-root',
          name: 'llm.chat',
          kind: 'llm',
          status: 'ok',
          startedAt: '2026-07-17T12:00:00.100Z',
          endedAt: '2026-07-17T12:00:00.900Z',
          durationMs: 800,
          totalTokens: 30
        }
      ]
    };
    traces.push(detail);
    detailTrace.data = detail;

    renderTraceStudio('/console/traces?tid=Tenant123456&model=channel-model');

    fireEvent.click(getRoleElement(document, 'button', '查看请求'));

    expect(screen.getByText('返回请求列表')).toBeTruthy();
    expect(document.querySelector('.data-pro-detail-stack')).toBeTruthy();
    expect(document.querySelector('.data-pro-section')).toBeTruthy();
    expect(screen.getByText('Trace')).toBeTruthy();
    const gantt = screen.getByTestId('span-gantt-chart');
    expect(gantt.getAttribute('data-x-field')).toBe('spanKey');
    expect(gantt.getAttribute('data-y-field')).toBe('["startMs","endMs"]');
    expect(gantt.getAttribute('data-color-field')).toBe('statusTone');
    expect(gantt.querySelector('[data-gantt-span="span-root"]')?.getAttribute('data-range')).toBe(
      '0:1000'
    );
    expect(gantt.querySelector('[data-gantt-span="span-llm"]')?.getAttribute('data-range')).toBe(
      '100:900'
    );
    expect(screen.getAllByText('gateway.request').length).toBeGreaterThan(0);
    expect(screen.getAllByText('llm.chat').length).toBeGreaterThan(0);
    expect(screen.getByText(/时间窗/)).toBeTruthy();
    expect(screen.getByLabelText('Trace Span 甘特图')).toBeTruthy();
    expect(screen.getByLabelText('Trace Span 调用树')).toBeTruthy();
    const workspace = getElement('.gateway-trace-workspace');
    expect(getRoleElement(workspace, 'tab', '时间轴')).toBeTruthy();
    expect(getRoleElement(workspace, 'tab', '甘特')).toBeTruthy();
    expect(workspace).toBeTruthy();
    expect(document.querySelector('.gateway-span-tree-column')).toBeTruthy();
    expect(document.querySelector('.gateway-span-tree-lane')).toBeTruthy();
    expect(
      document.querySelector('[data-timeline-span="span-llm"]')?.getAttribute('data-span-depth')
    ).toBe('1');
    expect(
      document.querySelector('[data-timeline-span="span-root"]')?.getAttribute('data-child-count')
    ).toBe('1');
    expect(getRoleElement(workspace, 'button', '全部折叠')).toBeTruthy();
    fireEvent.click(getRoleElement(workspace, 'button', '全部折叠'));
    expect(document.querySelector('[data-timeline-span="span-llm"]')).toBeNull();
    fireEvent.click(getRoleElement(workspace, 'button', '全部展开'));
    expect(document.querySelector('[data-timeline-span="span-llm"]')).toBeTruthy();
    expect(screen.queryByText('点击 Span 打开独立详情页')).toBeNull();
    expect(document.querySelector('.gateway-trace-span-detail')).toBeTruthy();
    const spanDetail = getElement('.gateway-trace-span-detail');
    expect(getRoleElement(spanDetail, 'tab', '属性')).toBeTruthy();
    expect(getRoleElement(spanDetail, 'button', '独立页打开')).toBeTruthy();
    expect(screen.getByText('更多信息')).toBeTruthy();
    const moreInformation = getElement('.gateway-trace-more');
    expect(getRoleElement(moreInformation, 'tab', '输入输出')).toBeTruthy();
    expect(getRoleElement(moreInformation, 'tab', '原始上下文')).toBeTruthy();
    expect(getRoleElement(moreInformation, 'tab', '记录信息')).toBeTruthy();

    fireEvent.click(getRoleElement(spanDetail, 'button', '独立页打开'));
    expect(screen.getByText('步骤详情')).toBeTruthy();
    expect(screen.getByText('调用关系')).toBeTruthy();
    const listHref = screen.getByRole('link', { name: '请求列表' }).getAttribute('href')!;
    const listUrl = new URL(listHref, 'https://localhost');
    expect(listUrl.pathname).toBe('/console/traces');
    expect(listUrl.searchParams.get('model')).toBe('channel-model');
    expect(document.querySelector('.gateway-span-detail-stats')).toBeTruthy();
  });

  it('exposes the complete request record through task-oriented tabs and raw JSON', () => {
    const completeSpan = {
      traceId: 'trace-complete-123456',
      spanId: 'span-complete-llm',
      parentSpanId: 'span-upstream-parent',
      name: 'llm.complete',
      kind: 'llm',
      status: 'failed',
      message: '模型调用失败',
      startedAt: '2026-07-17T12:00:00.100Z',
      endedAt: '2026-07-17T12:00:01.100Z',
      durationMs: 1000,
      attributes: { retryCount: 1, modelRequest: { temperature: 0.7 } },
      errorReason: 'provider_error',
      errorMessage: '上游返回错误',
      promptTokens: 1200,
      completionTokens: 0,
      totalTokens: 1200,
      cachedTokens: 600,
      costCents: 64,
      costCurrency: 'CNY'
    };
    const detail = {
      requestId: '20260717120000complete123456',
      traceId: 'trace-complete-123456',
      tenantId: 'TenantFull001',
      userId: 'user-complete-1',
      userDisplayName: '完整记录用户',
      userEmail: 'complete@example.com',
      teamId: 'team-observability',
      instanceId: 'instance-gateway-a',
      modelCatalogId: 'catalog-gpt-5-5',
      providerId: 'provider-sophnet',
      clientId: 'client-production-key',
      clientKind: 'api_key',
      clientLabel: '生产调用密钥',
      clientApp: 'tl-agent',
      clientVersion: 'client-version-2.4.1',
      clientDetection: 'header',
      applicationId: 'application-coding',
      appKind: 'agent',
      callerType: 'tl_agent',
      agentId: 'coding-api',
      agentName: 'Coding Agent',
      callerName: 'TL-Agent Runtime',
      callerRuntime: 'node-22',
      operation: 'chat.completions',
      streaming: true,
      provider: 'sophnet',
      modelId: 'model-gpt-5-5',
      modelName: 'GPT-5.5',
      platformModel: 'sophnet/gpt-5.5',
      upstreamModel: 'gpt-5.5-2026-07-01',
      routeDecision: {
        gatewayRevision: 'revision-complete',
        gatewayInstance: 'gateway-a',
        strategy: 'weighted'
      },
      status: 'succeeded',
      stage: 'completed',
      statusCode: 200,
      requestSnapshot: { messageCount: 4, toolCount: 2 },
      responseSnapshot: { finishReason: 'stop', statusCode: 200 },
      stageEvents: [],
      spans: [completeSpan],
      promptTokens: 1200,
      completionTokens: 340,
      totalTokens: 1540,
      cachedTokens: 600,
      implicitCacheHitTokens: 500,
      explicitCacheReadTokens: 100,
      explicitCacheCreate5mTokens: 20,
      explicitCacheCreate1hTokens: 10,
      costCents: 128,
      costCurrency: 'CNY',
      latencyMs: 1420,
      createdAt: '2026-07-17T12:00:00Z',
      updatedAt: '2026-07-17T12:00:01Z',
      completedAt: '2026-07-17T12:00:01.420Z'
    };
    traces.push(detail);
    detailTrace.data = detail;

    renderTraceStudio(
      '/tenant/traces/detail?tid=Tenant123456&request=20260717120000complete123456'
    );

    expect(screen.getByText('返回请求列表')).toBeTruthy();
    expect(screen.getByText('更多信息')).toBeTruthy();
    expect(document.querySelector('.gateway-trace-span-detail')).toBeTruthy();

    const spanDetail = getElement('.gateway-trace-span-detail');
    fireEvent.click(getRoleElement(spanDetail, 'tab', '原始'));
    const rawSpan = document.querySelector('.gateway-trace-span-detail .gateway-json-preview');
    expect(rawSpan).toBeTruthy();
    for (const key of Object.keys(completeSpan)) {
      expect(rawSpan?.textContent).toContain(`"${key}"`);
    }

    const moreInformation = getElement('.gateway-trace-more');
    fireEvent.click(getRoleElement(moreInformation, 'tab', '记录信息'));
    const traceRecord = getElement('.gateway-trace-record');
    expect(screen.getByText('TenantFull001')).toBeTruthy();
    expect(screen.getByText('team-observability')).toBeTruthy();
    expect(screen.getByText('instance-gateway-a')).toBeTruthy();

    fireEvent.click(getRoleElement(traceRecord, 'tab', '调用方'));
    expect(screen.getByText('client-version-2.4.1')).toBeTruthy();
    expect(screen.getByText('application-coding')).toBeTruthy();
    expect(screen.getByText('node-22')).toBeTruthy();

    fireEvent.click(getRoleElement(traceRecord, 'tab', '模型与路由'));
    expect(screen.getByText('catalog-gpt-5-5')).toBeTruthy();
    expect(screen.getByText('provider-sophnet')).toBeTruthy();
    expect(document.querySelector('.gateway-trace-record')?.textContent).toContain(
      'gpt-5.5-2026-07-01'
    );
    expect(document.querySelector('.gateway-trace-route-decision')).toBeTruthy();
    fireEvent.click(screen.getByText('原始路由决策'));
    expect(
      document.querySelector('.gateway-trace-route-decision .gateway-json-preview')
    ).toBeTruthy();

    fireEvent.click(getRoleElement(traceRecord, 'tab', '用量与时间'));
    expect(document.querySelector('.gateway-trace-record')?.textContent).toContain('1,540.00');
    expect(document.querySelector('.gateway-trace-record')?.textContent).toContain('1.42 s');
    expect(document.querySelector('.gateway-trace-record')?.textContent).toContain(
      '显式缓存创建（5 分钟）'
    );
    expect(document.querySelector('.gateway-trace-record')?.textContent).toContain(
      '显式缓存创建（1 小时）'
    );

    fireEvent.click(getRoleElement(traceRecord, 'tab', '完整记录'));
    const rawRecord = document.querySelector(
      '.gateway-trace-record [role="tabpanel"][aria-hidden="false"] .gateway-json-preview'
    );
    expect(rawRecord).toBeTruthy();
    for (const key of Object.keys(detail)) {
      expect(rawRecord?.textContent).toContain(`"${key}"`);
    }
  });

  it('colors the highlighted route by actual channel call outcome', () => {
    const detail = {
      requestId: '20260717120000providerfail123',
      tenantId: 'Tenant123456',
      userId: 'user-1',
      userDisplayName: '张三',
      provider: 'SophNet',
      providerId: 'Ru3Z9k5dc7jU',
      modelCatalogId: '4D5MYLCaPgy',
      modelId: 'sophnet/MiniMax-M3',
      modelName: 'sophnet/MiniMax-M3',
      platformModel: 'sophnet/MiniMax-M3',
      upstreamModel: 'MiniMax-M3',
      clientApp: 'codex',
      clientDetection: 'header',
      operation: 'responses',
      streaming: true,
      status: 'failed',
      stage: 'completed',
      statusCode: 502,
      errorReason: 'provider_error',
      errorMessage: 'upstream provider failed',
      routeDecision: {
        ingressProtocol: 'openai.responses',
        upstreamProtocol: 'openai.chat',
        strategy: 'pass',
        protocolMode: 'translated',
        routingAttempts: [
          {
            order: 1,
            phase: 'edge',
            ingressProtocol: 'openai.responses',
            upstreamProtocol: 'openai.chat',
            strategy: 'pass',
            outcome: 'selected',
            reason: 'selected'
          },
          {
            order: 2,
            phase: 'channel',
            ingressProtocol: 'openai.responses',
            upstreamProtocol: 'openai.chat',
            strategy: 'pass',
            outcome: 'failed',
            reason: 'provider_error',
            channel: 'SophNet'
          }
        ]
      },
      promptTokens: 10,
      completionTokens: 0,
      totalTokens: 10,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreate5mTokens: 0,
      explicitCacheCreate1hTokens: 0,
      costCents: 0,
      costCurrency: 'CNY',
      latencyMs: 120,
      createdAt: '2026-07-17T12:00:00Z',
      updatedAt: '2026-07-17T12:00:01Z',
      completedAt: '2026-07-17T12:00:01Z'
    };
    traces.push(detail);
    detailTrace.data = detail;

    renderTraceStudio(
      '/tenant/traces/detail?tid=Tenant123456&request=20260717120000providerfail123'
    );
    fireEvent.click(getRoleElement(getElement('.gateway-trace-more'), 'tab', '记录信息'));
    fireEvent.click(getRoleElement(getElement('.gateway-trace-record'), 'tab', '模型与路由'));

    const routePanel = document.querySelector('.gateway-trace-route-decision');
    expect(routePanel?.textContent).toContain('edge · 已选中');
    expect(routePanel?.textContent).toContain('channel · 失败');
    expect(routePanel?.textContent).toContain('provider_error');
    expect(document.querySelector('.protocol-route-flow__edge-path--verify-failed')).toBeTruthy();
    expect(document.querySelector('.protocol-route-flow__deny')).toBeTruthy();
  });

  it('uses an Ant Timeline when only legacy stage events are available', () => {
    const detail = {
      requestId: '20260717120000legacy123456',
      tenantId: 'Tenant123456',
      userId: 'user-1',
      clientApp: 'tl-agent',
      clientDetection: 'header',
      operation: 'chat.completions',
      platformModel: 'sophnet/gpt-5.5',
      streaming: false,
      status: 'succeeded',
      stage: 'completed',
      statusCode: 200,
      promptTokens: 10,
      completionTokens: 20,
      totalTokens: 30,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreate5mTokens: 0,
      explicitCacheCreate1hTokens: 0,
      costCents: 1,
      costCurrency: 'CNY',
      latencyMs: 80,
      createdAt: '2026-07-17T12:00:00Z',
      updatedAt: '2026-07-17T12:00:00Z',
      stageEvents: [
        {
          stage: 'authentication',
          status: 'succeeded',
          latencyMs: 8,
          at: '2026-07-17T12:00:00Z'
        },
        {
          stage: 'model_inference',
          status: 'succeeded',
          latencyMs: 72,
          at: '2026-07-17T12:00:00.008Z'
        }
      ]
    };
    traces.push(detail);
    detailTrace.data = detail;

    renderTraceStudio('/tenant/traces/detail?tid=Tenant123456&request=20260717120000legacy123456');

    const timeline = screen.getByLabelText('请求阶段时间线');
    expect(timeline.querySelector('.ant-timeline')).toBeTruthy();
    expect(screen.getByText('authentication')).toBeTruthy();
    expect(screen.getByText('model_inference')).toBeTruthy();
    expect(screen.queryByTestId('span-gantt-chart')).toBeNull();
  });

  it('uses an error Alert for failed request diagnostics', () => {
    const detail = {
      requestId: '20260717120000failed123456',
      tenantId: 'Tenant123456',
      userId: 'user-1',
      clientApp: 'tl-agent',
      clientDetection: 'header',
      operation: 'chat.completions',
      platformModel: 'sophnet/gpt-5.5',
      streaming: false,
      status: 'failed',
      stage: 'completed',
      statusCode: 504,
      errorReason: 'upstream_timeout',
      errorMessage: '上游模型在超时时间内未响应',
      promptTokens: 10,
      completionTokens: 0,
      totalTokens: 10,
      cachedTokens: 0,
      implicitCacheHitTokens: 0,
      explicitCacheReadTokens: 0,
      explicitCacheCreate5mTokens: 0,
      explicitCacheCreate1hTokens: 0,
      costCents: 0,
      costCurrency: 'CNY',
      latencyMs: 30_000,
      createdAt: '2026-07-17T12:00:00Z',
      updatedAt: '2026-07-17T12:00:30Z'
    };
    traces.push(detail);
    detailTrace.data = detail;

    renderTraceStudio('/tenant/traces/detail?tid=Tenant123456&request=20260717120000failed123456');

    const alert = document.querySelector('.gateway-trace-error.ant-alert-error');
    expect(alert).toBeTruthy();
    expect(alert?.textContent).toContain('upstream_timeout');
    expect(alert?.textContent).toContain('上游模型在超时时间内未响应');
  });
});
