import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ConfigProvider } from 'antd';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiGet, apiCommand } from '@keeco/shared/api';
import { applicationsApi } from '@keeco/shared/api/applications';
import { ApiError } from '@keeco/shared/api/errors';
import {
  applicationFixture as fixture,
  applicationInstallationFixture as installation,
  applicationInstallationDetailFixture as installedDetail,
  applicationCapabilityFixture as capability,
  applicationFixtureId as id
} from '@keeco/shared/test/application-fixtures';
import AppStorePage from './AppStorePage';
const auth = vi.hoisted(() => ({
  user: { kind: 'local-owner', ownerId: 'owner-one', accountId: '' },
  status: 'authenticated'
}));
vi.mock('@keeco/shared/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@keeco/shared/api')>()),
  apiGet: vi.fn(),
  apiCommand: vi.fn()
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => auth }));
vi.mock('@keeco/plugins/builtin/external-agents/client/hooks/useExternalAgents', () => ({
  useExternalAgents: () => ({
    data: { agents: [] },
    loading: false,
    settled: true,
    refresh: async () => {}
  })
}));
vi.mock('@keeco/shared/hooks', () => ({ useSelfModels: () => ({ data: [] }) }));
vi.mock('@keeco/components/advanced/ProPageContainer', () => ({
  ProPageContainer: ({ children, title }: { children: React.ReactNode; title?: string }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  )
}));
vi.mock('@keeco/shared/api/applications', () => ({
  applicationsApi: {
    browse: vi.fn(),
    detail: vi.fn(),
    installations: vi.fn(),
    installationDetail: vi.fn(),
    capabilities: vi.fn(),
    permissionCapabilities: vi.fn(),
    versions: vi.fn().mockResolvedValue([]),
    install: vi.fn(),
    control: vi.fn(),
    retry: vi.fn(),
    contributions: vi.fn(),
    create: vi.fn(),
    appendVersion: vi.fn(),
    publish: vi.fn()
  }
}));
function Path() {
  const location = useLocation();
  return (
    <>
      <output aria-label="location">{location.pathname + location.search}</output>
      <output aria-label="navigation-state">{JSON.stringify(location.state)}</output>
    </>
  );
}
function mount(path = '/market') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } }
  });
  const tree = (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={[path]}>
          <AppStorePage />
          <Path />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
  return { ...render(tree), client, tree };
}
beforeEach(() => {
  vi.mocked(applicationsApi.versions).mockResolvedValue([]);
  auth.user.ownerId = 'owner-one';
  auth.status = 'authenticated';
  vi.mocked(apiGet).mockResolvedValue({ capabilities: [], executors: [], records: [] });
  vi.mocked(applicationsApi.browse).mockResolvedValue([structuredClone(fixture)]);
  vi.mocked(applicationsApi.detail).mockResolvedValue(structuredClone(fixture));
  vi.mocked(applicationsApi.installations).mockResolvedValue([]);
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue(structuredClone(installedDetail));
  vi.mocked(applicationsApi.permissionCapabilities).mockResolvedValue([
    structuredClone(capability)
  ]);
  vi.mocked(applicationsApi.contributions).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('shows the five persistent categories and filters by declared components', async () => {
  const skill = structuredClone(fixture);
  skill.app = { ...skill.app, id: id(20), key: 'example.research' };
  skill.version = { ...skill.version, id: id(21), appId: skill.app.id };
  skill.version.definition = {
    ...skill.version.definition,
    key: skill.app.key,
    meta: { ...skill.version.definition.meta, name: '研究方法' },
    components: [{ key: 'research', driver: 'skill', entry: 'skills/research/SKILL.md' }]
  };
  vi.mocked(applicationsApi.browse).mockResolvedValue([fixture, skill]);
  mount('/market/mcp');
  const categories = screen.getByRole('navigation', { name: '能力分类' });
  expect(
    within(categories)
      .getAllByRole('link')
      .map((link) => link.textContent)
  ).toEqual(['协议', '智能体', '插件', '技能', 'MCP', '应用']);
  expect(await screen.findByRole('link', { name: /知识库/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /研究方法/ })).toBeNull();
  fireEvent.click(within(categories).getByRole('link', { name: '技能' }));
  expect(await screen.findByRole('link', { name: /研究方法/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /知识库/ })).toBeNull();
  fireEvent.click(within(categories).getByRole('link', { name: '插件' }));
  expect(await screen.findByText('此分类暂无可用内容')).toBeTruthy();
  fireEvent.click(within(categories).getByRole('link', { name: '应用' }));
  expect(await screen.findByRole('link', { name: /研究方法/ })).toBeTruthy();
  expect(screen.getByRole('link', { name: /知识库/ })).toBeTruthy();
});
it('keeps the category, search, and focus when returning from an MCP detail', async () => {
  mount('/market/mcp?search=知识');
  fireEvent.click(await screen.findByRole('link', { name: /知识库/ }));
  expect(await screen.findByRole('heading', { name: '知识库' })).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toContain('/market/mcp?search=');
  expect(screen.getByRole('link', { name: 'MCP' }).getAttribute('aria-current')).toBe('page');
  fireEvent.click(screen.getByRole('button', { name: '返回列表' }));
  const row = await screen.findByRole('link', { name: /知识库/ });
  await waitFor(() => expect(document.activeElement).toBe(row));
  expect((screen.getByRole('textbox', { name: '搜索MCP' }) as HTMLInputElement).value).toBe('知识');
});
it('shows protocol support without catalog requests or installation controls', () => {
  mount('/market/protocols');
  const page = screen.getByRole('region', { name: '协议' });
  expect(
    within(page)
      .getAllByRole('heading', { level: 2 })
      .map((node) => node.textContent)
  ).toEqual(['MCP', 'ACP', 'A2A', 'A2UI']);
  expect(within(page).getAllByText('已支持')).toHaveLength(4);
  expect(within(page).queryByRole('button')).toBeNull();
  expect(applicationsApi.browse).not.toHaveBeenCalled();
  expect(applicationsApi.installations).not.toHaveBeenCalled();
});
it('keeps agents separate from MCP services and host applications', async () => {
  const agent = structuredClone(fixture);
  agent.app = { ...agent.app, id: id(30), key: 'example.agent' };
  agent.version = { ...agent.version, id: id(31), appId: agent.app.id };
  agent.version.definition = {
    ...agent.version.definition,
    key: agent.app.key,
    meta: { ...agent.version.definition.meta, name: '研究智能体' },
    components: [{ key: 'agent', driver: 'agent-adapter', adapter: 'acp', connection: 'agent' }],
    requirements: {
      ...agent.version.definition.requirements,
      connections: [
        { key: 'agent', adapter: 'acp', required: true, configurationSchema: { type: 'object' } }
      ]
    }
  };
  vi.mocked(applicationsApi.browse).mockResolvedValue([fixture, agent]);
  mount('/market/agents');
  expect(await screen.findByRole('link', { name: /研究智能体/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /知识库/ })).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: 'MCP' }));
  expect(await screen.findByRole('link', { name: /知识库/ })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /研究智能体/ })).toBeNull();
});
it('preserves old component detail links and redirects the old landing page to protocols', async () => {
  const first = mount('/market/components');
  expect(await screen.findByRole('region', { name: '协议' })).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toBe('/market/protocols');
  first.unmount();
  mount(`/market/components?app=${fixture.app.id}`);
  expect(await screen.findByRole('heading', { name: '知识库' })).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toBe(
    `/market/applications?app=${fixture.app.id}`
  );
});
it('renders app.yaml content, preserves search across navigation, and treats 智能体 only as a tag', async () => {
  mount('/market?search=知识');
  expect(await screen.findByText('知识库')).toBeTruthy();
  expect(screen.queryByText('智能体应用')).toBeNull();
  fireEvent.click(screen.getByRole('link', { name: /知识库/ }));
  expect(await screen.findByRole('heading', { name: '知识库' })).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toContain(`app=${fixture.app.id}`);
  expect(screen.getByText('搜索已连接的知识库内容')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回列表' }));
  const row = await screen.findByRole('link', { name: /知识库/ });
  expect((screen.getByRole('textbox', { name: '搜索应用' }) as HTMLInputElement).value).toBe(
    '知识'
  );
  await waitFor(() => expect(document.activeElement).toBe(row));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索应用' }), {
    target: { value: '不存在的功能' }
  });
  expect(await screen.findByText('没有找到匹配的应用')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除筛选' }));
  expect(await screen.findByText('知识库')).toBeTruthy();
});
it('does not issue owner-scoped requests until authenticated', () => {
  auth.status = 'loading';
  mount();
  expect(applicationsApi.browse).not.toHaveBeenCalled();
  expect(applicationsApi.installations).not.toHaveBeenCalled();
});
it('keeps a failed catalog distinct from an empty catalog and offers retry', async () => {
  vi.mocked(applicationsApi.browse).mockRejectedValueOnce(new Error('offline'));
  mount();
  expect(await screen.findByText('部分应用信息读取失败')).toBeTruthy();
  expect(screen.queryByText('暂无可用应用')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('知识库')).toBeTruthy();
});
it('installs once through the standard request and shows connection-required instead of ready', async () => {
  const waiting = {
    ...installation,
    effective: null,
    observedState: 'failed' as const,
    failure: { code: 'connection-required' as const, message: '请先连接知识库。' }
  };
  vi.mocked(applicationsApi.install).mockResolvedValue(waiting);
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...fixture,
    installation: waiting
  });
  mount(`/settings/capabilities/mcp?app=${fixture.app.id}&tab=installation`);
  const button = await screen.findByRole('button', { name: '安装' });
  expect(screen.queryByRole('heading', { name: '安装应用' })).toBeNull();
  fireEvent.click(button);
  fireEvent.click(button);
  expect(await screen.findByText('请先连接知识库。')).toBeTruthy();
  expect(applicationsApi.install).toHaveBeenCalledTimes(1);
  expect(applicationsApi.install).toHaveBeenCalledWith({
    appId: fixture.app.id,
    versionId: fixture.version.id,
    requestKey: expect.any(String),
    configuration: {}
  });
  expect(applicationsApi.capabilities).not.toHaveBeenCalled();
  expect(screen.getByLabelText('location').textContent).toContain(
    `installation=${installation.id}`
  );
});
it('does not offer an install while installation discovery has failed', async () => {
  vi.mocked(applicationsApi.installations).mockRejectedValue(new Error('offline'));
  mount(`/settings/capabilities/mcp?app=${fixture.app.id}&tab=installation`);
  expect(await screen.findByText('安装状态读取失败')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '安装' })).toBeNull();
});
it('shows a withdrawn installed release through its own detail, not the current published catalog', async () => {
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...installedDetail,
    app: { ...fixture.app, publication: { versionId: null, revision: 2 } }
  });
  mount('/market?section=installed');
  fireEvent.click(await screen.findByRole('link', { name: /知识库/ }));
  expect(await screen.findByRole('heading', { name: '知识库' })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(applicationsApi.detail).not.toHaveBeenCalled();
  expect(applicationsApi.browse).not.toHaveBeenCalled();
});
it('uses the latest control revision, shows failed changes and does not optimistically hide the installation', async () => {
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  vi.mocked(applicationsApi.control).mockRejectedValue(
    new ApiError(409, 'conflict', { error: { code: 'app_conflict' } })
  );
  mount(`/settings/capabilities/mcp?installation=${installation.id}&tab=installation`);
  fireEvent.click(await screen.findByRole('button', { name: '停用' }));
  expect(await screen.findByText('应用状态已变化，请刷新后重试。')).toBeTruthy();
  expect(applicationsApi.control).toHaveBeenCalledWith(installation.id, {
    action: 'disable',
    expectedRevision: 1
  });
  expect(screen.getByRole('button', { name: '停用' })).toBeTruthy();
});
it('requires an explicit uninstall confirmation', async () => {
  vi.mocked(applicationsApi.control).mockResolvedValue({
    ...installation,
    desiredState: 'uninstalled',
    observedState: 'uninstalled',
    effective: null,
    controlRevision: 2
  });
  mount(`/settings/capabilities/mcp?installation=${installation.id}&tab=installation`);
  fireEvent.click(await screen.findByRole('button', { name: '卸载' }));
  expect(applicationsApi.control).not.toHaveBeenCalled();
  const dialog = await screen.findByRole('dialog');
  fireEvent.click(within(dialog).getByRole('button', { name: '确认' }));
  await waitFor(() =>
    expect(applicationsApi.control).toHaveBeenCalledWith(installation.id, {
      action: 'uninstall',
      expectedRevision: 1
    })
  );
});
it('lists persisted draft versions and publishes the explicitly selected version only', async () => {
  const draft = { ...fixture.app, publication: { versionId: null, revision: 0 } };
  vi.mocked(applicationsApi.contributions).mockResolvedValue([
    { app: draft, versions: [fixture.version] }
  ]);
  vi.mocked(applicationsApi.publish).mockResolvedValue(fixture.app);
  mount('/market?section=contribute');
  expect(await screen.findByText('仅已保存')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '加入个人目录' }));
  await waitFor(() =>
    expect(applicationsApi.publish).toHaveBeenCalledWith(fixture.app.id, fixture.version.id, 0)
  );
  expect(await screen.findByText('此版本已加入个人目录，可以从详情页安装。')).toBeTruthy();
});
it('isolates cached catalog data after owner changes', async () => {
  const rendered = mount();
  expect(await screen.findByText('知识库')).toBeTruthy();
  auth.user.ownerId = 'owner-two';
  vi.mocked(applicationsApi.browse).mockResolvedValue([]);
  rendered.rerender(
    <ConfigProvider>
      <QueryClientProvider client={rendered.client}>
        <MemoryRouter>
          <AppStorePage />
        </MemoryRouter>
      </QueryClientProvider>
    </ConfigProvider>
  );
  await waitFor(() => expect(screen.queryByText('知识库')).toBeNull());
});
it('can select a specific installation when an application has more than one', async () => {
  const second = {
    ...installation,
    id: id(20),
    target: { kind: 'local-device' as const, hostId: id(21), host: 'mobile' as const }
  };
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation, second]);
  mount(`/settings/capabilities/mcp?app=${fixture.app.id}&tab=installation`);
  expect(await screen.findByText('手机与平板 · 已安装')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: '管理' })[1]!);
  await waitFor(() =>
    expect(applicationsApi.installationDetail).toHaveBeenCalledWith(
      second.id,
      expect.any(AbortSignal)
    )
  );
});

it('hands the exact ready installation to the shared session picker without granting capabilities', async () => {
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  mount(`/market/mcp?installation=${installation.id}`);
  fireEvent.click(await screen.findByRole('button', { name: '立即试用' }));
  expect(screen.getByLabelText('location').textContent).toBe('/agent');
  expect(JSON.parse(screen.getByLabelText('navigation-state').textContent!)).toEqual({
    applicationInstallationId: installation.id
  });
  expect(applicationsApi.install).not.toHaveBeenCalled();
  expect(applicationsApi.control).not.toHaveBeenCalled();
});

it('opens row actions without navigating and hands a ready installation to the session', async () => {
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  mount('/market/mcp');
  fireEvent.click(await screen.findByRole('button', { name: '知识库的更多操作' }));
  expect(screen.getByLabelText('location').textContent).toBe('/market/mcp');
  fireEvent.click(await screen.findByRole('menuitem', { name: '立即试用' }));
  await waitFor(() => expect(screen.getByLabelText('location').textContent).toBe('/agent'));
  expect(JSON.parse(screen.getByLabelText('navigation-state').textContent!)).toEqual({
    applicationInstallationId: installation.id
  });
  expect(applicationsApi.control).not.toHaveBeenCalled();
});

it('requires confirmation to uninstall from a settings row and keeps failures actionable', async () => {
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  vi.mocked(applicationsApi.control).mockRejectedValueOnce(new Error('offline'));
  mount('/settings/capabilities/mcp');
  fireEvent.click(await screen.findByRole('button', { name: '知识库的更多操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '卸载' }));
  const dialog = await screen.findByRole('dialog', { name: '卸载此应用？' });
  expect(applicationsApi.control).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '卸载' }));
  await waitFor(() =>
    expect(applicationsApi.control).toHaveBeenCalledWith(installation.id, {
      action: 'uninstall',
      expectedRevision: installation.controlRevision
    })
  );
  expect(await within(dialog).findByRole('alert')).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toBe('/settings/capabilities/mcp');
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('routes installation through the existing form and keeps ambiguous installations out of destructive actions', async () => {
  const first = mount('/market/mcp');
  fireEvent.click(await screen.findByRole('button', { name: '知识库的更多操作' }));
  fireEvent.click(await screen.findByRole('menuitem', { name: '安装' }));
  expect(await screen.findByRole('button', { name: '安装' })).toBeTruthy();
  expect(applicationsApi.install).not.toHaveBeenCalled();
  first.unmount();
  vi.mocked(applicationsApi.installations).mockResolvedValue([
    installation,
    { ...installation, id: id(20) }
  ]);
  mount('/market/mcp');
  fireEvent.click(await screen.findByRole('button', { name: '知识库的更多操作' }));
  expect(await screen.findByRole('menuitem', { name: '管理' })).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: '立即试用' }).getAttribute('aria-disabled')).toBe(
    'true'
  );
  expect(screen.queryByRole('menuitem', { name: '卸载' })).toBeNull();
});

it('shows product details first and routes management to the exact installation while retaining the return context', async () => {
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  mount(`/market/mcp?search=知识&installation=${installation.id}`);
  expect(await screen.findByRole('heading', { name: '知识库' })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.queryByRole('button', { name: '停用' })).toBeNull();
  expect(applicationsApi.control).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '管理' }));
  expect(await screen.findByRole('button', { name: '停用' })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.getByRole('button', { name: '停用' }).closest('header')).toBeTruthy();
  expect(screen.getByRole('button', { name: '卸载' }).closest('header')).toBeTruthy();
  expect(screen.getByRole('region', { name: '访问权限' })).toBeTruthy();
  expect(screen.getByLabelText('location').textContent).toContain(
    '/settings/capabilities/mcp?installation='
  );
  fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
  expect(await screen.findByRole('region', { name: '功能' })).toBeTruthy();
  const location = screen.getByLabelText('location').textContent!;
  expect(location).toContain('/market/mcp?');
  expect(new URLSearchParams(location.split('?')[1]).get('search')).toBe('知识');
  expect(screen.queryByRole('tab')).toBeNull();
});
it('redirects historical management deep links to settings', async () => {
  mount(`/market/skills?app=${fixture.app.id}&tab=permissions`);
  expect(await screen.findByRole('region', { name: '访问权限' })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(screen.getByLabelText('location').textContent).toContain('/settings/capabilities/skills?');
});
it('keeps destructive operations out of discovery menus', async () => {
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  mount('/market/mcp');
  fireEvent.click(await screen.findByRole('button', { name: '知识库的更多操作' }));
  expect(await screen.findByRole('menuitem', { name: '管理' })).toBeTruthy();
  expect(screen.queryByRole('menuitem', { name: '卸载' })).toBeNull();
});

it('keeps long feature lists expandable without hiding product information', async () => {
  const record = structuredClone(fixture);
  const feature = record.version.definition.capabilities[0]!;
  record.version.definition.capabilities = Array.from({ length: 6 }, (_, index) => ({
    ...feature,
    key: `feature${index}`,
    title: `功能 ${index}`
  }));
  vi.mocked(applicationsApi.detail).mockResolvedValue(record);
  mount(`/market/mcp?app=${record.app.id}`);
  expect(await screen.findByRole('region', { name: '信息' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '功能 5' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看全部 6 项功能' }));
  expect(screen.getByRole('heading', { name: '功能 5' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起功能' }));
  expect(screen.queryByRole('heading', { name: '功能 5' })).toBeNull();
});

it.each(['documents', 'files', 'data'])(
  'shows and saves real %s permissions directly in management',
  async (domain) => {
    const detail = structuredClone(installedDetail);
    detail.app.key = `keeco.${domain}`;
    detail.app.kind = 'builtin';
    detail.version.definition.key = detail.app.key;
    detail.version.definition.kind = 'builtin';
    const permissionId = `${domain}.read`;
    const path = `/api/v1/applications/${detail.app.id}/permissions`;
    vi.mocked(applicationsApi.installationDetail).mockResolvedValue(detail);
    vi.mocked(applicationsApi.installations).mockResolvedValue([detail.installation]);
    vi.mocked(apiGet).mockResolvedValue({
      capabilities: [
        {
          id: permissionId,
          title: '读取内容',
          description: '读取当前应用内容',
          domain: '文件',
          contexts: [],
          registered: true,
          enabled: false,
          mode: 'unset',
          canAuthorize: true,
          settingsRevision: 2,
          definitionDigest: 'a'.repeat(64)
        }
      ]
    });
    vi.mocked(apiCommand)
      .mockResolvedValueOnce({
        changes: [{ capability: permissionId, enabled: true, mode: 'allow', revision: 3 }]
      })
      .mockResolvedValueOnce({
        changes: [{ capability: permissionId, enabled: false, mode: 'deny', revision: 4 }]
      });
    mount(`/settings/capabilities/applications?installation=${detail.installation.id}`);
    const control = await screen.findByRole('combobox', { name: '读取内容的授权方式' });
    expect(screen.queryByRole('tab')).toBeNull();
    expect(apiGet).toHaveBeenCalledWith(path, { inheritTenantScope: false });
    expect(apiCommand).not.toHaveBeenCalled();
    fireEvent.mouseDown(control);
    fireEvent.click(
      within((await screen.findByRole('listbox')).parentElement!).getByText('持续允许', {
        exact: true,
        selector: '.ant-select-item-option-content'
      })
    );
    await waitFor(() =>
      expect(apiCommand).toHaveBeenCalledWith(`${path}/mode`, {
        capability: permissionId,
        mode: 'allow',
        revision: 2,
        definitionDigest: 'a'.repeat(64)
      })
    );
    await screen.findByText('已保存持续授权。');
    fireEvent.mouseDown(control);
    fireEvent.click(
      within((await screen.findByRole('listbox')).parentElement!).getByText('撤销授权', {
        exact: true,
        selector: '.ant-select-item-option-content'
      })
    );
    await waitFor(() =>
      expect(apiCommand).toHaveBeenLastCalledWith(`${path}/mode`, {
        capability: permissionId,
        mode: 'deny',
        revision: 3,
        definitionDigest: 'a'.repeat(64)
      })
    );
  }
);

it('keeps required configuration validation when installation is submitted from the header', async () => {
  const detail = structuredClone(fixture);
  detail.version.definition.requirements.configurationSchema = {
    type: 'object',
    properties: { workspace: { type: 'string', title: '工作区' } },
    required: ['workspace']
  };
  vi.mocked(applicationsApi.detail).mockResolvedValue(detail);
  vi.mocked(applicationsApi.install).mockResolvedValue(installation);
  mount(`/settings/capabilities/mcp?app=${detail.app.id}`);
  const install = await screen.findByRole('button', { name: '安装' });
  fireEvent.click(install);
  await screen.findByText('请填写此项');
  expect(applicationsApi.install).not.toHaveBeenCalled();
  fireEvent.change(screen.getByRole('textbox', { name: '工作区' }), {
    target: { value: 'research' }
  });
  fireEvent.click(install);
  await waitFor(() =>
    expect(applicationsApi.install).toHaveBeenCalledWith(
      expect.objectContaining({ configuration: { workspace: 'research' } })
    )
  );
});
it('shows preparation in the action area without restoring the removed installation status section', async () => {
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...installedDetail,
    installation: { ...installation, observedState: 'pending', effective: null }
  });
  mount(`/settings/capabilities/mcp?installation=${installation.id}`);
  const preparing = await screen.findByText('准备中');
  expect(preparing.closest('header')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '安装状态' })).toBeNull();
});
it('prevents re-enabling a revoked release while preserving uninstall', async () => {
  vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
    ...installedDetail,
    version: { ...installedDetail.version, revokedAt: '2026-11-12T00:00:00.000Z' },
    installation: {
      ...installation,
      desiredState: 'disabled',
      observedState: 'disabled',
      effective: null
    }
  });
  mount(`/settings/capabilities/mcp?installation=${installation.id}`);
  expect(
    ((await screen.findByRole('button', { name: '启用' })) as HTMLButtonElement).disabled
  ).toBe(true);
  expect((screen.getByRole('button', { name: '卸载' }) as HTMLButtonElement).disabled).toBe(false);
  expect(screen.queryByRole('button', { name: '重试准备' })).toBeNull();
});
it('returns to the filtered settings list only after uninstall is confirmed by the backend', async () => {
  const removed = {
    ...installation,
    desiredState: 'uninstalled' as const,
    observedState: 'uninstalled' as const,
    effective: null,
    controlRevision: 2
  };
  vi.mocked(applicationsApi.installations).mockResolvedValue([installation]);
  vi.mocked(applicationsApi.control).mockImplementation(async () => {
    vi.mocked(applicationsApi.installationDetail).mockResolvedValue({
      ...installedDetail,
      installation: removed
    });
    vi.mocked(applicationsApi.installations).mockResolvedValue([]);
    return removed;
  });
  mount(`/settings/capabilities/mcp?installation=${installation.id}&search=知识`);
  fireEvent.click(await screen.findByRole('button', { name: '卸载' }));
  expect(screen.getByLabelText('location').textContent).toContain('installation=');
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: '确认' }));
  await waitFor(() =>
    expect(screen.getByLabelText('location').textContent).not.toContain('installation=')
  );
  expect(screen.getByLabelText('location').textContent).toContain(
    '/settings/capabilities/mcp?search='
  );
});

it.each(['去授权', '稍后设置'])(
  'offers %s only after a successful installation and never grants automatically',
  async (choice) => {
    vi.mocked(applicationsApi.install).mockResolvedValue(structuredClone(installation));
    mount(`/settings/capabilities/mcp?app=${fixture.app.id}`);
    expect(screen.queryByRole('dialog', { name: '安装完成' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: '安装' }));
    const prompt = await screen.findByRole('dialog', { name: '安装完成' });
    expect(prompt.textContent).toContain('是否现在设置访问权限');
    expect(apiCommand).not.toHaveBeenCalled();
    fireEvent.click(within(prompt).getByRole('button', { name: choice }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '安装完成' })).toBeNull());
    expect(screen.getByLabelText('navigation-state').textContent).not.toContain(
      'permissionSetupFor'
    );
    expect(screen.getByLabelText('location').textContent).toContain(
      `installation=${installation.id}`
    );
    expect(applicationsApi.install).toHaveBeenCalledTimes(1);
  }
);
it('never offers installation authorization after a failed install', async () => {
  vi.mocked(applicationsApi.install).mockRejectedValue(new Error('Failed to install'));
  mount(`/settings/capabilities/plugins?app=${fixture.app.id}`);
  fireEvent.click(await screen.findByRole('button', { name: '安装' }));
  await waitFor(() => expect(applicationsApi.install).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole('dialog', { name: '安装完成' })).toBeNull();
});

it.each(['agents', 'plugins', 'skills', 'mcp'])(
  'authorizes and revokes actual exported capabilities in %s settings',
  async (category) => {
    const detail = structuredClone(installedDetail);
    if (category === 'agents') {
      detail.version.definition.components = [
        {
          key: 'agent',
          driver: 'agent-adapter',
          adapter: 'codex',
          connection: 'agent'
        }
      ];
    } else if (category === 'plugins' || category === 'skills') {
      detail.version.definition.components.push({
        key: 'instructions',
        driver: 'skill',
        entry: 'skills/research/SKILL.md'
      });
    }
    const permissionId = category === 'agents' ? 'external.codex.run' : `app.${capability.id}`;
    const path = '/api/v1/account/capability-authorizations';
    vi.mocked(applicationsApi.installationDetail).mockResolvedValue(detail);
    vi.mocked(applicationsApi.installations).mockResolvedValue([detail.installation]);
    vi.mocked(apiGet).mockResolvedValue({
      capabilities: [
        {
          id: permissionId,
          title: '调用工具',
          description: '使用安装包提供的工具',
          domain: '应用',
          contexts: [],
          registered: true,
          enabled: false,
          mode: 'unset',
          canAuthorize: true,
          settingsRevision: 2,
          definitionDigest: 'a'.repeat(64)
        }
      ]
    });
    vi.mocked(apiCommand)
      .mockResolvedValueOnce({
        changes: [{ capability: permissionId, enabled: true, mode: 'allow', revision: 3 }]
      })
      .mockResolvedValueOnce({
        changes: [{ capability: permissionId, enabled: false, mode: 'deny', revision: 4 }]
      });
    mount(`/settings/capabilities/${category}?installation=${detail.installation.id}`);
    const control = await screen.findByRole('combobox', { name: '调用工具的授权方式' });
    expect(control.closest('.capability-permission-section')).toBeTruthy();
    expect(apiGet).toHaveBeenCalledWith(path, { query: { scope: 'system' } });
    expect(apiCommand).not.toHaveBeenCalled();
    for (const [label, mode, revision] of [
      ['持续允许', 'allow', 2],
      ['撤销授权', 'deny', 3]
    ] as const) {
      fireEvent.mouseDown(control);
      fireEvent.click(
        within((await screen.findByRole('listbox')).parentElement!).getByText(label, {
          exact: true,
          selector: '.ant-select-item-option-content'
        })
      );
      await waitFor(() =>
        expect(apiCommand).toHaveBeenLastCalledWith('/api/v1/account/capability-settings/mode', {
          capability: permissionId,
          mode,
          revision,
          scope: 'system',
          definitionDigest: 'a'.repeat(64)
        })
      );
      await screen.findByText(mode === 'allow' ? '已保存持续授权。' : '已撤销授权。');
    }
  }
);
