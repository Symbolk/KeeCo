import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, expect, it, vi } from 'vitest';
import { ApiError } from '../../shared/api/errors';
import ProfileConnectionsPage from './ProfileConnectionsPage';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  providers: vi.fn(),
  apps: vi.fn(),
  methods: vi.fn(),
  saveApp: vi.fn(),
  begin: vi.fn(),
  update: vi.fn(),
  disconnect: vi.fn(),
  cancel: vi.fn(),
  migrate: vi.fn()
}));
vi.mock('../../shared/api/client', () => ({
  apiGet: vi.fn(async () => ({ connectors: [] })),
  apiCommand: vi.fn()
}));
vi.mock('@keeco/plugins/builtin/connections/client/connectionAttempt', () => ({
  listConnections: mocks.list,
  listConnectionProviders: mocks.providers,
  listProviderApps: mocks.apps,
  listProviderAppAuthMethods: mocks.methods,
  savePersonalProviderApp: mocks.saveApp,
  beginConnectionAttempt: mocks.begin,
  viewConnectionAttempt: vi.fn(),
  continueConnectionAttempt: vi.fn(),
  cancelConnectionAttempt: mocks.cancel,
  disconnectConnection: mocks.disconnect,
  updateConnectionOperations: mocks.update,
  migrateLegacyConnection: mocks.migrate
}));

const connectionRow = {
  connectionId: 'conn-1',
  providerId: 'github',
  appId: 'app-origin',
  externalAccountId: null,
  authMethod: 'device-code',
  grantedScopes: ['repo'],
  enabledOperations: ['repos.list'],
  status: 'active',
  credentialRevision: 1,
  expiresAt: null
};
const githubProvider = {
  providerId: 'github',
  title: 'GitHub',
  manifest: { id: 'github', title: 'GitHub' },
  connectors: [
    {
      connectorId: 'github-repos',
      providerId: 'github',
      version: '1.0.0',
      operations: [
        { id: 'repos.list', title: '查看仓库', requiredScopes: [], effect: 'none' },
        {
          id: 'issues.create',
          title: '创建议题',
          requiredScopes: ['repo'],
          effect: 'external-unknown'
        }
      ]
    }
  ],
  authMethods: [{ id: 'device-code', available: true }],
  available: true,
  requiredScopes: [],
  reason: null
};
const feishuProvider = {
  ...githubProvider,
  providerId: 'feishu',
  title: '飞书'
};
// 目录允许登记公共个人应用的提供方（服务端按宿主过滤后的字段）。
const httpRequestProvider = {
  ...githubProvider,
  providerId: 'http-request',
  title: 'HTTP 服务',
  personalAppClientTypes: ['public']
};

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ProfileConnectionsPage />
    </QueryClientProvider>
  );
}

beforeEach(() => {
  mocks.methods.mockReset().mockImplementation(async (providerId, appId, options) => ({
    providerId,
    appId,
    connectionId: options?.connectionId ?? null,
    methods: [{ id: 'device-code', available: true, requiredScopes: [], reason: null }]
  }));
  mocks.list.mockReset().mockResolvedValue({
    connections: [connectionRow, { id: 'legacy-1', provider: '旧版连接源' }]
  });
  mocks.providers.mockReset().mockResolvedValue({
    providers: [
      githubProvider,
      feishuProvider,
      httpRequestProvider,
      {
        ...githubProvider,
        providerId: 'tencent-meeting',
        title: '腾讯会议',
        available: false,
        requiredScopes: [],
        reason: '此设备缺少可用的会议客户端'
      }
    ]
  });
  mocks.apps.mockReset().mockResolvedValue({ apps: [] });
  mocks.saveApp.mockReset();
  mocks.begin.mockReset().mockImplementation(async (input) => ({
    attemptId: 'attempt-1',
    providerId: 'github',
    appId: null,
    authMethod: 'device-code',
    requestedScopes: input.requestedScopes,
    connectionId: input.connectionId ?? null,
    status: 'pending',
    step: { kind: 'waiting' },
    failureCode: null,
    expiresAt: null,
    returnTo: 'settings'
  }));
  mocks.update.mockReset().mockResolvedValue({ connection: connectionRow });
  mocks.disconnect.mockReset().mockResolvedValue({});
  mocks.cancel.mockReset().mockResolvedValue({ canceled: true });
  mocks.migrate.mockReset();
});

it('lists current connections, legacy rows, and the provider catalog with availability', async () => {
  renderPage();
  expect((await screen.findAllByText('GitHub')).length).toBe(2);
  expect(screen.getByText('已连接')).toBeTruthy();
  expect(screen.getByText('旧版')).toBeTruthy();
  expect(screen.queryByText('此连接来自旧版界面，仍按原方式工作。')).toBeNull();
  expect(screen.getByText('腾讯会议')).toBeTruthy();
  expect(screen.getByText('此设备不可用')).toBeTruthy();
  expect(screen.getByText('此设备缺少可用的会议客户端')).toBeTruthy();
  // 已连接的提供方保留“添加连接”入口（登记另一应用）；未连接的用“连接”。
  expect(screen.getByRole('button', { name: '添加连接' })).toBeTruthy();
  const connectButtons = screen.queryAllByRole('button', { name: '连接' });
  expect(connectButtons).toHaveLength(1);
  expect(screen.queryByText('HTTP 服务')).toBeNull();
  expect(screen.getByRole('button', { name: '新建' })).toBeTruthy();
});

it('keeps an add-connection entry for an already connected provider', async () => {
  renderPage();
  // GitHub 已连接：入口变为“添加连接”，仍进入应用选择（可登记另一应用）。
  fireEvent.click(await screen.findByRole('button', { name: '添加连接' }));
  expect(await screen.findByRole('dialog', { name: '连接 GitHub' })).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
});

it('shows one switch per persisted operation and preserves it when saving fails', async () => {
  mocks.list.mockResolvedValue({ connections: [{ ...connectionRow, enabledOperations: [] }] });
  mocks.providers.mockResolvedValue({
    providers: [
      {
        ...githubProvider,
        connectors: [
          ...githubProvider.connectors,
          {
            ...githubProvider.connectors[0],
            connectorId: 'github-repository',
            version: '2.0.0',
            operations: [
              { id: 'repos.list', title: '查看仓库', requiredScopes: ['repo'], effect: 'none' }
            ]
          }
        ]
      }
    ]
  });
  mocks.update
    .mockRejectedValueOnce(new Error('Temporary failure'))
    .mockImplementationOnce(async () => {
      mocks.list.mockResolvedValue({
        connections: [{ ...connectionRow, enabledOperations: ['issues.create'] }]
      });
      return { connection: { ...connectionRow, enabledOperations: ['issues.create'] } };
    });
  renderPage();
  const switches = await screen.findAllByRole('checkbox', { name: '查看仓库' });
  expect(switches).toHaveLength(1);
  fireEvent.click(switches[0]!);
  await screen.findByText('权限保存失败，请重试。');
  expect((screen.getByRole('checkbox', { name: '查看仓库' }) as HTMLInputElement).checked).toBe(
    true
  );
  fireEvent.click(screen.getByRole('checkbox', { name: '查看仓库' }));
  await waitFor(() =>
    expect((screen.getByRole('checkbox', { name: '查看仓库' }) as HTMLInputElement).checked).toBe(
      false
    )
  );
  expect(mocks.update.mock.calls).toEqual([
    ['conn-1', ['issues.create']],
    ['conn-1', ['issues.create']]
  ]);
});

it('distinguishes actual legacy rows and retries migration before opening shared reauthorization with the same ID', async () => {
  const original = {
    kind: 'service',
    connectionId: 'legacy-http',
    connectorId: 'http-request',
    visibility: 'personal',
    ownerId: 'local-owner',
    accountLabel: 'My endpoint',
    grantedOperations: ['get'],
    status: 'active',
    connectedAt: '2026-10-30T00:00:00Z'
  };
  const provider = {
    ...httpRequestProvider,
    manifest: {
      id: 'http-request',
      title: 'HTTP 服务',
      applicationRequired: false,
      scopes: { 'http.request': { title: '访问指定服务', dataClasses: [] } }
    },
    connectors: [
      {
        connectorId: 'http-request',
        providerId: 'http-request',
        version: '2.0.0',
        legacyMigrationAvailable: true,
        operations: [
          {
            id: 'get',
            title: 'GET 请求',
            version: '2.0.0',
            requiredScopes: ['http.request'],
            effect: 'none'
          }
        ]
      }
    ]
  };
  mocks.providers.mockResolvedValue({ providers: [provider] });
  mocks.list.mockResolvedValue({ connections: [original] });
  mocks.migrate
    .mockRejectedValueOnce(new Error('Temporary failure'))
    .mockImplementationOnce(async () => {
      mocks.list.mockResolvedValue({
        connections: [
          {
            ...connectionRow,
            connectionId: original.connectionId,
            providerId: 'http-request',
            appId: null,
            authMethod: 'secret-input',
            enabledOperations: ['get'],
            grantedScopes: [],
            displayLabel: 'My endpoint',
            status: 'reauth_required'
          }
        ]
      });
      return { connection: { connectionId: original.connectionId, status: 'reauth_required' } };
    });
  renderPage();
  const row = (await screen.findByText('My endpoint')).closest('li')!;
  fireEvent.click(within(row).getByRole('button', { name: '重新授权' }));
  expect(await within(row).findByRole('alert')).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  expect(screen.getByText('My endpoint')).toBeTruthy();
  fireEvent.click(within(row).getByRole('button', { name: '重新授权' }));
  await waitFor(() =>
    expect(mocks.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'http-request',
        connectionId: 'legacy-http',
        requestedScopes: ['http.request']
      })
    )
  );
  expect(mocks.migrate).toHaveBeenCalledTimes(2);
  expect(await screen.findByText('访问指定服务')).toBeTruthy();
});

it('uses server migration capability for a Feishu legacy row and retains the original operation scope when retrying', async () => {
  const old = {
    connectionId: 'old-feishu',
    connectorId: 'feishu-calendar',
    visibility: 'personal',
    accountLabel: '旧飞书日历',
    grantedOperations: ['list-calendars'],
    status: 'active'
  };
  mocks.list.mockResolvedValue({ connections: [old] });
  mocks.providers.mockResolvedValue({
    providers: [
      {
        ...githubProvider,
        providerId: 'feishu',
        title: '飞书',
        manifest: {
          id: 'feishu',
          title: '飞书',
          authorizationScopes: ['offline_access'],
          scopes: {
            'calendar:calendar:read': { title: '读取日历', dataClasses: [] },
            offline_access: { title: '离线访问（刷新令牌）', dataClasses: [] }
          }
        },
        connectors: [
          {
            connectorId: 'feishu-calendar',
            providerId: 'feishu',
            version: '2.0.0',
            legacyMigrationAvailable: true,
            operations: [
              {
                id: 'list-calendars',
                title: '日历列表',
                requiredScopes: ['calendar:calendar:read'],
                effect: 'none'
              },
              {
                id: 'read-events',
                title: '日程',
                requiredScopes: ['calendar:calendar.event:read'],
                effect: 'none'
              }
            ]
          }
        ]
      }
    ]
  });
  mocks.migrate
    .mockRejectedValueOnce(
      new ApiError(409, '既有应用或外部账号与历史连接不一致', {
        error: { code: 'migration_conflict' }
      })
    )
    .mockResolvedValueOnce({
      connection: { connectionId: old.connectionId, status: 'reauth_required' }
    });
  renderPage();
  const row = (await screen.findByText(old.accountLabel)).closest('li')!;
  fireEvent.click(within(row).getByRole('button', { name: '重新授权' }));
  expect((await within(row).findByRole('alert')).textContent).toContain(
    '既有应用或外部账号与历史连接不一致'
  );
  expect(mocks.begin).not.toHaveBeenCalled();
  fireEvent.click(within(row).getByRole('button', { name: '重新授权' }));
  await waitFor(() =>
    expect(mocks.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'feishu',
        connectionId: 'old-feishu',
        requestedScopes: ['offline_access', 'calendar:calendar:read']
      })
    )
  );
  expect(mocks.saveApp).not.toHaveBeenCalled();
  const scopes = await screen.findByRole('region', { name: '授权范围' });
  expect(
    within(scopes)
      .getAllByRole('listitem')
      .map((item) => item.textContent)
  ).toEqual(['离线访问（刷新令牌）', '读取日历']);
});

it.each([false, undefined])(
  'does not infer migration capability from a provider name when advertised availability is %s',
  async (available) => {
    mocks.list.mockResolvedValue({
      connections: [
        {
          connectionId: 'legacy-http',
          connectorId: 'http-request',
          visibility: 'personal',
          accountLabel: '尚无迁移能力的服务',
          status: 'active',
          grantedOperations: ['get']
        }
      ]
    });
    mocks.providers.mockResolvedValue({
      providers: [
        {
          ...httpRequestProvider,
          manifest: { id: 'http-request', title: 'HTTP 服务', applicationRequired: false },
          connectors: [
            {
              connectorId: 'http-request',
              providerId: 'http-request',
              version: '2.0.0',
              ...(available !== undefined ? { legacyMigrationAvailable: available } : {}),
              operations: []
            }
          ]
        }
      ]
    });
    renderPage();
    const row = (await screen.findByText('尚无迁移能力的服务')).closest('li')!;
    expect(within(row).queryByRole('button', { name: '重新授权' })).toBeNull();
    expect(mocks.migrate).not.toHaveBeenCalled();
  }
);

it('shows distinct persisted connection labels when choosing an existing connection to reauthorize', async () => {
  mocks.list.mockResolvedValue({
    connections: [
      { ...connectionRow, displayLabel: 'Account A' },
      { ...connectionRow, connectionId: 'conn-2', displayLabel: 'Account B' }
    ]
  });
  renderPage();
  const row = (await screen.findByText('Account B')).closest('li')!;
  fireEvent.click(within(row).getByRole('button', { name: '重新授权' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续授权' }));
  await waitFor(() =>
    expect(mocks.begin).toHaveBeenCalledWith(
      expect.objectContaining({ connectionId: 'conn-2', requestedScopes: ['repo'] })
    )
  );
});

it('never submits an empty operations list and patches explicit lists only', async () => {
  renderPage();
  const lastEnabled = await screen.findByRole('checkbox', { name: '查看仓库' });
  fireEvent.click(lastEnabled);
  expect(await screen.findByText('至少保留一个已打开的操作。')).toBeTruthy();
  expect(mocks.update).not.toHaveBeenCalled();

  fireEvent.click(screen.getByRole('checkbox', { name: '创建议题' }));
  await waitFor(() =>
    expect(mocks.update).toHaveBeenCalledWith('conn-1', ['repos.list', 'issues.create'])
  );
});

it('disconnects through the real route and refreshes the list', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '断开' }));
  expect(mocks.disconnect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '确认断开' }));
  await waitFor(() => expect(mocks.disconnect).toHaveBeenCalledWith('conn-1'));
  await waitFor(() => expect(mocks.list.mock.calls.length).toBeGreaterThanOrEqual(2));
});

it('opens app selection first and shows an honest empty state without a doomed connect', async () => {
  renderPage();
  // 飞书：无可选应用、目录不允许个人登记 → 只呈现状态，不提供必失败的连接。
  const connectButtons = await screen.findAllByRole('button', { name: '连接' });
  fireEvent.click(connectButtons[0]!);
  const selection = await screen.findByRole('dialog', { name: '连接 飞书' });
  expect(selection).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  const withinDialog = within(selection);
  expect(withinDialog.getByText('暂无可用应用。')).toBeTruthy();
  expect(withinDialog.queryByRole('button', { name: '连接' })).toBeNull();
  expect(withinDialog.queryByRole('button', { name: '保存并连接' })).toBeNull();
  expect(withinDialog.getByRole('button', { name: '取消' })).toBeTruthy();
});

it('registers a personal app from the provider entry and connects with the saved appId', async () => {
  mocks.saveApp.mockResolvedValue({
    app: {
      appId: 'app-new',
      providerId: 'github',
      appType: 'personal',
      clientType: 'public',
      tenantId: null,
      clientId: 'my-client',
      redirectUris: [],
      status: 'active'
    }
  });
  mocks.providers.mockResolvedValue({
    providers: [{ ...githubProvider, personalAppClientTypes: ['public'] }]
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '添加连接' }));
  await screen.findByRole('dialog', { name: '连接 GitHub' });
  // 公共客户端：没有秘密字段。
  expect(screen.queryByLabelText('客户端秘密')).toBeNull();
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-client' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续授权' }));
  expect(await screen.findByText('正在等待提供方响应…')).toBeTruthy();
  expect(mocks.saveApp).toHaveBeenCalledWith({
    providerId: 'github',
    clientType: 'public',
    clientId: 'my-client',
    redirectUris: []
  });
  expect(mocks.begin).toHaveBeenCalledWith({
    providerId: 'github',
    requestedScopes: ['repo'],
    appId: 'app-new',
    authMethod: 'device-code',
    returnTo: { kind: 'settings' }
  });
  // 保存成功后刷新应用目录。
  await waitFor(() => expect(mocks.apps.mock.calls.length).toBeGreaterThanOrEqual(2));
});

it('keeps the registration draft when saving fails and does not start connecting', async () => {
  mocks.saveApp.mockRejectedValue(new Error('登记暂时不可用'));
  mocks.providers.mockResolvedValue({
    providers: [{ ...githubProvider, personalAppClientTypes: ['public'] }]
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '添加连接' }));
  await screen.findByRole('dialog', { name: '连接 GitHub' });
  fireEvent.change(screen.getByLabelText('客户端 ID'), { target: { value: 'my-client' } });
  fireEvent.click(screen.getByRole('button', { name: '保存并连接' }));
  expect(await screen.findByText('登记暂时不可用')).toBeTruthy();
  expect((screen.getByLabelText('客户端 ID') as HTMLInputElement).value).toBe('my-client');
  expect(mocks.begin).not.toHaveBeenCalled();
});

it('surfaces a failed app directory with a retry inside the selection dialog', async () => {
  mocks.apps.mockRejectedValue(new Error('目录读取失败'));
  mocks.providers.mockResolvedValue({
    providers: [{ ...githubProvider, personalAppClientTypes: ['public'] }]
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '添加连接' }));
  expect(await screen.findByText('目录读取失败')).toBeTruthy();
  // 加载失败不能当成空目录进入登记。
  expect(screen.queryByLabelText('客户端 ID')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await waitFor(() => expect(mocks.apps.mock.calls.length).toBeGreaterThanOrEqual(2));
});

it('re-authorizes the existing connection with its original app', async () => {
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续授权' }));
  expect(await screen.findByText('正在等待提供方响应…')).toBeTruthy();
  expect(mocks.begin).toHaveBeenCalledWith({
    providerId: 'github',
    requestedScopes: ['repo'],
    appId: 'app-origin',
    authMethod: 'device-code',
    connectionId: 'conn-1',
    returnTo: { kind: 'settings' }
  });
});

it('uses real app methods even when the provider default is unavailable and explicitly selects app identity', async () => {
  mocks.providers.mockResolvedValue({
    providers: [
      {
        ...githubProvider,
        manifest: { ...githubProvider.manifest, authorizationScopes: ['offline_access'] },
        available: false,
        personalAppClientTypes: ['confidential']
      }
    ]
  });
  mocks.apps.mockResolvedValue({
    apps: [
      {
        appId: 'app-c',
        providerId: 'github',
        appType: 'personal',
        clientType: 'confidential',
        clientId: 'actual-app',
        status: 'active',
        tenantId: null,
        redirectUris: []
      }
    ]
  });
  mocks.methods.mockResolvedValue({
    appId: 'app-c',
    providerId: 'github',
    connectionId: null,
    methods: [
      { id: 'device-code', available: true, requiredScopes: ['offline_access'], reason: null },
      { id: 'client-credentials', available: true, requiredScopes: ['tenant:read'], reason: null }
    ]
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '添加连接' }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '连接' }));
  fireEvent.click(await screen.findByRole('radio', { name: '设备码授权' }));
  expect(screen.getByText('offline_access')).toBeTruthy();
  fireEvent.click(screen.getByRole('radio', { name: '应用身份授权' }));
  expect(screen.queryByText('offline_access')).toBeNull();
  expect(screen.getByText('tenant:read')).toBeTruthy();
  expect(screen.getByText('repo')).toBeTruthy();
  expect(mocks.begin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '继续授权' }));
  await waitFor(() =>
    expect(mocks.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 'app-c',
        authMethod: 'client-credentials',
        requestedScopes: ['tenant:read', 'repo']
      })
    )
  );
});

it('filters reauthorization by its original connection and never starts an unavailable identity', async () => {
  mocks.methods.mockResolvedValue({
    appId: 'app-origin',
    providerId: 'github',
    connectionId: 'conn-1',
    methods: [
      {
        id: 'client-credentials',
        available: false,
        requiredScopes: [],
        reason: 'identity-mismatch'
      }
    ]
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }));
  await screen.findByText('与原连接的身份类型不一致');
  expect(mocks.methods).toHaveBeenCalledWith(
    'github',
    'app-origin',
    expect.objectContaining({ connectionId: 'conn-1' })
  );
  expect((screen.getByRole('button', { name: '继续授权' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(mocks.begin).not.toHaveBeenCalled();
});

it('cancels method discovery without starting authorization and returns focus to the original connection', async () => {
  let finish!: (value: unknown) => void;
  let signal!: AbortSignal;
  mocks.methods.mockImplementation((_provider, _app, options) => {
    signal = options.signal;
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  renderPage();
  const original = await screen.findByRole('button', { name: '重新授权' });
  fireEvent.click(original);
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '取消' }));
  await waitFor(() => expect(document.activeElement).toBe(original));
  expect(signal.aborted).toBe(true);
  await act(async () =>
    finish({
      appId: 'app-origin',
      providerId: 'github',
      connectionId: 'conn-1',
      methods: [{ id: 'device-code', available: true, requiredScopes: [], reason: null }]
    })
  );
  expect(mocks.begin).not.toHaveBeenCalled();
});

it('loads saved apps from the API when reopening the provider entry', async () => {
  mocks.apps.mockResolvedValue({
    apps: [
      {
        appId: 'app-1',
        providerId: 'github',
        appType: 'personal',
        clientType: 'public',
        tenantId: null,
        clientId: 'saved-client',
        redirectUris: [],
        status: 'active'
      }
    ]
  });
  mocks.providers.mockResolvedValue({
    providers: [{ ...githubProvider, personalAppClientTypes: ['public'] }]
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '添加连接' }));
  const selection = await screen.findByRole('dialog', { name: '连接 GitHub' });
  // 重新打开时从 API 加载已登记应用并直接选中。
  expect(await within(selection).findByText('saved-client')).toBeTruthy();
  fireEvent.click(within(selection).getByRole('button', { name: '连接' }));
  fireEvent.click(await screen.findByRole('button', { name: '继续授权' }));
  expect(await screen.findByText('正在等待提供方响应…')).toBeTruthy();
  expect(mocks.begin).toHaveBeenCalledWith({
    providerId: 'github',
    requestedScopes: ['repo'],
    appId: 'app-1',
    authMethod: 'device-code',
    returnTo: { kind: 'settings' }
  });
});

it('keeps a failed disconnect in its confirmation dialog and allows retry', async () => {
  mocks.disconnect.mockRejectedValueOnce(new Error('private transport detail'));
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '断开' }));
  const dialog = within(screen.getByRole('dialog', { name: '断开服务连接' }));
  fireEvent.click(dialog.getByRole('button', { name: '确认断开' }));
  expect(await dialog.findByText('断开失败，请重试。')).toBeTruthy();
  expect(screen.queryByText('private transport detail')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: '确认断开' }));
  await screen.findByText('断开请求已提交');
  expect(mocks.disconnect).toHaveBeenCalledTimes(2);
});

it.each([new Error('private database failure'), new ApiError(403, 'private policy')])(
  'distinguishes failed reads from an empty list and retries',
  async (error) => {
    mocks.list.mockRejectedValueOnce(error).mockResolvedValue({ connections: [] });
    renderPage();
    await screen.findByText(
      error instanceof ApiError ? '没有权限查看服务连接。' : '服务连接暂时无法加载。'
    );
    expect(screen.queryByText('暂无连接')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重试' }));
    await screen.findByText('暂无连接');
  }
);

it('blocks overlapping permission updates and reports the persisted result', async () => {
  let resolve!: (value: unknown) => void;
  mocks.update.mockImplementation(
    () =>
      new Promise((done) => {
        resolve = done;
      })
  );
  renderPage();
  const toggle = await screen.findByRole('checkbox', { name: '创建议题' });
  fireEvent.click(toggle);
  expect((toggle as HTMLInputElement).disabled).toBe(true);
  fireEvent.click(toggle);
  expect(mocks.update).toHaveBeenCalledTimes(1);
  resolve({ connection: connectionRow });
  await screen.findByText('权限已保存');
});

it('opens provider-declared secret fields directly for a connection that needs no application', async () => {
  mocks.providers.mockResolvedValue({
    providers: [
      {
        ...httpRequestProvider,
        manifest: { id: 'http-request', title: 'HTTP 服务', applicationRequired: false }
      }
    ]
  });
  mocks.begin.mockResolvedValue({
    attemptId: 'secret-attempt',
    providerId: 'http-request',
    appId: null,
    authMethod: 'secret-input',
    requestedScopes: [],
    connectionId: null,
    status: 'pending',
    step: {
      kind: 'secret-form',
      fields: [
        { name: 'audience', label: '服务地址', secret: false },
        { name: 'token', label: '访问令牌', secret: true }
      ]
    },
    failureCode: null,
    expiresAt: null,
    returnTo: null
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '新建' }));
  expect(await screen.findByLabelText('服务地址')).toBeTruthy();
  expect(screen.getByLabelText('访问令牌')).toBeTruthy();
  expect(screen.queryByLabelText('客户端 ID')).toBeNull();
  expect(mocks.saveApp).not.toHaveBeenCalled();
  expect(mocks.begin).toHaveBeenCalledWith({
    providerId: 'http-request',
    requestedScopes: ['repo'],
    returnTo: { kind: 'settings' }
  });
  fireEvent.click(
    within(screen.getByRole('dialog', { name: '新建自定义连接器' })).getByRole('button', {
      name: '取消'
    })
  );
  await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith('secret-attempt'));
});

it('reauthorizes only the enabled operations and does not request disabled operation scopes', async () => {
  mocks.list.mockResolvedValue({ connections: [{ ...connectionRow, grantedScopes: [] }] });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }));
  await waitFor(() =>
    expect(mocks.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        connectionId: 'conn-1',
        requestedScopes: []
      })
    )
  );
});

it('does not offer personal migration for organization or revoked historical connections', async () => {
  mocks.list.mockResolvedValue({
    connections: [
      {
        connectionId: 'old-org',
        connectorId: 'http-request',
        visibility: 'organization',
        accountLabel: 'Shared endpoint',
        status: 'active'
      },
      {
        connectionId: 'old-revoked',
        connectorId: 'http-request',
        visibility: 'personal',
        accountLabel: 'Revoked endpoint',
        status: 'revoked'
      }
    ]
  });
  renderPage();
  const shared = (await screen.findByText('Shared endpoint')).closest('li')!;
  const revoked = screen.getByText('Revoked endpoint').closest('li')!;
  expect(within(shared).queryByRole('button')).toBeNull();
  expect(within(revoked).queryByRole('button')).toBeNull();
  expect(within(revoked).getByText('已断开')).toBeTruthy();
  expect(mocks.migrate).not.toHaveBeenCalled();
});

it('preserves existing grants and enabled business scopes alongside the original identity method base', async () => {
  mocks.providers.mockResolvedValue({
    providers: [
      {
        ...githubProvider,
        manifest: { ...githubProvider.manifest, authorizationScopes: ['offline_access'] }
      }
    ]
  });
  mocks.list.mockResolvedValue({
    connections: [
      {
        ...connectionRow,
        authMethod: 'client-credentials',
        grantedScopes: ['retained:read'],
        enabledOperations: ['issues.create']
      }
    ]
  });
  mocks.methods.mockResolvedValue({
    appId: 'app-origin',
    providerId: 'github',
    connectionId: 'conn-1',
    methods: [
      { id: 'client-credentials', available: true, requiredScopes: ['tenant:read'], reason: null }
    ]
  });
  renderPage();
  fireEvent.click(await screen.findByRole('button', { name: '重新授权' }));
  expect(await screen.findByText('tenant:read')).toBeTruthy();
  expect(screen.getByText('retained:read')).toBeTruthy();
  expect(screen.getByText('repo')).toBeTruthy();
  expect(screen.queryByText('offline_access')).toBeNull();
  expect(mocks.begin).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '继续授权' }));
  await waitFor(() =>
    expect(mocks.begin).toHaveBeenCalledWith(
      expect.objectContaining({
        appId: 'app-origin',
        connectionId: 'conn-1',
        authMethod: 'client-credentials',
        requestedScopes: ['tenant:read', 'retained:read', 'repo']
      })
    )
  );
});
