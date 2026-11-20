import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import {
  ProviderAppSelectionDialog,
  ProviderAuthMethodSelection
} from './ProviderAppSelectionDialog';
import type { ProviderAppView, ProviderCatalogEntry } from './connectionAttempt';

const mocks = vi.hoisted(() => ({ save: vi.fn(), methods: vi.fn() }));
vi.mock('./connectionAttempt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./connectionAttempt')>()),
  savePersonalProviderApp: mocks.save,
  listProviderAppAuthMethods: mocks.methods
}));

function providerOf(overrides: Partial<ProviderCatalogEntry> = {}): ProviderCatalogEntry {
  return {
    providerId: 'github',
    title: 'GitHub',
    manifest: {
      id: 'github',
      title: 'GitHub',
      appTypes: ['personal'],
      clientTypes: ['public'],
      authMethods: ['device-code'],
      scopes: {},
      endpoints: { origins: [] }
    },
    connectors: [],
    authMethods: [{ id: 'device-code', available: true }],
    available: true,
    reason: null,
    ...overrides
  };
}

function appOf(overrides: Partial<ProviderAppView> = {}): ProviderAppView {
  return {
    appId: 'app-1',
    providerId: 'github',
    appType: 'personal',
    clientType: 'public',
    tenantId: null,
    clientId: 'my-client-id',
    redirectUris: [],
    status: 'active',
    ...overrides
  };
}

function renderDialog(props: Partial<Parameters<typeof ProviderAppSelectionDialog>[0]> = {}) {
  return render(
    <ProviderAppSelectionDialog
      open
      onClose={vi.fn()}
      provider={providerOf()}
      apps={[]}
      appsLoading={false}
      onConnect={vi.fn()}
      {...props}
    />
  );
}

beforeEach(() => {
  mocks.save.mockReset();
  mocks.methods.mockReset().mockImplementation(async (providerId, appId) => ({
    providerId,
    appId,
    connectionId: null,
    methods: [{ id: 'device-code', available: true, requiredScopes: [], reason: null }]
  }));
});

it('requires an explicit identity method when the selected app supports both user and app authorization', async () => {
  const onConnect = vi.fn();
  mocks.methods.mockResolvedValue({
    appId: 'app-1',
    providerId: 'github',
    connectionId: null,
    methods: [
      { id: 'device-code', available: true, requiredScopes: [], reason: null },
      { id: 'client-credentials', available: true, requiredScopes: [], reason: null }
    ]
  });
  renderDialog({ apps: [appOf()], onConnect });
  fireEvent.click(screen.getByRole('button', { name: '连接' }));
  fireEvent.click(await screen.findByRole('radio', { name: '应用身份授权' }));
  expect(onConnect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '继续授权' }));
  expect(onConnect).toHaveBeenCalledWith('app-1', 'client-credentials', []);
});

it('shows the selected method scopes with business scopes and waits for confirmation before starting', async () => {
  mocks.methods.mockResolvedValue({
    appId: 'app-1',
    providerId: 'github',
    connectionId: null,
    methods: [
      { id: 'client-credentials', available: true, requiredScopes: ['tenant:read'], reason: null }
    ]
  });
  const onSelect = vi.fn();
  render(
    <ProviderAuthMethodSelection
      providerId="github"
      appId="app-1"
      requestedScopes={['documents:read']}
      scopeTitles={{ 'tenant:read': '读取所属企业', 'documents:read': '读取文档' }}
      onSelect={onSelect}
      onClose={vi.fn()}
    />
  );
  await screen.findByText('读取所属企业');
  expect(screen.getByText('读取文档')).toBeTruthy();
  expect(onSelect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '继续授权' }));
  expect(onSelect).toHaveBeenCalledWith('client-credentials', ['tenant:read', 'documents:read']);
});

it('retains a saved app after method discovery fails and retries discovery without registering it twice', async () => {
  const onConnect = vi.fn();
  mocks.save.mockResolvedValue({ app: appOf({ appId: 'saved-app' }) });
  mocks.methods.mockRejectedValueOnce(new Error('授权方式读取失败'));
  renderDialog({ provider: providerOf({ personalAppClientTypes: ['public'] }), onConnect });
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'saved-client' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await screen.findByText('授权方式读取失败');
  expect(onConnect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('saved-app', 'device-code', []));
  expect(mocks.save).toHaveBeenCalledTimes(1);
});

it('aborts old method reads when switching apps and does not start the old single available method', async () => {
  let finish!: (value: unknown) => void;
  let signal!: AbortSignal;
  mocks.methods
    .mockImplementationOnce((_provider, _app, options) => {
      signal = options.signal;
      return new Promise((resolve) => {
        finish = resolve;
      });
    })
    .mockResolvedValueOnce({ appId: 'new', providerId: 'github', connectionId: null, methods: [] });
  const onSelect = vi.fn();
  const view = render(
    <ProviderAuthMethodSelection
      providerId="github"
      appId="old"
      onSelect={onSelect}
      onClose={vi.fn()}
    />
  );
  view.rerender(
    <ProviderAuthMethodSelection
      providerId="github"
      appId="new"
      onSelect={onSelect}
      onClose={vi.fn()}
    />
  );
  await screen.findByText('暂无可用授权方式。');
  expect(signal.aborted).toBe(true);
  await act(async () =>
    finish({
      appId: 'old',
      providerId: 'github',
      connectionId: null,
      methods: [{ id: 'client-credentials', available: true, requiredScopes: [], reason: null }]
    })
  );
  expect(onSelect).not.toHaveBeenCalled();
});

it('blocks a stale choice immediately on refresh and does not auto-select an unknown method', async () => {
  mocks.methods
    .mockResolvedValueOnce({
      appId: 'app-1',
      providerId: 'github',
      connectionId: null,
      methods: [
        { id: 'device-code', available: true, requiredScopes: [], reason: null },
        { id: 'client-credentials', available: true, requiredScopes: [], reason: null }
      ]
    })
    .mockResolvedValueOnce({
      appId: 'app-1',
      providerId: 'github',
      connectionId: null,
      methods: [{ id: 'future-method', available: true, requiredScopes: [], reason: null }]
    });
  const onSelect = vi.fn();
  render(
    <ProviderAuthMethodSelection
      providerId="github"
      appId="app-1"
      onSelect={onSelect}
      onClose={vi.fn()}
    />
  );
  fireEvent.click(await screen.findByRole('radio', { name: '应用身份授权' }));
  const submit = screen.getByRole('button', { name: '继续授权' });
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    fireEvent.click(submit);
  });
  await screen.findByText('不支持的授权方式');
  expect(onSelect).not.toHaveBeenCalled();
  expect((screen.getByRole('button', { name: '继续授权' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});

it('registers a personal app with the exact contract body and connects with the saved appId', async () => {
  const onConnect = vi.fn();
  const onAppSaved = vi.fn();
  mocks.save.mockResolvedValue({ app: appOf({ appId: 'app-new' }) });
  renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public'] }),
    onConnect,
    onAppSaved
  });

  expect(screen.queryByRole('button', { name: '连接' })).toBeNull();
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-oauth-app' } });
  // 目录只允许公共客户端：没有秘密输入、类型选择和回调地址字段。
  expect(screen.queryByLabelText('客户端秘密')).toBeNull();
  expect(screen.queryByLabelText('客户端类型')).toBeNull();
  expect(screen.queryByLabelText(/回调地址/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('app-new', 'device-code', []));
  expect(mocks.save).toHaveBeenCalledWith({
    providerId: 'github',
    clientType: 'public',
    clientId: 'my-oauth-app',
    redirectUris: []
  });
  expect(onAppSaved).toHaveBeenCalled();
});

it('collects real redirect URIs when the provider offers OAuth authorization code', async () => {
  const onConnect = vi.fn();
  mocks.save.mockResolvedValue({ app: appOf({ appId: 'app-pkce' }) });
  renderDialog({
    provider: providerOf({
      personalAppClientTypes: ['public'],
      authMethods: [
        { id: 'oauth-pkce', available: true },
        { id: 'device-code', available: true }
      ]
    }),
    onConnect
  });

  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-oauth-app' } });
  const redirects = screen.getByLabelText(/回调地址/);
  fireEvent.change(redirects, {
    target: { value: 'https://app.example/callback\nhttps://app.example/other\n\n' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('app-pkce', 'device-code', []));
  expect(mocks.save).toHaveBeenCalledWith({
    providerId: 'github',
    clientType: 'public',
    clientId: 'my-oauth-app',
    redirectUris: ['https://app.example/callback', 'https://app.example/other']
  });
});

it('rejects malformed redirect URIs without submitting', async () => {
  renderDialog({
    provider: providerOf({
      personalAppClientTypes: ['public'],
      authMethods: [{ id: 'oauth-pkce', available: true }]
    }),
    onConnect: vi.fn()
  });
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-oauth-app' } });
  fireEvent.change(screen.getByLabelText(/回调地址/), { target: { value: 'not-a-url' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  expect(await screen.findByText('回调地址格式无效。')).toBeTruthy();
  expect(mocks.save).not.toHaveBeenCalled();
});

it('still collects redirect URIs when oauth-pkce is declared but not yet available', async () => {
  const onConnect = vi.fn();
  mocks.save.mockResolvedValue({ app: appOf({ appId: 'app-first' }) });
  renderDialog({
    provider: providerOf({
      personalAppClientTypes: ['public'],
      // 首次登记前没有任何应用：available=false，但授权码方式要求
      // 回调地址，不能据此隐藏必需字段。
      authMethods: [{ id: 'oauth-pkce', available: false }]
    }),
    onConnect
  });
  expect(screen.getByLabelText(/回调地址/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-oauth-app' } });
  fireEvent.change(screen.getByLabelText(/回调地址/), {
    target: { value: 'https://app.example/callback' }
  });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('app-first', 'device-code', []));
  expect(mocks.save).toHaveBeenCalledWith({
    providerId: 'github',
    clientType: 'public',
    clientId: 'my-oauth-app',
    redirectUris: ['https://app.example/callback']
  });
});

it('keeps the draft and does not connect when saving fails', async () => {
  const onConnect = vi.fn();
  mocks.save.mockRejectedValue(new Error('登记暂时不可用'));
  renderDialog({ provider: providerOf({ personalAppClientTypes: ['public'] }), onConnect });

  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-oauth-app' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText('登记暂时不可用')).toBeTruthy();
  expect((screen.getByLabelText('客户端 ID') as HTMLInputElement).value).toBe('my-oauth-app');
  expect(onConnect).not.toHaveBeenCalled();

  mocks.save.mockResolvedValue({ app: appOf({ appId: 'app-retry' }) });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('app-retry', 'device-code', []));
  expect(mocks.save).toHaveBeenCalledTimes(2);
});

it('shows the secret field only for confidential clients and requires it', async () => {
  const onConnect = vi.fn();
  mocks.save.mockResolvedValue({ app: appOf({ appId: 'app-c', clientType: 'confidential' }) });
  renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public', 'confidential'] }),
    onConnect
  });

  fireEvent.click(screen.getByRole('radio', { name: /机密客户端/ }));
  const secret = screen.getByLabelText('客户端秘密');
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-app' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(mocks.save).not.toHaveBeenCalled());
  expect(onConnect).not.toHaveBeenCalled();

  fireEvent.change(secret, { target: { value: 'one-time-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('app-c', 'device-code', []));
  expect(mocks.save).toHaveBeenCalledWith({
    providerId: 'github',
    clientType: 'confidential',
    clientId: 'my-app',
    clientSecret: 'one-time-secret',
    redirectUris: []
  });
});

it('clears the secret on close and reopen but keeps the non-secret draft', async () => {
  const onClose = vi.fn();
  mocks.save.mockRejectedValue(new Error('登记暂时不可用'));
  const view = renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public', 'confidential'] }),
    onClose
  });
  fireEvent.click(screen.getByRole('radio', { name: /机密客户端/ }));
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-app' } });
  fireEvent.change(screen.getByLabelText('客户端秘密'), { target: { value: 'draft-secret' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  await screen.findByText('登记暂时不可用');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(onClose).toHaveBeenCalled();

  view.rerender(
    <ProviderAppSelectionDialog
      open={false}
      onClose={onClose}
      provider={providerOf({ personalAppClientTypes: ['public', 'confidential'] })}
      apps={[]}
      appsLoading={false}
      onConnect={vi.fn()}
    />
  );
  view.rerender(
    <ProviderAppSelectionDialog
      open
      onClose={onClose}
      provider={providerOf({ personalAppClientTypes: ['public', 'confidential'] })}
      apps={[]}
      appsLoading={false}
      onConnect={vi.fn()}
    />
  );
  // 重开：秘密不回填；非秘密草稿保留以便失败恢复。
  fireEvent.click(screen.getByRole('radio', { name: /机密客户端/ }));
  expect((screen.getByLabelText('客户端秘密') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('客户端 ID') as HTMLInputElement).value).toBe('my-app');
  view.unmount();
});

it('ignores a late save response after the dialog closes without touching state or auto-connecting', async () => {
  let release!: (value: { app: ProviderAppView }) => void;
  mocks.save.mockReturnValue(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  const onConnect = vi.fn();
  const onAppSaved = vi.fn();
  const view = renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public'] }),
    onConnect,
    onAppSaved
  });
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-app' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  // 保存期间经遮罩/X 路径关闭（onClose 同一条）。
  view.rerender(
    <ProviderAppSelectionDialog
      open={false}
      onClose={vi.fn()}
      provider={providerOf({ personalAppClientTypes: ['public'] })}
      apps={[]}
      appsLoading={false}
      onConnect={onConnect}
      onAppSaved={onAppSaved}
    />
  );
  release({ app: appOf({ appId: 'app-late' }) });
  await waitFor(() => expect(mocks.save).toHaveBeenCalled());
  // 迟到响应先过代次校验：不清表单、不回调、不自动连接。
  expect(onAppSaved).not.toHaveBeenCalled();
  expect(onConnect).not.toHaveBeenCalled();
  // 重开后非秘密草稿仍在。
  view.rerender(
    <ProviderAppSelectionDialog
      open
      onClose={vi.fn()}
      provider={providerOf({ personalAppClientTypes: ['public'] })}
      apps={[]}
      appsLoading={false}
      onConnect={onConnect}
      onAppSaved={onAppSaved}
    />
  );
  expect((screen.getByLabelText('客户端 ID') as HTMLInputElement).value).toBe('my-app');
  view.unmount();
});

it('requires an explicit choice between multiple apps and preselects a single one', async () => {
  const onConnect = vi.fn();
  const first = appOf();
  const second = appOf({ appId: 'app-2', clientId: 'other-client-id' });
  const view = renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public'] }),
    apps: [first, second],
    onConnect
  });
  expect((screen.getByRole('button', { name: '连接' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('radio', { name: /other-client-id/ }));
  fireEvent.click(screen.getByRole('button', { name: '连接' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('app-2', 'device-code', []));

  view.unmount();
  const onConnectSingle = vi.fn();
  renderDialog({ apps: [first], onConnect: onConnectSingle });
  // 唯一可用应用直接选中，连接按钮可点。
  expect((screen.getByRole('button', { name: '连接' }) as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: '连接' }));
  await waitFor(() => expect(onConnectSingle).toHaveBeenCalledWith('app-1', 'device-code', []));
});

it('never connects with a stale appId that disappeared from the directory', async () => {
  const onConnect = vi.fn();
  const view = renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public'] }),
    apps: [appOf(), appOf({ appId: 'app-2', clientId: 'other-client-id' })],
    onConnect
  });
  fireEvent.click(screen.getByRole('radio', { name: /other-client-id/ }));
  fireEvent.click(screen.getByRole('button', { name: '连接' }));
  await waitFor(() => expect(onConnect).toHaveBeenCalledWith('app-2', 'device-code', []));
  // 目录刷新后该应用消失：已作的陈旧选择不能发起，也不退回登记。
  view.rerender(
    <ProviderAppSelectionDialog
      open
      onClose={vi.fn()}
      provider={providerOf({ personalAppClientTypes: ['public'] })}
      apps={[]}
      appsLoading={false}
      onConnect={onConnect}
    />
  );
  expect(screen.getByRole('button', { name: '连接' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '连接' }));
  expect(onConnect).toHaveBeenCalledTimes(1);
  view.unmount();
});

it('lists saved apps from the API and never renders a secret for them', () => {
  renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public', 'confidential'] }),
    apps: [
      appOf({ clientType: 'confidential', clientId: 'confidential-client' }),
      appOf({ appId: 'app-stopped', status: 'revoked' })
    ]
  });
  expect(screen.getByText('confidential-client')).toBeTruthy();
  expect(screen.getByText('机密客户端')).toBeTruthy();
  // 已停用应用不可选。
  expect((screen.getByRole('radio', { name: /已停用/ }) as HTMLInputElement).disabled).toBe(true);
  expect(screen.queryByLabelText('客户端秘密')).toBeNull();
});

it('offers no registration when the catalog does not allow personal apps on this host', () => {
  renderDialog({ apps: [appOf()], onConnect: vi.fn() });
  expect(screen.queryByRole('radio', { name: '登记个人应用' })).toBeNull();
  expect(screen.queryByLabelText('客户端 ID')).toBeNull();
});

it('shows an honest empty state without a doomed connect action', () => {
  const onConnect = vi.fn();
  renderDialog({ provider: providerOf(), apps: [], onConnect });
  expect(screen.getByText('暂无可用应用。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '连接' })).toBeNull();
  expect(screen.queryByRole('button', { name: '保存并连接' })).toBeNull();
  expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();
});

it('surfaces a failed app directory with a retry instead of treating it as empty', async () => {
  const onRetryApps = vi.fn();
  renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public'] }),
    appsError: true,
    onRetryApps,
    onConnect: vi.fn()
  });
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.getByText('应用目录加载失败。')).toBeTruthy();
  // 加载失败不能进入登记表单。
  expect(screen.queryByLabelText('客户端 ID')).toBeNull();
  expect(screen.queryByRole('button', { name: '保存并连接' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(onRetryApps).toHaveBeenCalledTimes(1);
});

it('does not submit twice while a save is pending', async () => {
  let release!: (value: { app: ProviderAppView }) => void;
  mocks.save.mockReturnValue(
    new Promise((resolve) => {
      release = resolve;
    })
  );
  renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public'] }),
    onConnect: vi.fn()
  });
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-app' } });
  const submit = screen.getByRole('button', { name: '保存并连接' });
  fireEvent.click(submit);
  fireEvent.click(submit);
  expect(mocks.save).toHaveBeenCalledTimes(1);
  release({ app: appOf() });
  await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(1));
});

it('does not continue a saved application after the selector is unmounted', async () => {
  let saved!: (value: { app: ProviderAppView }) => void;
  mocks.save.mockImplementation(
    () =>
      new Promise((resolve) => {
        saved = resolve;
      })
  );
  const onConnect = vi.fn();
  const onAppSaved = vi.fn();
  const view = renderDialog({
    provider: providerOf({ personalAppClientTypes: ['public'] }),
    onConnect,
    onAppSaved
  });
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-app' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  view.unmount();
  saved({ app: appOf() });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(onConnect).not.toHaveBeenCalled();
  expect(onAppSaved).not.toHaveBeenCalled();
});

it('does not offer or automatically start an application identity from a personal connection entry', async () => {
  const onSelect = vi.fn();
  mocks.methods.mockResolvedValue({
    providerId: 'feishu',
    appId: 'app',
    connectionId: null,
    methods: [{ id: 'client-credentials', available: true, requiredScopes: [] }]
  });
  render(
    <ProviderAuthMethodSelection
      providerId="feishu"
      appId="app"
      allowedAuthMethods={['device-code', 'oauth-pkce']}
      onSelect={onSelect}
      onClose={vi.fn()}
    />
  );
  await screen.findByText('暂无可用授权方式。');
  expect(screen.queryByRole('radio')).toBeNull();
  expect(onSelect).not.toHaveBeenCalled();
});
