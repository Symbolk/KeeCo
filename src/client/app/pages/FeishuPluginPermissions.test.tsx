import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiCommand, apiGet, apiRequest, apiResponse } from '@keeco/shared/api/client';
import * as dialogs from '@keeco/plugins/connections/client/GenericConnectionDialog';
import { pluginPublicActions, releasePluginDeclaration } from '@keeco/contracts';
import { readHostBundle } from '@keeco/plugins/composition/portable';
import { FeishuPluginPermissions } from '@keeco/plugins/feishu/client/catalogDetail';

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({
    user: { kind: 'local-owner', accountId: 'account', tenantId: 'tenant', id: 'member' }
  })
}));
vi.mock('@keeco/plugins/feishu/client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/plugins/feishu/client')>()),
  FeishuConnectionDialog: ({ renewAccount }: { renewAccount: { id: string } }) => (
    <div role="dialog">{renewAccount.id}</div>
  )
}));
vi.mock('@keeco/shared/api/client', () => ({
  apiCommand: vi.fn(),
  apiGet: vi.fn(),
  apiRequest: vi.fn(),
  apiResponse: vi.fn(),
  apiErrorFromResponse: vi.fn()
}));
vi.mock('@keeco/plugins/connections/client/GenericConnectionDialog', () => ({
  GenericConnectionDialog: (props: {
    connectionId?: string;
    appId?: string;
    onAppMissing: () => void;
    onConnected: (row: { connectionId: string }) => void;
    onClose: () => void;
    requestedScopes: string[];
    includeGrantedScopes?: boolean;
    autoOpenAuthorization?: boolean;
    allowAppSetup?: boolean;
  }) => (
    <>
      <output
        data-app={props.appId}
        data-web={props.autoOpenAuthorization}
        data-setup={props.allowAppSetup}
        data-retain={props.includeGrantedScopes}
      >
        {props.connectionId} {props.requestedScopes.join(' ')}
      </output>
      <button onClick={() => props.onConnected({ connectionId: 'user-1' })}>模拟飞书确认</button>
      {!props.connectionId && !props.appId && (
        <button onClick={props.onAppMissing}>模拟缺少应用登记</button>
      )}
    </>
  )
}));
beforeEach(() => {
  vi.spyOn(window, 'open').mockReturnValue(null);
});
afterEach(() => {
  cleanup();
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

const declaration = releasePluginDeclaration((await readHostBundle('feishu')).supply);
if (declaration?.specVersion !== '1.1') throw Error('Expected the published Feishu declaration');
const pkg = {
  packageKey: '@keeco/plugins/feishu',
  packageId: 'feishu',
  originalVersion: '1',
  digest: 'release',
  components: [],
  calendarSource: 'calendar-source',
  publicActions: pluginPublicActions(declaration.capabilities, declaration.publicActions),
  declaredCapabilities: declaration.capabilities,
  capabilityGroups: declaration.capabilityGroups
};
function show() {
  return render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <MemoryRouter>
        <QueryClientProvider client={new QueryClient()}>
          <FeishuPluginPermissions installationId="installed" pkg={pkg} />
        </QueryClientProvider>
      </MemoryRouter>
    </ConfigProvider>
  );
}
function mockDesktopFocus() {
  const focusWindow = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('keecoHost', { version: 1, getStatus: vi.fn(), onStatus: vi.fn(), focusWindow });
  return focusWindow;
}
const identity = { id: 'user-1', kind: 'user', label: '张明' };
const app = { id: 'app-1', kind: 'app', label: '企业机器人' };
const base = {
  identities: [identity, app],
  selectedId: identity.id,
  account: { label: identity.label, status: 'active', scopes: ['calendar:calendar:read'] },
  userBinding: {
    connectionId: identity.id,
    appId: 'client',
    authMethod: 'device-code',
    grantedScopes: ['calendar:calendar:read']
  }
};
it('shows an active load, then offers a retry when reading the account fails while offline', async () => {
  onlineManager.setOnline(false);
  let rejectRead!: (reason: Error) => void;
  const pending = new Promise<never>((_, reject) => {
    rejectRead = reject;
  });
  vi.mocked(apiGet)
    .mockReturnValueOnce(pending)
    .mockResolvedValueOnce({ identities: [], selectedId: null, account: null });
  show();

  expect(apiGet).toHaveBeenCalledTimes(1);
  const status = screen.getByRole('status');
  expect(status.getAttribute('aria-busy')).toBe('true');
  expect(status.querySelector('.lucide-refresh-cw')).not.toBeNull();
  const calendar = screen.getByRole('switch', { name: '日历访问权限' });
  expect(calendar.hasAttribute('disabled')).toBe(true);

  rejectRead(new Error('Network connection unavailable'));
  expect((await screen.findByRole('alert')).textContent).toContain('无法读取账号状态');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('button', { name: '去认证' });
  expect(screen.queryByRole('alert')).toBeNull();
  expect(apiGet).toHaveBeenCalledTimes(2);
});

it('shows a single personal connection action and lets an unconnected user inspect published operations', async () => {
  vi.mocked(apiGet).mockResolvedValue({ identities: [app], selectedId: app.id, account: null });
  show();
  const connect = await screen.findByRole('button', { name: '去认证' });
  expect(screen.queryByText(app.label)).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getAllByRole('switch')).toHaveLength(10);
  expect(screen.getByRole('switch', { name: '日历访问权限' }).getAttribute('aria-checked')).toBe(
    'false'
  );
  expect(screen.getByText(/查看日历列表.*查看日程.*修改日程.*删除日程/)).toBeTruthy();
  fireEvent.click(connect);
  expect((await screen.findByRole('status')).textContent?.trim()).toBe('offline_access');
});
it('requests only missing calendar permissions on the original account when the module switch is opened', async () => {
  vi.mocked(apiGet).mockResolvedValue(base);
  show();
  await screen.findByRole('button', { name: '连接另一个账号' });
  const calendar = screen.getByRole('switch', { name: '日历访问权限' });
  expect(calendar.getAttribute('aria-checked')).toBe('false');
  expect(screen.getByText(/已授权 1\/4 项/)).toBeTruthy();
  fireEvent.click(calendar);
  expect((await screen.findByRole('status')).textContent?.trim()).toBe(
    'user-1 calendar:calendar.event:read calendar:calendar.event:update calendar:calendar.event:delete offline_access'
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(calendar.getAttribute('aria-checked')).toBe('false');
  expect(apiGet).toHaveBeenCalledWith(
    expect.stringContaining('/feishu-permissions'),
    expect.objectContaining({ query: { view: 'account', identity: 'user-1' } })
  );
});
it('lets users inspect all published modules before connecting, without opening authorization', async () => {
  vi.mocked(apiGet).mockResolvedValue({ identities: [], selectedId: null, account: null });
  show();
  await screen.findByRole('button', { name: '去认证' });
  const modules = [
    ['日历', ['查看日历列表', '查看日程', '修改日程', '删除日程']],
    ['文档', ['阅读文档', '查看文档段落']],
    ['文档写入', ['新建文档', '追加文档段落', '替换文档段落']],
    ['知识库', ['查看知识空间', '解析知识库链接', '浏览知识库目录']],
    ['云盘', ['浏览文件夹']],
    ['电子表格', ['读取单元格']],
    ['多维表格', ['查看数据表记录']],
    ['任务', ['查看任务详情']],
    ['妙记', ['读取飞书妙记转写', '搜索飞书妙记', '读取飞书妙记基础信息', '读取飞书妙记产物']],
    ['画板', ['查看画板内容']]
  ] as const;
  for (const [module, operations] of modules) {
    const name = module === '文档写入' ? '文档写入权限' : module + '访问权限';
    const trigger = screen.getByRole('button', { name: '查看' + name + '详情' });
    trigger.focus();
    fireEvent.click(trigger);
    const drawer = await screen.findByRole('dialog', { name });
    expect(
      within(drawer)
        .getAllByRole('term')
        .map((term) => term.textContent)
    ).toEqual(operations);
    const descriptions = within(drawer).getAllByRole('definition');
    expect(descriptions).toHaveLength(operations.length);
    for (const [index, description] of descriptions.entries()) {
      expect(description.textContent?.trim()).toBeTruthy();
      expect(description.textContent).not.toBe(operations[index]);
    }
    expect(drawer.textContent).not.toMatch(/feishu-|[a-z]+:[a-z]+|scope|offline_access/i);
    fireEvent.keyDown(drawer, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(trigger);
  }
  expect(window.open).not.toHaveBeenCalled();
  expect(apiCommand).not.toHaveBeenCalled();
});
it('requires choosing the account before offering scoped consent when two people are connected', async () => {
  const second = { ...identity, id: 'user-2', label: '李敏' };
  const identities = [identity, second, app];
  const summary = { ...base, identities, selectedId: null, account: null };
  vi.mocked(apiGet).mockResolvedValue(summary);
  show();
  await screen.findByText('李敏');
  expect(screen.getByRole('switch', { name: '日历访问权限' }).hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('combobox', { name: '选择飞书账号' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '补充授权' })).toBeNull();
  expect(screen.queryByText(app.label)).toBeNull();
  vi.mocked(apiGet).mockResolvedValue({
    ...base,
    identities,
    selectedId: second.id,
    account: { ...base.account, label: second.label },
    userBinding: { ...base.userBinding, connectionId: second.id }
  });
  fireEvent.mouseDown(screen.getByRole('combobox', { name: '选择飞书账号' }));
  fireEvent.click(await screen.findByText('李敏', { selector: '.ant-select-item-option-content' }));
  const calendar = screen.getByRole('switch', { name: '日历访问权限' });
  await waitFor(() => expect(calendar.hasAttribute('disabled')).toBe(false));
  fireEvent.click(calendar);
  expect((await screen.findByRole('status')).textContent).toContain(
    'user-2 calendar:calendar.event:read'
  );
});

it.each([
  [
    '日历',
    '查看日历列表',
    'calendar:calendar:read calendar:calendar.event:read calendar:calendar.event:update calendar:calendar.event:delete'
  ],
  ['文档', '阅读文档', 'docx:document:readonly'],
  ['文档写入', '新建文档', 'docx:document:create docx:document:write_only docx:document:readonly'],
  ['知识库', '查看知识空间', 'wiki:space:retrieve wiki:node:read wiki:node:retrieve'],
  ['云盘', '浏览文件夹', 'space:document:retrieve'],
  ['电子表格', '读取单元格', 'sheets:spreadsheet:readonly'],
  ['多维表格', '查看数据表记录', 'base:record:retrieve'],
  ['任务', '查看任务详情', 'task:task:read'],
  [
    '妙记',
    '读取飞书妙记转写',
    'minutes:minutes.transcript:export minutes:minutes.search:read minutes:minutes.basic:read minutes:minutes.artifacts:read'
  ],
  ['画板', '查看画板内容', 'board:whiteboard:node:read']
])(
  'requests only the scope for %s / %s on an account with many existing grants',
  async (module, title, scope) => {
    const existing = Array.from({ length: 60 }, (_, n) => 'historical:' + n);
    vi.mocked(apiGet).mockResolvedValue({
      ...base,
      account: { ...base.account, scopes: existing },
      userBinding: { ...base.userBinding, grantedScopes: existing }
    });
    show();
    const group = module === '文档写入' ? '文档写入权限' : module + '访问权限';
    await screen.findByRole('button', { name: '连接另一个账号' });
    const toggle = screen.getByRole('switch', { name: group });
    expect(toggle.closest('li')?.textContent).toContain(title);
    expect(screen.queryByRole('switch', { name: /审批访问权限/ })).toBeNull();
    fireEvent.click(toggle);
    const request = await screen.findByRole('status');
    expect(request.textContent?.trim().split(/\s+/).sort()).toEqual(
      ('user-1 ' + scope + ' offline_access').split(' ').sort()
    );
    expect(request.getAttribute('data-retain')).toBe('true');
  }
);

it('confirms before disabling one account module in KeeCo and restores an existing grant locally', async () => {
  let disabledModules: string[] = [];
  vi.mocked(apiGet).mockImplementation(async () => ({
    ...base,
    account: { ...base.account, scopes: ['docx:document', 'task:task:read'], disabledModules }
  }));
  vi.mocked(apiRequest).mockImplementation(async (_path, options) => {
    disabledModules = (options?.body as { enabled: boolean }).enabled ? [] : ['documents'];
  });
  show();
  await screen.findByRole('button', { name: '连接另一个账号' });
  const toggle = () => screen.getByRole('switch', { name: '文档访问权限' });
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  fireEvent.click(toggle());
  const notice = await screen.findByRole('dialog', { name: '在 KeeCo 中停用文档访问权限？' });
  expect(within(notice).getByText(/张明.*飞书端/)).toBeTruthy();
  fireEvent.click(within(notice).getByRole('button', { name: /取\s*消/ }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  expect(apiRequest).not.toHaveBeenCalled();
  fireEvent.click(toggle());
  const confirm = within(await screen.findByRole('dialog')).getByRole('button', {
    name: '仅在 KeeCo 停用'
  });
  vi.mocked(apiRequest).mockRejectedValueOnce(new Error('暂时无法保存'));
  fireEvent.click(confirm);
  await within(await screen.findByRole('dialog')).findByRole('alert');
  expect(toggle().getAttribute('aria-checked')).toBe('true');
  const retry = await within(screen.getByRole('dialog')).findByRole('button', {
    name: '仅在 KeeCo 停用'
  });
  fireEvent.click(retry);
  expect(apiRequest).toHaveBeenCalledTimes(2);
  const path = '/api/v1/standard-plugins/installations/installed/feishu-permissions';
  expect(apiRequest).toHaveBeenLastCalledWith(path, {
    method: 'PATCH',
    body: { connectionId: identity.id, module: 'documents', enabled: false }
  });
  await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('false'));
  expect(screen.getByRole('switch', { name: '任务访问权限' }).getAttribute('aria-checked')).toBe(
    'true'
  );
  expect(toggle().closest('li')?.textContent).toContain('已在 KeeCo 停用');
  fireEvent.click(toggle());
  await waitFor(() => expect(toggle().getAttribute('aria-checked')).toBe('true'));
  expect(apiRequest).toHaveBeenLastCalledWith(path, {
    method: 'PATCH',
    body: { connectionId: identity.id, module: 'documents', enabled: true }
  });
  expect(window.open).not.toHaveBeenCalled();
  expect(apiCommand).not.toHaveBeenCalled();
});
it.each([true, false])(
  'restores a locally disabled module only after its missing grant is confirmed (granted=%s)',
  async (granted) => {
    const disabled = { ...base, account: { ...base.account, disabledModules: ['documents'] } };
    vi.mocked(apiGet).mockResolvedValue(disabled);
    vi.mocked(apiRequest).mockResolvedValue(undefined);
    show();
    await screen.findByRole('button', { name: '连接另一个账号' });
    const toggle = screen.getByRole('switch', { name: '文档访问权限' });
    fireEvent.click(toggle);
    const confirmed = await screen.findByRole('button', { name: '模拟飞书确认' });
    expect(apiRequest).not.toHaveBeenCalled();
    if (granted)
      vi.mocked(apiGet).mockResolvedValue({
        ...disabled,
        account: { ...disabled.account, scopes: ['docx:document'] }
      });
    fireEvent.click(confirmed);
    await waitFor(() => expect(screen.queryByRole('button', { name: '模拟飞书确认' })).toBeNull());
    if (granted)
      expect(apiRequest).toHaveBeenCalledWith(expect.stringContaining('/feishu-permissions'), {
        method: 'PATCH',
        body: { connectionId: identity.id, module: 'documents', enabled: true }
      });
    else expect(apiRequest).not.toHaveBeenCalled();
  }
);
it('updates only the confirmed module after the account grant report is refreshed', async () => {
  vi.mocked(apiGet).mockResolvedValue(base);
  show();
  await screen.findByRole('button', { name: '连接另一个账号' });
  const toggle = screen.getByRole('switch', { name: '文档访问权限' });
  fireEvent.click(toggle);
  const confirmed = await screen.findByRole('button', { name: '模拟飞书确认' });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  vi.mocked(apiGet).mockResolvedValue({
    ...base,
    account: { ...base.account, scopes: [...base.account.scopes, 'docx:document:readonly'] }
  });
  fireEvent.click(confirmed);
  await waitFor(() => expect(toggle.getAttribute('aria-checked')).toBe('true'));
  expect(screen.getByRole('switch', { name: '日历访问权限' }).getAttribute('aria-checked')).toBe(
    'false'
  );
});
it('starts web authorization on the original legacy connection directly from its switch', async () => {
  const url = 'https://accounts.feishu.cn/oauth/v1/device/verify?user_code=test';
  vi.mocked(apiGet).mockResolvedValue({
    ...base,
    userBinding: undefined,
    legacyConnectionId: identity.id
  });
  vi.mocked(apiCommand).mockResolvedValue({ authorizeUrl: url });
  show();
  await screen.findByRole('button', { name: '连接另一个账号' });
  fireEvent.click(screen.getByRole('switch', { name: '任务访问权限' }));
  await waitFor(() =>
    expect(window.open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer')
  );
  expect(apiCommand).toHaveBeenCalledWith('/api/v1/connectors/feishu', {
    action: 'authorize',
    connectionId: identity.id,
    requestedScopes: ['task:task:read']
  });
});
it('opens the browser from the first switch click and leaves the module off after cancellation', async () => {
  const actual = await vi.importActual<typeof dialogs>(
    '@keeco/plugins/connections/client/GenericConnectionDialog'
  );
  vi.spyOn(dialogs, 'GenericConnectionDialog').mockImplementation(actual.GenericConnectionDialog);
  const replace = vi.fn();
  vi.mocked(window.open).mockReturnValue({
    location: { replace },
    closed: false
  } as unknown as Window);
  const url = 'https://accounts.feishu.cn/oauth/v1/device/verify';
  vi.mocked(apiGet).mockResolvedValue({ identities: [], selectedId: null, account: null });
  vi.mocked(apiCommand).mockResolvedValue({
    attemptId: 'new-consent',
    status: 'pending',
    requestedScopes: ['task:task:read', 'offline_access'],
    step: { kind: 'show-code', verificationUri: url, userCode: 'from-feishu', intervalSec: 60 }
  });
  vi.mocked(apiRequest).mockResolvedValue({ canceled: true });
  show();
  await screen.findByRole('button', { name: '去认证' });
  const toggle = screen.getByRole('switch', { name: '任务访问权限' });
  fireEvent.click(toggle);
  expect(window.open).toHaveBeenCalledWith('about:blank', '_blank');
  await waitFor(() => expect(replace).toHaveBeenCalledWith(url));
  expect(window.open).toHaveBeenCalledTimes(1);
  expect(apiCommand).toHaveBeenCalledWith('/api/v1/connections/attempts', {
    providerId: 'feishu',
    authMethod: 'device-code',
    requestedScopes: ['task:task:read', 'offline_access'],
    returnTo: { kind: 'plugin-detail' }
  });
  expect(toggle.getAttribute('aria-checked')).toBe('false');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(toggle.hasAttribute('disabled')).toBe(false));
  expect(toggle.getAttribute('aria-checked')).toBe('false');
});
it.each([true, false])(
  'reconnects an expired account using its original binding (legacy=%s)',
  async (legacy) => {
    vi.mocked(apiGet).mockResolvedValue({
      ...base,
      account: { ...base.account, status: 'expired' },
      ...(legacy ? { userBinding: undefined, legacyConnectionId: identity.id } : {})
    });
    show();
    fireEvent.click(await screen.findByRole('button', { name: '重新连接' }));
    const dialog = legacy
      ? await screen.findByRole('dialog')
      : await screen.findByRole('group', { name: '重新连接 · 张明' });
    expect(dialog.textContent).toContain(identity.id);
    if (!legacy) {
      const request = within(dialog).getByRole('status');
      expect(request.textContent?.trim()).toBe(identity.id + ' offline_access');
      expect(request.getAttribute('data-retain')).toBe('true');
    }
  }
);

it('keeps a failed browser request compact and retries the same operation on the original account', async () => {
  const actual = await vi.importActual<typeof dialogs>(
    '@keeco/plugins/connections/client/GenericConnectionDialog'
  );
  const dialog = vi
    .spyOn(dialogs, 'GenericConnectionDialog')
    .mockImplementation(actual.GenericConnectionDialog);
  vi.mocked(apiGet).mockResolvedValue(base);
  vi.mocked(apiCommand)
    .mockRejectedValueOnce(new Error('飞书暂时无法连接'))
    .mockRejectedValueOnce(new Error('飞书暂时无法连接'));
  try {
    show();
    await screen.findByRole('button', { name: '连接另一个账号' });
    fireEvent.click(screen.getByRole('switch', { name: '电子表格访问权限' }));
    const card = within(await screen.findByRole('region', { name: '飞书账号' }));
    await card.findByText('飞书暂时无法连接');
    expect(card.queryByText('授权范围')).toBeNull();
    expect(card.queryByText('sheets:spreadsheet:readonly')).toBeNull();
    fireEvent.click(card.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(apiCommand).toHaveBeenCalledTimes(2));
    for (const [, payload] of vi.mocked(apiCommand).mock.calls) {
      expect(payload).toMatchObject({
        connectionId: 'user-1',
        requestedScopes: ['sheets:spreadsheet:readonly', 'offline_access'],
        includeGrantedScopes: true
      });
    }
  } finally {
    dialog.mockRestore();
  }
});

it('opens official registration for a first-time user and continues account consent with the registered client', async () => {
  const url = 'https://open.feishu.cn/page/cli?user_code=example';
  const open = vi.spyOn(window, 'open').mockReturnValue(null);
  try {
    vi.mocked(apiGet).mockResolvedValue({ identities: [], selectedId: null, account: null });
    vi.mocked(apiResponse)
      .mockResolvedValueOnce(
        Response.json({ phase: 'waiting', attemptId: 'attempt', url, intervalMs: 40 })
      )
      .mockResolvedValueOnce(Response.json({ phase: 'ready', appId: 'registered' }));
    show();
    const connect = await screen.findByRole('button', { name: '去认证' });
    expect(apiResponse).not.toHaveBeenCalled();
    fireEvent.click(connect);
    fireEvent.click(await screen.findByRole('button', { name: '模拟缺少应用登记' }));
    expect(
      (await screen.findByRole('link', { name: '打开飞书授权网页' })).getAttribute('href')
    ).toBe(url);
    expect(screen.queryByRole('textbox')).toBeNull();
    await waitFor(() =>
      expect(screen.getByRole('status').getAttribute('data-app')).toBe('registered')
    );
    expect(screen.getByRole('status').getAttribute('data-setup')).toBe('false');
    expect(screen.getByRole('status').getAttribute('data-web')).toBe('true');
    expect(screen.getByRole('status').textContent?.trim()).toBe('offline_access');
    expect(open).toHaveBeenCalledWith(url, '_blank', 'noopener,noreferrer');
    expect(apiResponse).toHaveBeenLastCalledWith(
      expect.stringContaining('/installed/feishu-personal-app'),
      expect.objectContaining({ body: { action: 'poll', attemptId: 'attempt' } })
    );
  } finally {
    open.mockRestore();
  }
});

it('replaces the centered authentication action with the verified account only after confirmation', async () => {
  const focusWindow = mockDesktopFocus();
  vi.mocked(apiGet).mockResolvedValue({ identities: [], selectedId: null, account: null });
  show();
  const region = within(await screen.findByRole('region', { name: '飞书账号' }));
  const start = await region.findByRole('button', { name: '去认证' });
  expect(region.getAllByRole('button')).toHaveLength(1);
  fireEvent.click(start);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(region.queryByText('已认证 · 网页授权')).toBeNull();
  expect(focusWindow).not.toHaveBeenCalled();
  vi.mocked(apiGet).mockResolvedValue(base);
  fireEvent.click(await region.findByRole('button', { name: '模拟飞书确认' }));
  await region.findByText('张明');
  await region.findByText('已认证 · 网页授权');
  await region.findByRole('button', { name: '连接另一个账号' });
  expect(region.queryByRole('button', { name: '去认证' })).toBeNull();
  expect(focusWindow).toHaveBeenCalledOnce();
});

it.each(['open-url', 'show-code'] as const)(
  'keeps the %s browser consent step and its provider response in the account card',
  async (kind) => {
    const focusWindow = mockDesktopFocus();
    const actual = await vi.importActual<typeof dialogs>(
      '@keeco/plugins/connections/client/GenericConnectionDialog'
    );
    const dialog = vi
      .spyOn(dialogs, 'GenericConnectionDialog')
      .mockImplementation(actual.GenericConnectionDialog);
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const url = 'https://accounts.feishu.cn/oauth/v1/device/verify';
    const userCode = 'test-code-from-response';
    vi.mocked(apiGet).mockResolvedValue({ identities: [], selectedId: null, account: null });
    vi.mocked(apiCommand).mockResolvedValue({
      attemptId: 'consent-attempt',
      status: 'pending',
      requestedScopes: ['offline_access'],
      step:
        kind === 'show-code'
          ? { kind, verificationUri: url, userCode, intervalSec: 60 }
          : { kind, url }
    });
    vi.mocked(apiRequest).mockResolvedValue({ canceled: true });
    try {
      show();
      const card = within(await screen.findByRole('region', { name: '飞书账号' }));
      fireEvent.click(await card.findByRole('button', { name: '去认证' }));
      const link = await card.findByRole('link', { name: '打开飞书授权网页' });
      expect(link.getAttribute('href')).toBe(url);
      expect(card.getByRole('status').textContent?.includes(userCode)).toBe(kind === 'show-code');
      expect(card.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
      fireEvent.click(card.getByRole('button', { name: '取消' }));
      await card.findByRole('button', { name: '去认证' });
      expect(apiRequest).toHaveBeenCalledWith('/api/v1/connections/attempts/consent-attempt', {
        method: 'DELETE'
      });
      expect(focusWindow).not.toHaveBeenCalled();
    } finally {
      dialog.mockRestore();
      open.mockRestore();
    }
  }
);

it('cancels an in-flight registration from the card without publishing an account', async () => {
  vi.mocked(apiGet).mockResolvedValue({ identities: [], selectedId: null, account: null });
  let finish!: (response: Response) => void;
  vi.mocked(apiResponse).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  show();
  const card = within(await screen.findByRole('region', { name: '飞书账号' }));
  fireEvent.click(await card.findByRole('button', { name: '去认证' }));
  fireEvent.click(await card.findByRole('button', { name: '模拟缺少应用登记' }));
  fireEvent.click(await card.findByRole('button', { name: '取消' }));
  finish(Response.json({ phase: 'ready', appId: 'late-app' }));
  expect(await card.findByRole('button', { name: '去认证' })).toBeTruthy();
  expect(card.queryByText('已认证 · 网页授权')).toBeNull();
  expect(card.queryByRole('status')).toBeNull();
});
