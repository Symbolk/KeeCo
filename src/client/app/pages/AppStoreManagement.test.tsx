import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppStoreManagement } from './AppStoreManagement';
import {
  pluginResourceManagementApi,
  type ManagedItemDetail,
  type ExternalPublication
} from '@keeco/shared/api/pluginResourceManagement';

vi.mock('@keeco/shared/api/pluginResourceManagement', () => ({
  pluginResourceManagementApi: {
    items: vi.fn(),
    detail: vi.fn(),
    publish: vi.fn(),
    withdraw: vi.fn(),
    revoke: vi.fn(),
    publications: vi.fn(),
    publication: vi.fn(),
    submitPublication: vi.fn(),
    controlPublication: vi.fn()
  }
}));
const detail = {
  actions: { appendVersion: true, withdraw: true, revokeVersion: true, publishVersionIds: ['v2'] },
  item: {
    id: 'item',
    name: '我的技能',
    kind: 'skill',
    visibility: 'owner',
    publisherName: '作者',
    head: { versionId: 'v1', revision: 4 }
  },
  versions: [
    { id: 'v1', label: '1.0', revokedAt: null, manifest: { permissions: [], hosts: ['desktop'] } },
    {
      id: 'v2',
      label: '2.0',
      revokedAt: null,
      manifest: { permissions: ['files.read'], hosts: ['desktop'] }
    }
  ]
} as unknown as ManagedItemDetail;
const publication = {
  id: 'job',
  sourceId: 'source',
  status: 'blocked',
  publicationStatus: 'none',
  mode: 'publish',
  visibility: 'owner',
  revokedAt: null,
  failure: 'scanner-unconfigured',
  retainedFiles: 1,
  totalFiles: 1,
  components: [
    {
      entryPath: 'SKILL.md',
      itemId: null,
      versionId: null,
      status: 'pending',
      failure: null,
      receipt: null
    }
  ],
  scan: null
} as ExternalPublication;
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <AppStoreManagement queryScope={['app-store', 'owner']} />
      </QueryClientProvider>
    </ConfigProvider>
  );
  return client;
}
beforeEach(() => {
  vi.mocked(pluginResourceManagementApi.items).mockResolvedValue([detail.item]);
  vi.mocked(pluginResourceManagementApi.detail).mockResolvedValue(detail);
  vi.mocked(pluginResourceManagementApi.publications).mockResolvedValue([publication]);
  vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(publication);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('loads management facts without mutating and publishes only the confirmed version and revision', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '我的技能' }));
  const publish = await screen.findByRole('button', { name: '发布 2.0' });
  expect(pluginResourceManagementApi.publish).not.toHaveBeenCalled();
  fireEvent.click(publish);
  const dialog = await screen.findByRole('dialog');
  expect(within(dialog).getByText('files.read')).toBeTruthy();
  expect(pluginResourceManagementApi.publish).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole('button', { name: '确认发布' }));
  await waitFor(() =>
    expect(pluginResourceManagementApi.publish).toHaveBeenCalledWith('item', 'v2', 4, undefined)
  );
});
it('retains a failed governance confirmation and requires a fresh review after a conflict', async () => {
  vi.mocked(pluginResourceManagementApi.withdraw).mockRejectedValueOnce(new Error('版本已变化'));
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '我的技能' }));
  fireEvent.click(await screen.findByRole('button', { name: '撤下' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '确认撤下' })
  );
  expect(await screen.findByText('版本已变化')).toBeTruthy();
  expect(pluginResourceManagementApi.withdraw).toHaveBeenCalledWith('item', 4, undefined);
  vi.mocked(pluginResourceManagementApi.detail).mockResolvedValue({
    ...detail,
    item: { ...detail.item, head: { versionId: 'v2', revision: 5 } }
  });
  fireEvent.click(screen.getByRole('button', { name: '刷新版本' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  expect(pluginResourceManagementApi.withdraw).toHaveBeenCalledTimes(1);
});
it('shows actual blocked scans and retries only when requested', async () => {
  vi.mocked(pluginResourceManagementApi.controlPublication).mockResolvedValue({
    ...publication,
    status: 'queued',
    failure: null
  });
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: 'SKILL.md' }));
  expect(await screen.findByText('扫描服务尚未配置，配置完成后可重试。')).toBeTruthy();
  expect(screen.getByText('尚无扫描结果')).toBeTruthy();
  expect(pluginResourceManagementApi.controlPublication).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试发布' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '确认重试' })
  );
  await waitFor(() =>
    expect(pluginResourceManagementApi.controlPublication).toHaveBeenCalledWith(
      'job',
      'retry',
      undefined
    )
  );
});
it('keeps published components visible when a scan workflow was cancelled', async () => {
  const cancelled = {
    ...publication,
    status: 'cancelled' as const,
    publicationStatus: 'partial' as const,
    components: [
      {
        ...publication.components[0]!,
        itemId: 'item',
        versionId: 'v1',
        status: 'published' as const
      }
    ],
    failure: null
  };
  vi.mocked(pluginResourceManagementApi.publications).mockResolvedValue([cancelled]);
  vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(cancelled);
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: 'SKILL.md' }));
  expect(await screen.findByText('部分组件已发布')).toBeTruthy();
  expect(screen.getAllByText('已发布').length).toBeGreaterThan(0);
});

it('keeps governance transport on the authenticated principal and sends revision fences', async () => {
  const { pluginResourceManagementApi: transport } = await vi.importActual<
    typeof import('@keeco/shared/api/pluginResourceManagement')
  >('@keeco/shared/api/pluginResourceManagement');
  const { setActiveTenantScope } = await import('@keeco/shared/api/tenantScope');
  const fetcher = vi.fn().mockImplementation(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetcher);
  setActiveTenantScope('unrelated-management-tenant');
  try {
    await transport.items();
    await transport.publish('item/id', 'version/id', 7);
    await transport.withdraw('item/id', 7);
    await transport.revoke('item/id', 'version/id', 7);
    await transport.controlPublication('source/id', 'cancel');
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      '/api/v1/plugin-resources/management/items',
      '/api/v1/plugin-resources/management/items/item%2Fid/publish',
      '/api/v1/plugin-resources/management/items/item%2Fid/withdraw',
      '/api/v1/plugin-resources/management/items/item%2Fid/versions/version%2Fid/revoke',
      '/api/v1/plugin-resources/external-publications/source%2Fid/cancel'
    ]);
    expect(JSON.parse(fetcher.mock.calls[1]![1].body)).toEqual({
      versionId: 'version/id',
      expectedRevision: 7
    });
    expect(JSON.parse(fetcher.mock.calls[2]![1].body)).toEqual({ expectedRevision: 7 });
    expect(JSON.parse(fetcher.mock.calls[3]![1].body)).toEqual({ expectedRevision: 7 });
    expect(JSON.parse(fetcher.mock.calls[4]![1].body)).toEqual({});
  } finally {
    setActiveTenantScope(null);
    vi.unstubAllGlobals();
  }
});

it('recovers an unavailable publication list without inventing a successful scan', async () => {
  vi.mocked(pluginResourceManagementApi.publications)
    .mockRejectedValueOnce(new Error('扫描服务不可用'))
    .mockResolvedValueOnce([]);
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  await screen.findByText('扫描服务不可用');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByText('暂无发布记录');
  expect(screen.queryByText('扫描通过')).toBeNull();
  expect(pluginResourceManagementApi.controlPublication).not.toHaveBeenCalled();
});

const publicationPage = () =>
  Array.from({ length: 100 }, (_, index) => ({
    ...publication,
    id: `history-${100 - index}`,
    components: [{ ...publication.components[0]!, entryPath: `skill-${100 - index}/SKILL.md` }]
  }));

it('loads older publications from the last server id, retains pages on return, and stops on a short page', async () => {
  const first = publicationPage();
  const older = {
    ...publication,
    id: 'older',
    components: [{ ...publication.components[0]!, entryPath: 'older/SKILL.md' }]
  };
  vi.mocked(pluginResourceManagementApi.publications)
    .mockResolvedValueOnce(first)
    .mockResolvedValueOnce([older]);
  vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(older);
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  fireEvent.click(await screen.findByRole('button', { name: 'older/SKILL.md' }));
  expect(pluginResourceManagementApi.publications).toHaveBeenLastCalledWith(
    expect.anything(),
    undefined,
    { after: 'history-1' }
  );
  await screen.findByRole('heading', { name: 'older/SKILL.md' });
  fireEvent.click(screen.getByRole('button', { name: '返回发布列表' }));
  expect(screen.getByRole('button', { name: 'skill-100/SKILL.md' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'older/SKILL.md' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
  expect(pluginResourceManagementApi.publications).toHaveBeenCalledTimes(2);
});

it('keeps loaded publications on next-page failure and retries the same cursor without duplicate requests', async () => {
  const first = publicationPage();
  let finish!: (value: ExternalPublication[]) => void;
  vi.mocked(pluginResourceManagementApi.publications)
    .mockResolvedValueOnce(first)
    .mockRejectedValueOnce(new Error('历史读取暂时失败'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  await screen.findByText('历史读取暂时失败');
  expect(screen.getByRole('button', { name: 'skill-100/SKILL.md' })).toBeTruthy();
  const retry = screen.getByRole('button', { name: '重试加载' });
  act(() => {
    fireEvent.click(retry);
    fireEvent.click(retry);
  });
  expect(pluginResourceManagementApi.publications).toHaveBeenCalledTimes(3);
  expect(pluginResourceManagementApi.publications).toHaveBeenLastCalledWith(
    expect.anything(),
    undefined,
    { after: 'history-1' }
  );
  await act(async () => finish([]));
  await waitFor(() => expect(screen.queryByRole('button', { name: '重试加载' })).toBeNull());
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
  expect(screen.getByRole('button', { name: 'skill-1/SKILL.md' })).toBeTruthy();
});

it('retains publication history when a background refresh fails and recovers from the first page', async () => {
  vi.mocked(pluginResourceManagementApi.publications)
    .mockResolvedValueOnce([publication])
    .mockRejectedValueOnce(new Error('刷新失败'))
    .mockResolvedValueOnce([publication]);
  const client = mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  await screen.findByRole('button', { name: 'SKILL.md' });
  await act(async () => {
    await client.invalidateQueries({ queryKey: ['app-store', 'owner'] });
  });
  await screen.findByText('刷新失败');
  expect(screen.getByRole('button', { name: 'SKILL.md' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
  await waitFor(() => expect(screen.queryByText('刷新失败')).toBeNull());
  expect(pluginResourceManagementApi.publications).toHaveBeenLastCalledWith(
    expect.anything(),
    undefined,
    { after: undefined }
  );
});

it('opens the actual server publication after uploading from management', async () => {
  const created = {
    ...publication,
    id: 'new-server-publication',
    status: 'queued' as const,
    failure: null
  };
  vi.mocked(pluginResourceManagementApi.submitPublication).mockResolvedValue(created);
  vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(created);
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(screen.getByRole('button', { name: '上传来源' }));
  fireEvent.change(screen.getByLabelText('文件', { selector: 'input' }), {
    target: { files: [new File(['# demo'], 'SKILL.md')] }
  });
  fireEvent.change(screen.getByLabelText('文件路径 1'), {
    target: { value: 'skills/demo/SKILL.md' }
  });
  fireEvent.change(screen.getByLabelText('入口路径'), {
    target: { value: 'skills/demo/SKILL.md' }
  });
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '上传技能' } });
  fireEvent.change(screen.getByLabelText('版本'), { target: { value: '1.0' } });
  fireEvent.change(screen.getByLabelText('发布者'), { target: { value: '作者' } });
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await screen.findByRole('heading', { name: 'SKILL.md' });
  expect(pluginResourceManagementApi.publication).toHaveBeenCalledWith(
    'new-server-publication',
    expect.any(AbortSignal),
    undefined
  );
  expect(screen.getByText('等待扫描')).toBeTruthy();
});

it.each([
  undefined,
  { appendVersion: false, withdraw: false, revokeVersion: false, publishVersionIds: [] }
])('does not infer governance permission when actions are %j', async (actions) => {
  vi.mocked(pluginResourceManagementApi.detail).mockResolvedValue({ ...detail, actions });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '我的技能' }));
  await screen.findByText('当前发布版本');
  expect(screen.queryByRole('button', { name: '撤下' })).toBeNull();
  expect(screen.queryByRole('button', { name: '发布 2.0' })).toBeNull();
  expect(screen.queryByRole('button', { name: /撤销版本/ })).toBeNull();
});

it('keeps successful scanner coverage separate from source verification and identifies the actual engines', async () => {
  const scanned: ExternalPublication = {
    ...publication,
    status: 'published',
    publicationStatus: 'published',
    failure: null,
    scan: {
      status: 'passed',
      reason: 'passed-current-checks',
      completedAt: '2026-11-01T15:14:16.000Z',
      policy: 'keeco-data-instructions-v1',
      engines: [
        { name: 'gitleaks', version: '8.30.1', digest: 'verified-gitleaks-digest' },
        { name: 'semgrep-core', version: '1.183.0', digest: 'verified-semgrep-digest' }
      ],
      checks: {
        inventory: { status: 'complete', files: ['SKILL.md'] },
        secrets: { status: 'complete', files: ['SKILL.md'] },
        instructions: { status: 'complete', files: ['SKILL.md'] },
        dependencies: { status: 'not-applicable', files: [] },
        source: { status: 'external-required', files: [] }
      },
      findings: []
    }
  };
  vi.mocked(pluginResourceManagementApi.publications).mockResolvedValue([scanned]);
  vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(scanned);
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: 'SKILL.md' }));
  const scan = await screen.findByRole('region', { name: '扫描结果' });
  expect(within(scan).getByText('通过当前检查')).toBeTruthy();
  expect(within(scan).getByText('需要外部验证')).toBeTruthy();
  expect(within(scan).getByText('keeco-data-instructions-v1')).toBeTruthy();
  expect(within(scan).getByText('gitleaks 8.30.1')).toBeTruthy();
  expect(within(scan).getByText('semgrep-core 1.183.0')).toBeTruthy();
  expect(within(scan).queryByText('passed-current-checks')).toBeNull();
  expect(within(scan).queryByText('来源已验证')).toBeNull();
});

it('starts a new version from the actual source and retains an unrelated draft until explicit discard', async () => {
  const existing = {
    ...publication,
    status: 'published' as const,
    publicationStatus: 'published' as const,
    sourceId: '01900000-0000-7000-8000-000000000001',
    failure: null,
    components: [{ ...publication.components[0]!, entryPath: 'skills/existing/SKILL.md' }]
  };
  vi.mocked(pluginResourceManagementApi.publications).mockResolvedValue([existing]);
  vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(existing);
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(screen.getByRole('button', { name: '上传来源' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '保留新来源草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '返回列表' }));
  fireEvent.click(await screen.findByRole('button', { name: existing.components[0]!.entryPath }));
  fireEvent.click(await screen.findByRole('button', { name: '上传新版本' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '保留草稿' })
  );
  expect(screen.queryByRole('heading', { name: '上传新版本' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '上传新版本' }));
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name: '放弃并切换' })
  );
  await screen.findByRole('heading', { name: '上传新版本' });
  expect((screen.getByLabelText('入口路径') as HTMLInputElement).value).toBe(
    existing.components[0]!.entryPath
  );
  expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('');
});

it('blocks new version submission after source read failure and preserves the draft through recovery', async () => {
  const existing = {
    ...publication,
    status: 'published' as const,
    publicationStatus: 'published' as const,
    sourceId: '01900000-0000-7000-8000-000000000001',
    failure: null,
    components: [{ ...publication.components[0]!, entryPath: 'skills/existing/SKILL.md' }]
  };
  vi.mocked(pluginResourceManagementApi.publications).mockResolvedValue([existing]);
  vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(existing);
  vi.mocked(pluginResourceManagementApi.submitPublication).mockResolvedValue({
    ...existing,
    id: 'new-version-job',
    status: 'queued'
  });
  const client = mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: existing.components[0]!.entryPath }));
  fireEvent.click(await screen.findByRole('button', { name: '上传新版本' }));
  fireEvent.change(screen.getByLabelText('文件', { selector: 'input' }), {
    target: { files: [new File(['# New revision'], 'SKILL.md')] }
  });
  for (const [label, value] of [
    ['文件路径 1', existing.components[0]!.entryPath],
    ['名称', '原条目新版'],
    ['版本', '2.0'],
    ['发布者', '作者']
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  const query = client
    .getQueryCache()
    .getAll()
    .find(
      (entry) => entry.queryKey.includes('publication') && entry.queryKey.includes(existing.id)
    )!;
  act(() => query.setState({ status: 'error', error: new Error('来源读取中断') }));
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await screen.findByText('来源状态已变化或暂不可读，请重新读取后提交。');
  expect(pluginResourceManagementApi.submitPublication).not.toHaveBeenCalled();
  expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('原条目新版');
  fireEvent.click(screen.getByRole('button', { name: '重新读取来源' }));
  await waitFor(() =>
    expect(screen.queryByText('来源状态已变化或暂不可读，请重新读取后提交。')).toBeNull()
  );
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await waitFor(() =>
    expect(pluginResourceManagementApi.submitPublication).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceId: existing.sourceId,
        visibility: 'owner',
        components: [expect.objectContaining({ label: '2.0' })]
      }),
      undefined
    )
  );
});

it.each(['revoked', 'scanning'] as const)(
  'does not offer another version while the source is %s',
  async (status) => {
    const unavailable = {
      ...publication,
      revokedAt: status === 'revoked' ? '2026-11-01T00:00:00Z' : null,
      status: status === 'scanning' ? ('scanning' as const) : ('published' as const)
    };
    vi.mocked(pluginResourceManagementApi.publications).mockResolvedValue([unavailable]);
    vi.mocked(pluginResourceManagementApi.publication).mockResolvedValue(unavailable);
    mount();
    fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
    fireEvent.click(await screen.findByRole('button', { name: 'SKILL.md' }));
    await screen.findByRole('heading', { name: 'SKILL.md' });
    expect(screen.queryByRole('button', { name: '上传新版本' })).toBeNull();
  }
);
