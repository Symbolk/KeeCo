import { ConfigProvider } from 'antd';
import {
  act,
  cleanup,
  fireEvent,
  render as renderBase,
  screen,
  waitFor,
  within
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CapabilityAuthorizationPage from './CapabilityAuthorizationPage';
import { PersistentPermissionAction } from './PersistentPermissionAction';
const render = (ui: React.ReactNode) =>
  renderBase(ui, {
    wrapper: ({ children }) => (
      <ConfigProvider theme={{ token: { motion: false } }}>{children}</ConfigProvider>
    )
  });
const { get, command } = vi.hoisted(() => ({ get: vi.fn(), command: vi.fn() }));
async function selectPermission(control: HTMLElement, option: string) {
  fireEvent.mouseDown(control);
  const list = await screen.findByRole('listbox');
  fireEvent.click(
    within(list.parentElement!).getByText(option, {
      exact: true,
      selector: '.ant-select-item-option-content'
    })
  );
}

vi.mock('@keeco/shared/api', () => ({ apiGet: get, apiCommand: command }));
afterEach(cleanup);
beforeEach(() => {
  get.mockReset();
  command.mockReset();
});
const catalog = {
  executors: ['builtin:assistant'],
  capabilities: [
    {
      id: 'knowledge.search',
      title: '检索知识',
      domain: '知识',
      description: '发现可访问知识',
      definitionDigest: 'a'.repeat(64),
      delegated: true,
      contexts: [
        { id: 'personal', name: '个人资料', canRemember: true },
        { id: 'company', name: '企业资料', canRemember: false }
      ]
    }
  ],
  grants: []
};
describe('capability authorization management', () => {
  it('keeps real permission controls in compact plugin settings without global catalog filters', async () => {
    get.mockResolvedValue(catalog);
    render(
      <CapabilityAuthorizationPage
        embedded
        compact
        systemScope
        capabilityIds={['knowledge.search']}
        descriptions={{ 'knowledge.search': 'Search the connected documentation service.' }}
      />
    );
    expect(await screen.findByText('Search the connected documentation service.')).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: '执行主体' })).toBeNull();
    expect(screen.getByRole('combobox', { name: '检索知识的授权方式' })).toBeTruthy();
    expect(screen.queryByRole('combobox', { name: '授权记录范围' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: '搜索系统能力' })).toBeNull();
    expect(command).not.toHaveBeenCalled();
  });
  it('renders bilingual API descriptions in the catalog and batch confirmation', async () => {
    get.mockResolvedValue({
      ...catalog,
      capabilities: [
        {
          ...catalog.capabilities[0],
          id: 'project.read',
          title: '读取项目',
          description: { zh: '查看项目资料', en: 'Read project materials' }
        }
      ]
    });
    render(<CapabilityAuthorizationPage />);
    expect(await screen.findByText('查看项目资料')).toBeTruthy();
    fireEvent.click(screen.getByRole('switch', { name: '允许知识分组全部操作' }));
    expect(within(await screen.findByRole('dialog')).getByText('查看项目资料')).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
  });
  it('shows security independently only for a saved permission setting', async () => {
    get.mockResolvedValue({
      ...catalog,
      capabilities: [
        { ...catalog.capabilities[0], settingsRevision: 2 },
        {
          ...catalog.capabilities[0],
          id: 'company.search',
          title: '企业检索',
          enterpriseProvided: true,
          settingsRevision: 0
        }
      ]
    });
    render(<CapabilityAuthorizationPage />);
    await screen.findByRole('button', { name: '查看企业检索详情' });
    expect(
      screen.getByRole('img', { name: '已设置安全规则' }).querySelectorAll('svg')
    ).toHaveLength(1);
    expect(screen.getByRole('img', { name: '企业资源' }).querySelectorAll('svg')).toHaveLength(1);
    expect(screen.queryByRole('img', { name: '企业资源 · 已设置安全规则' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '查看检索知识详情' }));
    expect(
      within(screen.getByRole('dialog')).getByRole('img', { name: '已设置安全规则' })
    ).toBeTruthy();
  });
  it('shows enterprise provenance in the catalog and details only when supplied by the server', async () => {
    get.mockResolvedValue({
      ...catalog,
      capabilities: [
        catalog.capabilities[0],
        {
          ...catalog.capabilities[0],
          id: 'company.search',
          title: '企业检索',
          enterpriseProvided: true
        }
      ]
    });
    render(<CapabilityAuthorizationPage />);
    const enterprise = await screen.findByRole('button', { name: '查看企业检索详情' });
    expect(screen.getAllByRole('img', { name: '企业资源' })).toHaveLength(1);
    fireEvent.click(enterprise);
    expect(within(screen.getByRole('dialog')).getByRole('img', { name: '企业资源' })).toBeTruthy();
  });
  it('explains the capability and its effects beside the shared permission control', async () => {
    get.mockResolvedValue(catalog);
    render(<CapabilityAuthorizationPage />);
    fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('权限标识')).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: '权限范围' })).toBeTruthy();
    expect(within(dialog).getByRole('heading', { name: '操作影响' })).toBeTruthy();
    expect(within(dialog).getByText(/不会搜索你无权访问的知识库/)).toBeTruthy();
    expect(within(dialog).queryByText('举个例子')).toBeNull();
    expect(within(dialog).queryByText('能力分类')).toBeNull();
    expect(within(dialog).queryByRole('switch')).toBeNull();
    expect(within(dialog).getByRole('combobox', { name: '检索知识的授权方式' })).toBeTruthy();
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('button', { name: '保存授权' })).toBeNull();
    expect(screen.queryByRole('button', { name: '取消' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(command).not.toHaveBeenCalled();
  });
  it('saves from capability details with the same executor, digest and revision then updates the catalog', async () => {
    get.mockResolvedValue({
      ...catalog,
      capabilities: [{ ...catalog.capabilities[0], settingsRevision: 4 }]
    });
    command.mockResolvedValue({
      changes: [{ capability: 'knowledge.search', enabled: true, revision: 5, mode: 'allow' }]
    });
    render(<CapabilityAuthorizationPage />);
    fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
    const dialog = screen.getByRole('dialog');
    await selectPermission(
      within(dialog).getByRole('combobox', { name: '检索知识的授权方式' }),
      '持续允许'
    );
    await within(dialog).findByText('已保存持续授权。');
    expect(command).toHaveBeenCalledWith('/api/v1/account/capability-settings/mode', {
      executorKey: 'builtin:assistant',
      capability: 'knowledge.search',
      mode: 'allow',
      definitionDigest: 'a'.repeat(64),
      revision: 4
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /close/i }));
    const control = screen.getByRole('combobox', { name: '检索知识的授权方式' });
    expect(control.closest('.ant-select')?.textContent).toContain('持续允许');
    await selectPermission(control, '撤销授权');
    expect(command.mock.calls[1]?.[1].revision).toBe(5);
  });
  it('keeps a failed detail write visible and reads back before a retry', async () => {
    get.mockResolvedValue(catalog);
    command.mockRejectedValueOnce(new Error('unavailable'));
    render(<CapabilityAuthorizationPage />);
    fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
    const dialog = screen.getByRole('dialog');
    await selectPermission(
      within(dialog).getByRole('combobox', { name: '检索知识的授权方式' }),
      '持续允许'
    );
    await within(dialog).findByText('保存失败或权限已变化，请刷新后核对。');
    expect(within(dialog).queryByText('已保存持续授权。')).toBeNull();
    get.mockResolvedValue({
      ...catalog,
      capabilities: [
        { ...catalog.capabilities[0], settingsRevision: 8, mode: 'deny', configured: true }
      ]
    });
    fireEvent.click(within(dialog).getByRole('button', { name: '重试' }));
    await waitFor(() =>
      expect(within(dialog).queryByText('保存失败或权限已变化，请刷新后核对。')).toBeNull()
    );
    command.mockResolvedValue({
      changes: [{ capability: 'knowledge.search', enabled: true, revision: 9, mode: 'allow' }]
    });
    await selectPermission(
      within(dialog).getByRole('combobox', { name: '检索知识的授权方式' }),
      '持续允许'
    );
    await within(dialog).findByText('已保存持续授权。');
    expect(command.mock.calls[1]?.[1].revision).toBe(8);
  });
  it('keeps historical grant controls out of the capability explanation', async () => {
    get.mockResolvedValue({
      ...catalog,
      grants: [
        {
          id: 'grant',
          executorKey: 'builtin:assistant',
          capability: 'knowledge.search',
          scope: { kind: 'resources', contextIds: ['personal'] },
          revision: 3,
          revokedAt: null,
          sourceRunId: 'run'
        }
      ]
    });
    render(<CapabilityAuthorizationPage />);
    fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).queryByText('以前的授权记录')).toBeNull();
    expect(within(dialog).queryByRole('button', { name: '撤销' })).toBeNull();
    expect(command).not.toHaveBeenCalled();
  });
  it('binds remembered permission to the exact server offer and hides forbidden offers', async () => {
    get.mockResolvedValue({
      offer: {
        title: '检索知识',
        scopeLabel: '个人资料',
        canRemember: true,
        executorKey: 'builtin:assistant'
      },
      offerDigest: 'offer-v1'
    });
    const allow = vi.fn();
    const rendered = render(
      <PersistentPermissionAction
        runId="run"
        callId="call"
        digest="args"
        busy={false}
        onAllow={allow}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: '以后都允许' }));
    expect(allow).toHaveBeenCalledWith('offer-v1');
    get.mockResolvedValue({
      offer: { title: '检索知识', scopeLabel: '企业资料', canRemember: false },
      offerDigest: 'offer-v2'
    });
    rendered.rerender(
      <PersistentPermissionAction
        runId="run"
        callId="next"
        digest="args"
        busy={false}
        onAllow={allow}
      />
    );
    await waitFor(() => expect(screen.queryByRole('button', { name: '以后都允许' })).toBeNull());
  });
});

it('shows the full registered directory and honest disabled browser state, searchable by tool ID', async () => {
  get.mockResolvedValue({
    ...catalog,
    capabilities: [
      ...catalog.capabilities,
      {
        id: 'workflow-authoring.read',
        title: '读取工作流',
        domain: '工作流',
        description: '读取草稿',
        delegated: false,
        registered: true,
        contexts: []
      },
      {
        id: 'browser.open',
        title: '浏览器',
        domain: '浏览器',
        description: '打开页面',
        delegated: false,
        registered: false,
        unavailableReason: '浏览器宿主未启用',
        contexts: []
      }
    ]
  });
  render(<CapabilityAuthorizationPage />);
  await screen.findByText('3 项能力');
  fireEvent.click(screen.getByRole('button', { name: '查看浏览器详情' }));
  expect(screen.getAllByText('暂不可用').length).toBeGreaterThan(0);
  expect(
    within(screen.getByRole('dialog')).getByRole('heading', { name: '操作影响' })
  ).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /close/i }));
  await waitFor(() => expect(screen.queryByText('浏览器宿主未启用')).toBeNull());
  fireEvent.change(screen.getByRole('textbox', { name: '搜索系统能力' }), {
    target: { value: 'workflow-authoring.read' }
  });
  expect(screen.getByText('读取工作流')).toBeTruthy();
  expect(screen.queryByText('浏览器宿主未启用')).toBeNull();
});

it.each(['插件尚未就绪', '此宿主不支持', '没有操作授权'])(
  'renders the server refusal verbatim: %s',
  async (reason) => {
    get.mockResolvedValue({
      ...catalog,
      capabilities: [
        { ...catalog.capabilities[0], registered: false, enabled: false, unavailableReason: reason }
      ]
    });
    render(<CapabilityAuthorizationPage />);
    const buttons = await screen.findAllByRole('button', { name: /查看.*详情/ });
    fireEvent.click(buttons[0]!);
    expect(within(screen.getByRole('dialog')).getByText(reason)).toBeTruthy();
    expect(command).not.toHaveBeenCalled();
  }
);

it('keeps existing grants unchanged when reading and closing details', async () => {
  get.mockResolvedValue({
    ...catalog,
    capabilities: [
      {
        ...catalog.capabilities[0],
        contexts: [
          { id: 'personal', name: '个人资料', canRemember: true },
          { id: 'company', name: '企业资料', canRemember: true }
        ]
      }
    ],
    grants: [
      {
        id: 'grant',
        executorKey: 'account:agents',
        capability: 'knowledge.search',
        scope: { kind: 'resources', contextIds: ['personal'] },
        revision: 1,
        revokedAt: null,
        sourceRunId: null
      }
    ]
  });
  render(<CapabilityAuthorizationPage />);
  fireEvent.click(await screen.findByRole('button', { name: '查看检索知识详情' }));
  expect(screen.queryByRole('checkbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /close/i }));
  expect(command).not.toHaveBeenCalled();
});

it('uses executor capability settings without manufacturing a grant, restores server state on failure', async () => {
  get.mockResolvedValue({
    ...catalog,
    capabilities: [{ ...catalog.capabilities[0], enabled: true, settingsRevision: 4 }]
  });
  command.mockRejectedValue(Error('conflict'));
  render(<CapabilityAuthorizationPage />);
  const toggle = await screen.findByRole('combobox', { name: '检索知识的授权方式' });
  expect(screen.queryByRole('combobox', { name: '当前管理的智能体' })).toBeNull();
  await selectPermission(toggle, '撤销授权');
  await screen.findByText('保存失败或权限已变化，请刷新后核对。');
  expect(command).toHaveBeenCalledWith('/api/v1/account/capability-settings/mode', {
    executorKey: 'builtin:assistant',
    capability: 'knowledge.search',
    mode: 'deny',
    definitionDigest: 'a'.repeat(64),
    revision: 4
  });
  expect(toggle.closest('.ant-select')?.textContent).toContain('持续允许');
});

it('shows enabled capabilities in My authorizations and revokes through the same switch', async () => {
  get.mockResolvedValue({
    ...catalog,
    capabilities: [{ ...catalog.capabilities[0], enabled: true, settingsRevision: 2 }]
  });
  command.mockResolvedValue({
    changes: [{ capability: 'knowledge.search', enabled: false, mode: 'deny', revision: 3 }]
  });
  render(<CapabilityAuthorizationPage />);
  fireEvent.click(await screen.findByRole('tab', { name: /我的授权/ }));
  await selectPermission(
    await screen.findByRole('combobox', { name: '检索知识的授权方式' }),
    '撤销授权'
  );
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/api/v1/account/capability-settings/mode', {
      executorKey: 'builtin:assistant',
      capability: 'knowledge.search',
      mode: 'deny',
      definitionDigest: 'a'.repeat(64),
      revision: 2
    })
  );
});

const batchCatalog = {
  ...catalog,
  capabilities: [
    {
      ...catalog.capabilities[0],
      enabled: false,
      registered: true,
      canAuthorize: true,
      settingsRevision: 2,
      sideEffect: 'none'
    },
    {
      ...catalog.capabilities[0],
      id: 'knowledge.bases.search',
      title: '查找知识库',
      enabled: false,
      registered: true,
      canAuthorize: true,
      settingsRevision: 4,
      sideEffect: 'none'
    },
    {
      ...catalog.capabilities[0],
      id: 'browser.open',
      title: '打开网页',
      domain: '浏览器',
      enabled: true,
      registered: true,
      canAuthorize: true,
      settingsRevision: 1
    },
    {
      ...catalog.capabilities[0],
      id: 'computer.act',
      title: '操作计算机',
      domain: '计算机',
      enabled: false,
      registered: false
    },
    {
      ...catalog.capabilities[0],
      id: 'organization.people.search',
      title: '查找同事',
      domain: '通讯录',
      enabled: false,
      registered: true,
      canAuthorize: false
    }
  ]
};
it('confirms the full group even when search hides items; cancel never writes', async () => {
  get.mockResolvedValue(batchCatalog);
  command.mockImplementation(async (_url, body) => ({
    changes: body.items.map((item: { capability: string; revision: number }) => ({
      capability: item.capability,
      enabled: body.enabled,
      revision: item.revision + 1
    }))
  }));
  render(<CapabilityAuthorizationPage />);
  await screen.findByRole('switch', { name: '允许知识分组全部操作' });
  fireEvent.change(screen.getByRole('textbox', { name: '搜索系统能力' }), {
    target: { value: 'knowledge.search' }
  });
  fireEvent.click(screen.getByRole('switch', { name: '允许知识分组全部操作' }));
  const dialog = screen.getByRole('dialog', { name: '确认批量授权' });
  expect(within(dialog).getByText('查找知识库')).toBeTruthy();
  expect(within(dialog).getByText(/仅授权本次清单，不扩大资料访问权限/)).toBeTruthy();
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
  expect(command).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('switch', { name: '允许知识分组全部操作' }));
  fireEvent.click(screen.getByRole('button', { name: '允许这 2 项操作' }));
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/api/v1/account/capability-settings/batch', {
      executorKey: 'builtin:assistant',
      enabled: true,
      items: [
        { capability: 'knowledge.search', revision: 2, definitionDigest: 'a'.repeat(64) },
        { capability: 'knowledge.bases.search', revision: 4, definitionDigest: 'a'.repeat(64) }
      ]
    })
  );
});
it('group authorization skips unavailable items and leaves existing permissions unchanged', async () => {
  get.mockResolvedValue({
    ...batchCatalog,
    capabilities: batchCatalog.capabilities.map((c) => ({ ...c, domain: '知识' }))
  });
  command.mockImplementation(async (_url, body) => ({
    changes: body.items.map((item: { capability: string; revision: number }) => ({
      capability: item.capability,
      enabled: body.enabled,
      revision: item.revision + 1
    }))
  }));
  render(<CapabilityAuthorizationPage />);
  fireEvent.click(await screen.findByRole('tab', { name: /我的授权/ }));
  fireEvent.click(screen.getByRole('switch', { name: '允许知识分组全部操作' }));
  const dialog = screen.getByRole('dialog', { name: '确认批量授权' });
  expect(within(dialog).getByText(/另有 2 项暂时不可用/)).toBeTruthy();
  expect(within(dialog).queryByText('打开网页')).toBeNull();
  fireEvent.click(within(dialog).getByRole('button', { name: '允许这 2 项操作' }));
  await waitFor(() => expect(command).toHaveBeenCalledTimes(1));
  expect(command.mock.calls[0][1].items.map((i: { capability: string }) => i.capability)).toEqual([
    'knowledge.search',
    'knowledge.bases.search'
  ]);
});
it('bulk close affects only its group and failed saves keep the dialog and server state', async () => {
  get.mockResolvedValue(batchCatalog);
  command.mockRejectedValue(Error('conflict'));
  render(<CapabilityAuthorizationPage />);
  fireEvent.click(await screen.findByRole('switch', { name: '允许浏览器分组全部操作' }));
  expect(screen.getByRole('dialog', { name: '确认批量关闭' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '关闭这 1 项操作' }));
  await screen.findByText('未能完成保存，或授权状态已变化。请关闭弹窗，刷新列表后重新确认。');
  expect(command).toHaveBeenCalledWith('/api/v1/account/capability-settings/batch', {
    executorKey: 'builtin:assistant',
    enabled: false,
    items: [{ capability: 'browser.open', revision: 1, definitionDigest: 'a'.repeat(64) }]
  });
  expect(
    screen.getByRole('combobox', { name: '打开网页的授权方式' }).closest('.ant-select')?.textContent
  ).toContain('持续允许');
});

it('filters navigation groups with search while keeping account-wide authorization counts', async () => {
  get.mockResolvedValue(batchCatalog);
  render(<CapabilityAuthorizationPage />);
  const nav = await screen.findByRole('navigation', { name: '能力分类' });
  expect(within(nav).getByRole('button', { name: /全部能力\s*1\/5/ })).toBeTruthy();
  expect(within(nav).getByRole('button', { name: /知识\s*0\/2/ })).toBeTruthy();
  expect(within(nav).getByRole('group', { name: '文件与设备' })).toBeTruthy();
  expect(screen.queryByRole('switch', { name: '允许全部系统操作' })).toBeNull();
  fireEvent.click(within(nav).getByRole('button', { name: /知识\s*0\/2/ }));
  fireEvent.change(screen.getByRole('textbox', { name: '搜索系统能力' }), {
    target: { value: 'browser.open' }
  });
  expect(within(nav).queryByRole('button', { name: /知识/ })).toBeNull();
  expect(within(nav).queryByRole('group', { name: '查找资料' })).toBeNull();
  expect(within(nav).queryByRole('group', { name: '沟通与办公' })).toBeNull();
  expect(
    within(nav)
      .getByRole('button', { name: /全部能力/ })
      .getAttribute('aria-current')
  ).toBe('true');
  expect(screen.getByRole('button', { name: '查看打开网页详情' })).toBeTruthy();
  fireEvent.click(screen.getByRole('tab', { name: /我的授权/ }));
  const grantedNav = screen.getByRole('navigation', { name: '能力分类' });
  expect(within(grantedNav).getByRole('button', { name: /全部能力\s*1\/5/ })).toBeTruthy();
  expect(within(grantedNav).getByRole('button', { name: /浏览器\s*1\/1/ })).toBeTruthy();
  expect(within(grantedNav).queryByRole('button', { name: /知识/ })).toBeNull();
  fireEvent.change(screen.getByRole('textbox', { name: '搜索系统能力' }), {
    target: { value: '' }
  });
  expect(within(grantedNav).getByRole('group', { name: '查找资料' })).toBeTruthy();
  expect(within(grantedNav).getByRole('button', { name: /知识\s*0\/2/ })).toBeTruthy();
});

it('uses saved revisions immediately without reloading the directory after each switch', async () => {
  get.mockResolvedValue({
    ...catalog,
    capabilities: [{ ...catalog.capabilities[0], enabled: false, settingsRevision: 2 }]
  });
  command
    .mockResolvedValueOnce({
      changes: [{ capability: 'knowledge.search', enabled: true, mode: 'allow', revision: 3 }]
    })
    .mockResolvedValueOnce({
      changes: [{ capability: 'knowledge.search', enabled: false, mode: 'unset', revision: 4 }]
    });
  render(<CapabilityAuthorizationPage />);
  const toggle = await screen.findByRole('combobox', { name: '检索知识的授权方式' });
  await selectPermission(toggle, '持续允许');
  await waitFor(() => expect(toggle.closest('.ant-select')?.textContent).toContain('持续允许'));
  expect(get).toHaveBeenCalledTimes(1);
  await selectPermission(toggle, '未设置');
  await waitFor(() => expect(toggle.closest('.ant-select')?.textContent).toContain('未设置'));
  expect(command.mock.calls[1][1].revision).toBe(3);
  expect(get).toHaveBeenCalledTimes(1);
});

it('coalesces focus refreshes and ignores an old read that arrives after a save', async () => {
  const initial = {
    ...catalog,
    capabilities: [{ ...catalog.capabilities[0], enabled: false, settingsRevision: 2 }]
  };
  let resolveRead!: (value: typeof initial) => void;
  get.mockResolvedValueOnce(initial).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveRead = resolve;
      })
  );
  command.mockResolvedValue({
    changes: [{ capability: 'knowledge.search', enabled: true, mode: 'allow', revision: 3 }]
  });
  render(<CapabilityAuthorizationPage />);
  const toggle = await screen.findByRole('combobox', { name: '检索知识的授权方式' });
  fireEvent(window, new Event('focus'));
  fireEvent(window, new Event('focus'));
  expect(get).toHaveBeenCalledTimes(2);
  await selectPermission(toggle, '持续允许');
  await waitFor(() => expect(toggle.closest('.ant-select')?.textContent).toContain('持续允许'));
  await act(async () => {
    resolveRead(initial);
  });
  expect(toggle.closest('.ant-select')?.textContent).toContain('持续允许');
  expect(get).toHaveBeenCalledTimes(2);
});

it('offers one bounded PPT task confirmation even when the capability was already authorized', async () => {
  get.mockResolvedValue({
    offer: {
      title: '创建文档',
      capability: 'office.create',
      executorKey: 'builtin:assistant',
      executorName: 'KeeCo',
      accountAuthorized: true,
      canAllowTask: true,
      canRemember: false,
      scopeLabel: '本任务新建的 1 份 PPT：创建、编辑、预览、生成下载文件；保存到当前会话。',
      taskScope: { title: '季度汇报', expiresAt: '2099-01-01T12:00:00.000Z' }
    },
    offerDigest: 'ppt-scope'
  });
  const allowTask = vi.fn();
  render(
    <PersistentPermissionAction
      runId="run"
      callId="create"
      digest="args"
      busy={false}
      onAllow={vi.fn()}
      onAllowTask={allowTask}
    >
      <button type="button">拒绝</button>
    </PersistentPermissionAction>
  );
  expect(screen.getByRole('button', { name: '拒绝' })).toBeTruthy();
  const allow = await screen.findByRole('button', { name: '允许本任务' });
  expect(allow.closest('footer')).toBe(
    screen.getByRole('button', { name: '拒绝' }).closest('footer')
  );
  fireEvent.click(allow);
  expect(allowTask).toHaveBeenCalledWith('ppt-scope');
  expect(screen.getByText(/本任务新建的 1 份 PPT/)).toBeTruthy();
  expect(screen.queryByRole('button', { name: '以后都允许' })).toBeNull();
  expect(screen.queryByText(/后续操作仍按执行权限确认/)).toBeNull();
});

it.each([
  ['pptx', 'PPT'],
  ['docx', 'Word'],
  ['xlsx', 'Excel'],
  ['pdf', 'PDF'],
  ['markdown', 'Markdown'],
  ['text', '文本'],
  ['code', '代码']
])('shows %s task scope and keeps revocation retryable', async (format, label) => {
  const task = {
    id: 'task-grant',
    runId: 'run',
    format,
    title: '季度汇报',
    expiresAt: '2099-01-01T12:00:00.000Z',
    revokedAt: null as string | null
  };
  get.mockImplementation(async () => ({ ...catalog, taskConfirmations: [{ ...task }] }));
  command.mockRejectedValueOnce(new Error('offline')).mockImplementationOnce(async () => {
    task.revokedAt = '2026-10-30T12:00:00.000Z';
    return { ok: true };
  });
  render(<CapabilityAuthorizationPage />);
  fireEvent.click(await screen.findByRole('tab', { name: /我的授权/ }));
  await screen.findByText(`本任务的 ${label} · 编辑、预览、生成下载文件`);
  fireEvent.click(await screen.findByRole('button', { name: '撤销本任务授权' }));
  await screen.findByText('撤销未完成，请重试。');
  fireEvent.click(screen.getByRole('button', { name: '撤销本任务授权' }));
  await screen.findByText('已撤销');
  expect(command).toHaveBeenLastCalledWith(
    '/api/v1/account/office-task-authorizations/task-grant/revoke',
    {}
  );
  expect(screen.queryByRole('button', { name: '撤销本任务授权' })).toBeNull();
});

it('manages the actual application context without an executor selector or executor payload', async () => {
  const applicationId = '01900000-0000-7000-8000-000000000001';
  const path = `/api/v1/applications/${applicationId}/permissions`;
  get.mockResolvedValue({
    ...catalog,
    capabilities: [
      {
        ...catalog.capabilities[0],
        id: 'files.read',
        domain: '文件',
        title: '读取文件',
        description: '读取本机文件。',
        settingsRevision: 2,
        mode: 'unset'
      }
    ]
  });
  command.mockResolvedValue({
    changes: [{ capability: 'files.read', enabled: true, revision: 3, mode: 'allow' }]
  });
  render(<CapabilityAuthorizationPage embedded applicationId={applicationId} />);
  await screen.findByRole('combobox', { name: '读取文件的授权方式' });
  expect(screen.queryByRole('combobox', { name: '执行主体' })).toBeNull();
  expect(screen.queryByRole('combobox', { name: '授权记录范围' })).toBeNull();
  expect(screen.queryByRole('textbox', { name: '搜索系统能力' })).toBeNull();
  expect(document.querySelector('.cap-catalog-toolbar')).toBeNull();
  expect(get).toHaveBeenCalledWith(path, { inheritTenantScope: false });
  fireEvent.click(screen.getByRole('button', { name: '查看读取文件详情' }));
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).queryByText('日程')).toBeNull();
  expect(within(dialog).queryByText('权限标识')).toBeNull();
  expect(within(dialog).getByRole('heading', { name: '操作影响' })).toBeTruthy();
  await selectPermission(
    within(dialog).getByRole('combobox', { name: '读取文件的授权方式' }),
    '持续允许'
  );
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith(`${path}/mode`, {
      capability: 'files.read',
      mode: 'allow',
      revision: 2,
      definitionDigest: 'a'.repeat(64)
    })
  );
});

it('reads and writes KeeCo system permissions without inheriting an executor from the URL', async () => {
  window.history.replaceState(
    null,
    '',
    '/settings/capabilities/plugins?executorKey=external:codex'
  );
  get.mockResolvedValue(catalog);
  command.mockResolvedValue({
    changes: [{ capability: 'knowledge.search', enabled: true, revision: 1, mode: 'allow' }]
  });
  render(
    <CapabilityAuthorizationPage
      embedded
      compact
      systemScope
      capabilityIds={['knowledge.search']}
    />
  );
  const control = await screen.findByRole('combobox', { name: '检索知识的授权方式' });
  expect(screen.queryByRole('combobox', { name: '执行主体' })).toBeNull();
  expect(get).toHaveBeenCalledWith('/api/v1/account/capability-authorizations', {
    query: { scope: 'system' }
  });
  await selectPermission(control, '持续允许');
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/api/v1/account/capability-settings/mode', {
      scope: 'system',
      capability: 'knowledge.search',
      mode: 'allow',
      revision: 0,
      definitionDigest: 'a'.repeat(64)
    })
  );
  window.history.replaceState(null, '', '/');
});

it('can revoke a saved grant while its capability is unavailable, without allowing a new grant', async () => {
  get.mockResolvedValue({
    ...catalog,
    capabilities: [
      {
        ...catalog.capabilities[0],
        registered: false,
        canAuthorize: false,
        enabled: false,
        configured: true,
        mode: 'allow',
        settingsRevision: 4
      }
    ]
  });
  command.mockResolvedValue({
    changes: [{ capability: 'knowledge.search', enabled: false, mode: 'deny', revision: 5 }]
  });
  render(
    <CapabilityAuthorizationPage
      embedded
      compact
      systemScope
      capabilityIds={['knowledge.search']}
    />
  );
  const control = await screen.findByRole('combobox', { name: '检索知识的授权方式' });
  expect(control.getAttribute('disabled')).toBeNull();
  await selectPermission(control, '撤销授权');
  await waitFor(() =>
    expect(command).toHaveBeenCalledWith('/api/v1/account/capability-settings/mode', {
      scope: 'system',
      capability: 'knowledge.search',
      mode: 'deny',
      revision: 4,
      definitionDigest: 'a'.repeat(64)
    })
  );
  expect(await screen.findByText('已撤销授权。')).toBeTruthy();
});
