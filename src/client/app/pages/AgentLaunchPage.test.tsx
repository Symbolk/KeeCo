import { App as AntdApp } from 'antd';
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, type InitialEntry } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AaasAgentView, AgentLaunchContext, AgentLaunchResult } from '@tlaic/shared/api';
import AgentLaunchPage from './AgentLaunchPage';

const authMock = vi.hoisted(() => ({
  status: 'authenticated'
}));

const sharedMock = vi.hoisted(() => ({
  useAaasAgents: vi.fn(),
  useLaunchAgent: vi.fn()
}));

vi.mock('@tlaic/shared/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/auth')>();
  return {
    ...actual,
    useAuth: () => ({
      status: authMock.status,
      user: authMock.status === 'authenticated' ? { name: 'Tester' } : null
    }),
    useAuthChallenge: () => ({
      loginOpen: false,
      requestLogin: vi.fn(),
      closeLogin: vi.fn()
    })
  };
});

vi.mock('@tlaic/shared/hooks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@tlaic/shared/hooks')>();
  return {
    ...actual,
    useAaasAgents: sharedMock.useAaasAgents,
    useLaunchAgent: sharedMock.useLaunchAgent
  };
});

const tlClawAgent = agentView({
  id: 'ta-tlclaw',
  tenantAgentId: 'ta-tlclaw',
  key: 'tl_claw',
  name: 'TL-Claw',
  subtitle: '企业智能体工作台',
  launchRoute: '/agent-runtime'
});

const clawResult = launchResult();

describe('AgentLaunchPage', () => {
  const launchMutate = vi.fn<(id: string) => Promise<AgentLaunchResult>>();
  const refetchAgents = vi.fn();

  beforeEach(() => {
    authMock.status = 'authenticated';
    const getComputedStyle = window.getComputedStyle.bind(window);
    vi.stubGlobal('getComputedStyle', (element: Element) => getComputedStyle(element));
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: false,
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
      class ResizeObserverMock {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );

    sharedMock.useAaasAgents.mockReturnValue({
      data: [tlClawAgent],
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: refetchAgents
    });
    sharedMock.useLaunchAgent.mockReturnValue({
      mutateAsync: launchMutate,
      isPending: false
    });
    launchMutate.mockResolvedValue(clawResult);
    refetchAgents.mockResolvedValue({ data: [tlClawAgent] });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders the navigation summary immediately while catalog access is resolving', () => {
    sharedMock.useAaasAgents.mockReturnValue({
      data: undefined,
      isLoading: true,
      isFetching: true,
      error: null,
      refetch: refetchAgents
    });

    renderPage({
      pathname: '/market/agents/launch/ta-tlclaw',
      state: {
        agent: {
          id: 'ta-tlclaw',
          name: 'TL-Claw',
          subtitle: '企业智能体工作台'
        }
      }
    });

    expect(screen.getByRole('status', { name: '正在确认 TL-Claw' })).toBeTruthy();
    const steps = screen.getByLabelText('智能体启动进度');
    expect(steps.textContent).toContain('确认智能体');
    expect(steps.textContent).toContain('准备入口');
    expect(steps.textContent).toContain('进入智能体');
    expect(steps.querySelector('.ant-steps-item-process')?.textContent).toContain('确认智能体');
    expect(launchMutate).not.toHaveBeenCalled();
  });

  it('launches once after access resolves and enters the internal destination', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const pending = deferred<AgentLaunchResult>();
    launchMutate.mockReturnValueOnce(pending.promise);

    renderPage({
      pathname: '/market/agents/launch/ta-tlclaw',
      state: { agent: { id: 'ta-tlclaw', name: 'TL-Claw' } }
    });

    await waitFor(() => expect(launchMutate).toHaveBeenCalledTimes(1));
    expect(launchMutate).toHaveBeenCalledWith('ta-tlclaw');
    expect(screen.getByRole('status', { name: '正在准备 TL-Claw' })).toBeTruthy();
    expect(
      screen.getByLabelText('智能体启动进度').querySelector('.ant-steps-item-process')?.textContent
    ).toContain('准备入口');

    await act(async () => {
      pending.resolve(clawResult);
      await pending.promise;
    });

    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain(
        '/workspace?installation=ta-tlclaw'
      )
    );
    expect(screen.getByTestId('location-state').textContent).toBe(
      JSON.stringify({
        agentLaunch: {
          source: 'agent-center',
          agentId: 'ta-tlclaw',
          agentName: 'TL-Claw',
          enteredAt: 1_000
        }
      })
    );
  });

  it('enters the native Agent page for a platform release', async () => {
    launchMutate.mockResolvedValueOnce(
      launchResult({ context: launchContext({ executionMode: 'platform' }) })
    );

    renderPage('/market/agents/launch/ta-tlclaw');

    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain('/agent?id=ta-tlclaw')
    );
    expect(screen.getByTestId('location').textContent).toBe('/agent?id=ta-tlclaw');
    expect(screen.getByTestId('location-state').textContent).toContain(
      '"runtimeSessionId":"session-1"'
    );
  });

  it('does not duplicate the launch request when strict effects replay', async () => {
    const pending = deferred<AgentLaunchResult>();
    launchMutate.mockReturnValueOnce(pending.promise);

    renderPage('/market/agents/launch/ta-tlclaw', true);

    await waitFor(() => expect(launchMutate).toHaveBeenCalledTimes(1));

    await act(async () => {
      pending.resolve(clawResult);
      await pending.promise;
    });

    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain(
        '/workspace?installation=ta-tlclaw'
      )
    );
  });

  it('keeps a launch failure on the transition page and retries from there', async () => {
    launchMutate
      .mockRejectedValueOnce(new Error('运行资源暂不可用'))
      .mockResolvedValueOnce(clawResult);

    renderPage('/market/agents/launch/ta-tlclaw');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('运行资源暂不可用');
    expect(screen.getByTestId('location').textContent).toBe('/market/agents/launch/ta-tlclaw');
    expect(document.querySelector('.agent-launch-page-failed')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '重新尝试' }));

    await waitFor(() => expect(launchMutate).toHaveBeenCalledTimes(2));
    await waitFor(() =>
      expect(screen.getByTestId('location').textContent).toContain(
        '/workspace?installation=ta-tlclaw'
      )
    );
  });

  it('renders launch failures as a borderless status composition', async () => {
    launchMutate.mockRejectedValueOnce(new Error('运行资源暂不可用'));

    renderPage('/market/agents/launch/ta-tlclaw');

    await screen.findByRole('alert');

    const launchRegion = screen.getByRole('region', { name: 'TL-Claw 启动状态' });
    expect(launchRegion.classList.contains('ant-card')).toBe(false);
    expect(
      screen.getByRole('button', { name: '返回智能体中心' }).classList.contains('ant-btn-text')
    ).toBe(true);
  });

  it('presents runtime failures as a readable Chinese reason with a support code', async () => {
    launchMutate.mockRejectedValueOnce(
      new Error('Agent runtime is unavailable. [aaas_runtime_unavailable]')
    );

    renderPage('/market/agents/launch/ta-tlclaw');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('智能体运行服务暂不可用');
    expect(alert.textContent).toContain('错误代码：aaas_runtime_unavailable');
    expect(alert.textContent).not.toContain('Agent runtime is unavailable');
  });

  it('does not launch an inaccessible agent and can return to the catalog', async () => {
    sharedMock.useAaasAgents.mockReturnValue({
      data: [],
      isLoading: false,
      isFetching: false,
      error: null,
      refetch: refetchAgents
    });

    renderPage('/market/agents/launch/ta-missing');

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('当前无法访问此智能体');
    expect(launchMutate).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '返回智能体中心' }));

    expect(screen.getByTestId('location').textContent).toBe('/market/agents');
  });

  it('requires hostname confirmation before entering a cross-origin agent', async () => {
    launchMutate.mockResolvedValueOnce(
      launchResult({
        targetUrl: 'https://agent.example.com/workspace' as AgentLaunchResult['targetUrl'],
        routePath: '' as AgentLaunchResult['routePath']
      })
    );

    renderPage('/market/agents/launch/ta-tlclaw');

    const dialog = await screen.findByRole('dialog');
    expect(dialog.textContent).toContain('即将离开当前站点');
    expect(dialog.textContent).toContain('agent.example.com');
    expect(screen.getByTestId('location').textContent).toBe('/market/agents/launch/ta-tlclaw');
  });
});

function renderPage(initialEntry: InitialEntry, strict = false) {
  const content = (
    <AntdApp>
      <Routes>
        <Route path="/market/agents/launch/:agentId" element={<AgentLaunchPage />} />
        <Route path="/market/agents" element={<div>智能体中心</div>} />
        <Route path="/workspace/:installationId" element={<div>Agent workspace</div>} />
      </Routes>
      <LocationProbe />
    </AntdApp>
  );

  return render(
    <MemoryRouter initialEntries={[initialEntry]}>
      {strict ? <StrictMode>{content}</StrictMode> : content}
    </MemoryRouter>
  );
}

function LocationProbe() {
  const location = useLocation();
  return (
    <>
      <output data-testid="location">{location.pathname + location.search}</output>
      <output data-testid="location-state">{JSON.stringify(location.state)}</output>
    </>
  );
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function launchContext(overrides: Partial<AgentLaunchContext> = {}): AgentLaunchContext {
  return {
    targetKind: 'installation',
    installationId: 'ta-tlclaw',
    agentId: 'agt-tlclaw',
    environmentId: 'env-1',
    deploymentRevisionId: 'dr-1',
    deploymentRevisionDigest: 'dr-digest',
    runtimeRevisionId: 'rr-1',
    runtimeRevisionDigest: 'rr-digest',
    executionMode: 'sandbox',
    runtimeSessionId: 'session-1',
    conversationId: 'conv-1',
    triggerId: 'trigger-1',
    triggerKind: 'manual',
    ...overrides
  };
}

function launchResult(overrides: Partial<AgentLaunchResult> = {}): AgentLaunchResult {
  return {
    requestId: 'req-1',
    agentId: 'agt-tlclaw',
    installationId: 'ta-tlclaw',
    targetId: 'ta-tlclaw',
    targetKind: 'installation',
    launchMode: 'internal_route',
    targetUrl: '/agent-runtime',
    routePath: '/agent-runtime',
    context: launchContext(),
    status: 'ready',
    ...overrides
  };
}

function agentView(overrides: Partial<AaasAgentView>): AaasAgentView {
  return {
    id: 'ta-agent',
    tenantAgentId: 'ta-agent',
    agentDefinitionId: 'agt-agent',
    agentReleaseId: 'rel-agent',
    key: 'agent',
    name: 'Agent',
    subtitle: 'Agent workspace',
    description: 'Agent description',
    plugin: 'office',
    department: 'platform',
    source: 'official',
    publisher: 'Platform',
    icon: 'bot',
    accent: '#1677ff',
    rating: 0,
    tags: ['办公'],
    listTags: ['official'],
    usageCount: 0,
    favorite: false,
    launchMode: 'internal_route',
    launchRoute: '/agent-runtime',
    launchQuery: {},
    status: 'enabled',
    tenantStatus: 'enabled',
    sortOrder: 0,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...overrides
  };
}
