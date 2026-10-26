import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authApi, selfModelsApi, selfMaasProvidersApi } from '@keeco/shared/api';
import { ModelSetupWizard, SetupGate } from './ModelSetupGuide';
import { PersonalWelcomeFlow } from './PersonalWelcomeFlow';
import { saveModelSetup } from './modelSetup';

const nativeAgents = vi.hoisted(() => ({ ready: false }));
vi.mock('../../shared/hooks/useExternalAgents', () => ({
  useExternalAgents: () => ({
    settled: true,
    data: { agents: nativeAgents.ready ? [{ installed: true, authentication: 'signed-in' }] : [] }
  })
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: vi.fn() }));
vi.mock('@keeco/shared/hooks/useCommunityModelHub', () => ({
  useCommunityModelHub: () => ({
    data: {
      catalog: {
        providers: [
          {
            id: 'deepseek',
            name: 'DeepSeek',
            kind: 'openai_compatible',
            baseUrls: ['https://api.deepseek.com/v1']
          }
        ],
        models: [
          {
            vendor: 'deepseek',
            defaultModelId: 'deepseek-chat',
            modelIds: ['deepseek-chat'],
            displayName: 'DeepSeek Chat',
            status: 'stable'
          }
        ]
      }
    }
  })
}));
vi.mock('@keeco/shared/api', () => ({
  authApi: { workContexts: vi.fn() },
  selfModelsApi: { listExecution: vi.fn() },
  selfMaasProvidersApi: { list: vi.fn().mockResolvedValue({ data: [] }) }
}));
vi.mock('./modelSetup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./modelSetup')>()),
  saveModelSetup: vi.fn()
}));

beforeEach(() => {
  nativeAgents.ready = false;
  localStorage.clear();
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches: false,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    }))
  );
  vi.mocked(authApi.workContexts).mockResolvedValue({
    contexts: [{ tenantId: 't1', kind: 'personal', state: 'active' }]
  } as never);
  vi.mocked(selfModelsApi.listExecution).mockResolvedValue({ data: [] } as never);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function mount(explicit = false) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={qc}>
      <SetupGate
        storageKey="test-user"
        tenantId="t1"
        explicit={explicit}
        onCloseExplicit={vi.fn()}
      />
    </QueryClientProvider>
  );
  return qc;
}

describe('first-use guide eligibility', () => {
  it('lets guests inspect the page and skip, but never saves or loads private connections', () => {
    const login = vi.fn();
    const dismiss = vi.fn();
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <PersonalWelcomeFlow
          signedIn={false}
          modelState="empty"
          storageKey="guest"
          onSignIn={login}
          onDismiss={dismiss}
          onStart={vi.fn()}
        />
      </QueryClientProvider>
    );
    expect(screen.queryByRole('button', { name: '测试并保存连接' })).toBeNull();
    expect(screen.queryByLabelText('API Key')).toBeNull();
    expect(selfMaasProvidersApi.list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '登录并继续' }));
    expect(login).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: /先看看工作台/ }));
    expect(dismiss).toHaveBeenCalledOnce();
    expect(saveModelSetup).not.toHaveBeenCalled();
  });

  it('goes straight to ready when there is an authorized model', () => {
    const start = vi.fn();
    render(
      <PersonalWelcomeFlow
        signedIn
        modelState="available"
        storageKey="ready"
        onDismiss={vi.fn()}
        onStart={start}
      />
    );
    expect(screen.getByText('已有可用模型')).toBeTruthy();
    expect(screen.queryByLabelText('API Key')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /开始使用 KeeCo/ }));
    expect(start).toHaveBeenCalledOnce();
  });

  it('finishes the embedded flow without leaving its exit disabled', async () => {
    vi.mocked(saveModelSetup).mockResolvedValueOnce(undefined);
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <PersonalWelcomeFlow
          signedIn
          modelState="empty"
          storageKey="connected"
          onDismiss={vi.fn()}
          onStart={vi.fn()}
        />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }));
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'test-only-secret' } });
    expect(
      screen
        .getByRole('button', { name: '测试并保存连接' })
        .classList.contains('ant-btn-variant-text')
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '测试并保存连接' }));
    await screen.findByText('模型连接成功');
    expect(screen.getByRole('button', { name: /开始使用 KeeCo/ }).hasAttribute('disabled')).toBe(
      false
    );
  });

  it('submits preset address and protocol even when advanced settings are collapsed', async () => {
    const close = vi.fn();
    vi.mocked(saveModelSetup).mockResolvedValueOnce(undefined);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ModelSetupWizard storageKey="form-test" onClose={close} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }));
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'test-only-secret' } });
    expect(
      screen
        .getByRole('button', { name: '测试并开始使用' })
        .classList.contains('ant-btn-variant-solid')
    ).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '测试并开始使用' }));
    await screen.findByText('模型已准备好');
    expect(saveModelSetup).toHaveBeenCalledWith(
      expect.objectContaining({
        baseUrl: 'https://api.deepseek.com/v1',
        protocol: 'openai.chat',
        upstreamModelId: 'deepseek-chat',
        apiKey: 'test-only-secret'
      }),
      expect.anything(),
      expect.any(Function),
      expect.any(Function)
    );
    expect(localStorage.length).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: '开始使用' }));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('does not display raw API errors or close on a failed save', async () => {
    const close = vi.fn();
    vi.mocked(saveModelSetup).mockRejectedValueOnce(new Error('secret-upstream-response'));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ModelSetupWizard storageKey="form-error" onClose={close} />
      </QueryClientProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /DeepSeek/ }));
    fireEvent.change(screen.getByLabelText('API Key'), { target: { value: 'test-only-secret' } });
    fireEvent.click(screen.getByRole('button', { name: '测试并开始使用' }));
    await screen.findByText('配置尚未完成');
    expect(screen.queryByText('secret-upstream-response')).toBeNull();
    expect(close).not.toHaveBeenCalled();
  });

  it('opens when no model is available and remembers skip', async () => {
    mount();
    await screen.findByRole('heading', { name: '连接模型' });
    fireEvent.click(screen.getByRole('button', { name: /先看看工作台/ }));
    expect(localStorage.getItem('test-user')).toBe('dismissed');
    cleanup();
    mount();
    expect(screen.queryByRole('heading', { name: '连接模型' })).toBeNull();
  });
  it('does not prompt when a model is already authorized', async () => {
    vi.mocked(selfModelsApi.listExecution).mockResolvedValue({
      data: [{ id: 'shared-model' }]
    } as never);
    const qc = mount();
    await waitFor(() => expect(qc.isFetching()).toBe(0));
    expect(screen.queryByRole('heading', { name: '连接模型' })).toBeNull();
  });
  it('does not treat a model-list error as an empty workspace', async () => {
    vi.mocked(selfModelsApi.listExecution).mockRejectedValue(new Error('offline'));
    const qc = mount();
    await waitFor(() => expect(qc.isFetching()).toBe(0));
    expect(screen.queryByRole('heading', { name: '连接模型' })).toBeNull();
  });
  it('offers the same optional setup to enterprise members without an available model', async () => {
    vi.mocked(authApi.workContexts).mockResolvedValue({
      contexts: [{ tenantId: 't1', kind: 'organization', state: 'active' }]
    } as never);
    mount();
    await screen.findByRole('heading', { name: '连接模型' });
    expect(authApi.workContexts).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /先看看工作台/ }));
    expect(localStorage.getItem('test-user')).toBe('dismissed');
  });
  it('reopens explicitly after skipping', async () => {
    localStorage.setItem('test-user', 'dismissed');
    mount(true);
    await screen.findByRole('heading', { name: '连接模型' });
  });
});

it('does not reopen first-use setup after an existing model authorization is revoked', async () => {
  vi.mocked(selfModelsApi.listExecution).mockResolvedValue({
    data: [{ id: 'authorized-model' }]
  } as never);
  mount();
  await waitFor(() => expect(localStorage.getItem('test-user')).toBe('completed'));
  cleanup();
  vi.mocked(selfModelsApi.listExecution).mockResolvedValue({ data: [] } as never);
  mount();
  expect(screen.queryByRole('heading', { name: '连接模型' })).toBeNull();
});

it('does not require model onboarding when an installed agent already has native login', async () => {
  nativeAgents.ready = true;
  const qc = mount();
  await waitFor(() => expect(qc.isFetching()).toBe(0));
  expect(screen.queryByRole('heading', { name: '连接模型' })).toBeNull();
  await waitFor(() => expect(localStorage.getItem('test-user')).toBe('completed'));
});
