import { MemoryRouter } from 'react-router-dom';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { AppStoreUsage as Usage, AppStoreInstallation } from '@keeco/contracts';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { appStoreApi } from '@keeco/shared/api/appStore';
import { AppStoreUsage } from './AppStoreUsage';
import { AppStoreInstallationInformation } from './AppStoreInstallationInformation';

vi.mock('@keeco/shared/api/appStore', () => ({
  appStoreApi: { usage: vi.fn(), usageCalls: vi.fn(), installation: vi.fn() }
}));
vi.mock('./AppStoreInstallationSettings', () => ({ AppStoreInstallationSettings: () => null }));
const empty: Usage = { available: true, records: [], nextCursor: null };
const record = (id: string, evidence: Usage['records'][number]['evidence'] = 'run-binding') => ({
  id,
  runId: `audit-run-${id}`,
  evidence,
  versionId: `historical-${id}`,
  capability: evidence === 'run-binding' ? null : 'files.read',
  callId: evidence === 'run-binding' ? null : `audit-call-${id}`,
  status: `original-${id}`,
  createdAt: '2026-11-01T03:04:05.000Z'
});
function mount(id = 'one', scope = ['app-store', 'owner-a']) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (installationId: string, queryScope: string[], unavailable = false) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <AppStoreUsage
          installationId={installationId}
          queryScope={queryScope}
          unavailable={unavailable}
        />
      </QueryClientProvider>
    </MemoryRouter>
  );
  const view = render(tree(id, scope));
  return {
    ...view,
    client,
    update: (nextId = id, nextScope = scope, unavailable = false) =>
      view.rerender(tree(nextId, nextScope, unavailable))
  };
}
beforeEach(() => {
  vi.mocked(appStoreApi.usage).mockResolvedValue(empty);
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    effective: null,
    operation: { phase: 'succeeded' }
  } as never);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('distinguishes unavailable evidence from an available empty ledger and allows recovery', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValueOnce({ ...empty, available: false });
  mount();
  await screen.findByText('此安装的使用记录暂不可用');
  expect(screen.queryByText('暂无使用记录')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '刷新记录' }));
  await screen.findByText('暂无使用记录');
  expect(appStoreApi.usage).toHaveBeenCalledTimes(2);
});

it('keeps evidence classes, original states and historical versions distinct without invented session links', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    ...empty,
    records: [
      record('binding'),
      record('declaration', 'application-declaration'),
      record('call', 'call-ledger')
    ]
  });
  const view = mount();
  for (const [label, id] of [
    ['运行绑定', 'binding'],
    ['应用声明', 'declaration'],
    ['调用账本', 'call']
  ]) {
    const group = await screen.findByRole('region', { name: label });
    expect(within(group).getByText(`original-${id}`)).toBeTruthy();
    expect(group.querySelector('time')?.getAttribute('datetime')).toBe('2026-11-01T03:04:05.000Z');
    expect(within(group).getByText('历史版本')).toBeTruthy();
    expect(group.textContent).not.toContain(`historical-${id}`);
    expect(group.textContent).not.toContain(`audit-run-${id}`);
    expect(group.textContent).not.toContain(`audit-call-${id}`);
  }
  const cached = view.client.getQueryData<{ pages: Usage[] }>([
    'app-store',
    'owner-a',
    'installation',
    'one',
    'usage'
  ]);
  expect(cached?.pages[0]?.records.map((entry) => entry.versionId)).toEqual([
    'historical-binding',
    'historical-declaration',
    'historical-call'
  ]);
  expect(screen.queryByRole('link')).toBeNull();
});

it('retains loaded pages after a next-page failure and retries the same cursor without duplicate rows', async () => {
  vi.mocked(appStoreApi.usage)
    .mockResolvedValueOnce({ ...empty, records: [record('first')], nextCursor: 'cursor-one' })
    .mockRejectedValueOnce(new Error('分页网络中断'))
    .mockResolvedValueOnce({ ...empty, records: [record('first'), record('second')] });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  await screen.findByText('分页网络中断');
  expect(screen.getByText('original-first')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
  await screen.findByText('original-second');
  expect(screen.getAllByText('original-first')).toHaveLength(1);
  expect(vi.mocked(appStoreApi.usage).mock.calls.map((call) => call[2])).toEqual([
    undefined,
    'cursor-one',
    'cursor-one'
  ]);
  expect(screen.queryByRole('button', { name: '加载更多' })).toBeNull();
});

it('preserves already-read records when refresh fails and restores refresh after recovery', async () => {
  vi.mocked(appStoreApi.usage)
    .mockResolvedValueOnce({ ...empty, records: [record('old')] })
    .mockRejectedValueOnce(new Error('刷新失败'))
    .mockResolvedValueOnce({ ...empty, records: [record('new')] });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '刷新记录' }));
  await screen.findByText('刷新失败');
  expect(screen.getByText('original-old')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试读取' }));
  await screen.findByText('original-new');
  expect(screen.queryByText('original-old')).toBeNull();
});

it.each(['instance', 'owner'] as const)(
  'aborts stale reads and never carries records across a changed %s',
  async (change) => {
    let resolve!: (value: Usage) => void;
    vi.mocked(appStoreApi.usage).mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        })
    );
    const view = mount();
    await waitFor(() => expect(appStoreApi.usage).toHaveBeenCalledTimes(1));
    const signal = vi.mocked(appStoreApi.usage).mock.calls[0]![1]!;
    expect(signal).toBeInstanceOf(AbortSignal);
    const id = change === 'instance' ? 'two' : 'one';
    const scope = change === 'owner' ? ['app-store', 'owner-b'] : ['app-store', 'owner-a'];
    view.update(id, scope);
    await screen.findByText('暂无使用记录');
    expect(signal.aborted).toBe(true);
    await act(async () => resolve({ ...empty, records: [record('stale')] }));
    expect(screen.queryByText('original-stale')).toBeNull();
    expect(view.client.getQueryData([...scope, 'installation', id, 'usage'])).toBeTruthy();
  }
);

it('retains cached records but blocks fetching while parent installation facts are unavailable', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    ...empty,
    records: [record('cached')],
    nextCursor: 'next'
  });
  const view = mount();
  await screen.findByText('original-cached');
  view.update('one', ['app-store', 'owner-a'], true);
  expect(screen.getByText('original-cached')).toBeTruthy();
  const more = screen.getByRole('button', { name: '加载更多' }) as HTMLButtonElement;
  expect(more.disabled).toBe(true);
  fireEvent.click(more);
  expect(appStoreApi.usage).toHaveBeenCalledTimes(1);
});

it('loads usage separately for each actual installation in the information panel', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const installations = ['one', 'two'].map((id) => ({
    id,
    itemId: 'item',
    owner: { kind: 'local-owner', id: 'owner' },
    realizationState: 'ready',
    desiredState: 'enabled',
    versionPolicy: 'fixed'
  })) as AppStoreInstallation[];
  render(
    <QueryClientProvider client={client}>
      <AppStoreInstallationInformation
        installations={installations}
        queryScope={['app-store', 'owner']}
      />
    </QueryClientProvider>
  );
  await waitFor(() => expect(appStoreApi.usage).toHaveBeenCalledTimes(2));
  expect(
    vi
      .mocked(appStoreApi.usage)
      .mock.calls.map((call) => call[0])
      .sort()
  ).toEqual(['one', 'two']);
  expect(screen.getAllByRole('region', { name: '使用记录' })).toHaveLength(2);
});

const sessionId = '019f0000-0000-7000-8000-000000000001';
const investigation = {
  initiator: { kind: 'local-owner' as const, ownerId: '019f0000-0000-7000-8000-000000000002' },
  agentId: '019f0000-0000-7000-8000-000000000003',
  versionLabel: '1.2.0',
  destination: '项目资料',
  navigation: { sessionId, path: `/session/${sessionId}` }
};
it('shows original investigation facts without exposing identifiers and uses only authorized navigation', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    ...empty,
    records: [{ ...record('investigation', 'call-ledger'), investigation }]
  });
  const view = mount();
  await screen.findByText('1.2.0');
  expect(screen.getByText('本机所有者')).toBeTruthy();
  expect(screen.getByText('项目资料')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看会话' }).getAttribute('href')).toBe(
    `/session/${sessionId}`
  );
  expect(view.container.textContent).not.toContain(investigation.initiator.ownerId);
  expect(view.container.textContent).not.toContain(investigation.agentId);
});
it.each(['unavailable', 'refresh-error', 'reading'] as const)(
  'removes cached navigation when %s while retaining the original evidence',
  async (kind) => {
    vi.mocked(appStoreApi.usage).mockResolvedValueOnce({
      ...empty,
      records: [{ ...record('cached'), investigation }]
    });
    const view = mount();
    await screen.findByRole('link', { name: '查看会话' });
    if (kind === 'unavailable') view.update('one', ['app-store', 'owner-a'], true);
    else {
      if (kind === 'refresh-error')
        vi.mocked(appStoreApi.usage).mockRejectedValue(new Error('授权读取失败'));
      else vi.mocked(appStoreApi.usage).mockImplementation(() => new Promise(() => {}));
      fireEvent.click(screen.getByRole('button', { name: '刷新记录' }));
      if (kind === 'refresh-error') await screen.findByText('授权读取失败');
    }
    await waitFor(() => expect(screen.queryByRole('link', { name: '查看会话' })).toBeNull());
    expect(screen.getByText('original-cached')).toBeTruthy();
  }
);
it('never constructs navigation or replaces a missing historical version with current facts', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    ...empty,
    records: [
      {
        ...record('missing'),
        investigation: { ...investigation, versionLabel: null, destination: null, navigation: null }
      }
    ]
  });
  mount();
  await screen.findByText('版本信息暂不可用');
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText('目的地未记录')).toBeTruthy();
});

it('removes a navigation grant after successful refresh and keeps other original facts', async () => {
  vi.mocked(appStoreApi.usage)
    .mockResolvedValueOnce({ ...empty, records: [{ ...record('revoked'), investigation }] })
    .mockResolvedValueOnce({
      ...empty,
      records: [{ ...record('revoked'), investigation: { ...investigation, navigation: null } }]
    });
  mount();
  await screen.findByRole('link', { name: '查看会话' });
  fireEvent.click(screen.getByRole('button', { name: '刷新记录' }));
  await waitFor(() => expect(appStoreApi.usage).toHaveBeenCalledTimes(2));
  await waitFor(() =>
    expect(screen.getByRole('button', { name: '刷新记录' }).hasAttribute('disabled')).toBe(false)
  );
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText('original-revoked')).toBeTruthy();
});
it('does not use a mismatched or external session path', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    ...empty,
    records: [
      {
        ...record('invalid'),
        investigation: {
          ...investigation,
          navigation: { sessionId, path: 'https://example.invalid/session' }
        }
      }
    ]
  });
  mount();
  await screen.findByText('original-invalid');
  expect(screen.queryByRole('link')).toBeNull();
});

const call = (id: string, outcome: 'succeeded' | 'external-unknown' = 'succeeded') => ({
  callId: id,
  capability: 'connector.http-request.post',
  status: 'completed',
  outcome,
  destination: 'https://service.invalid',
  createdAt: '2026-11-01T04:05:06.000Z'
});
it('shows original call receipts separately from the run binding and warns about partial history', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    ...empty,
    records: [
      {
        ...record('http'),
        calls: { records: [call('private-call', 'external-unknown')], more: true }
      }
    ]
  });
  const view = mount();
  await screen.findByText('外部结果未知');
  expect(screen.getByText('https://service.invalid')).toBeTruthy();
  expect(screen.getByText('绑定不表示已发生模型或工具调用。')).toBeTruthy();
  expect(screen.getByText('尚有更多调用记录，当前宿主暂不支持继续读取。')).toBeTruthy();
  expect(view.container.textContent).not.toContain('private-call');
});
it('loads a run call page with the exact cursor, retries failures and avoids duplicate calls', async () => {
  const root = {
    ...record('http'),
    calls: { records: [call('call-a')], more: true, nextCursor: 'call-a' }
  };
  vi.mocked(appStoreApi.usage).mockResolvedValueOnce({ ...empty, records: [root] });
  vi.mocked(appStoreApi.usageCalls)
    .mockRejectedValueOnce(new Error('后续调用读取失败'))
    .mockResolvedValueOnce({
      ...empty,
      records: [
        {
          ...root,
          calls: {
            records: [call('call-a'), call('call-b', 'external-unknown')],
            more: false,
            nextCursor: null
          }
        }
      ]
    });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多调用' }));
  await screen.findByText('后续调用读取失败');
  fireEvent.click(screen.getByRole('button', { name: '重试读取调用' }));
  await screen.findByText('外部结果未知');
  expect(screen.getAllByText('调用成功')).toHaveLength(1);
  expect(
    vi.mocked(appStoreApi.usageCalls).mock.calls.map((args) => [args[0], args[1], args[2]])
  ).toEqual([
    ['one', root.runId, 'call-a'],
    ['one', root.runId, 'call-a']
  ]);
});
it('rejects continuation records bound to another run', async () => {
  const root = {
    ...record('http'),
    calls: { records: [call('call-a')], more: true, nextCursor: 'call-a' }
  };
  vi.mocked(appStoreApi.usage).mockResolvedValueOnce({ ...empty, records: [root] });
  vi.mocked(appStoreApi.usageCalls).mockResolvedValue({
    ...empty,
    records: [
      {
        ...root,
        runId: 'another-run',
        calls: { records: [call('call-b', 'external-unknown')], more: false }
      }
    ]
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多调用' }));
  await screen.findByText('调用记录归属已变化，请刷新使用记录。');
  expect(screen.queryByText('外部结果未知')).toBeNull();
});

it('disables call continuation when the installation becomes unreadable', async () => {
  vi.mocked(appStoreApi.usage).mockResolvedValue({
    ...empty,
    records: [
      { ...record('http'), calls: { records: [call('call-a')], more: true, nextCursor: 'call-a' } }
    ]
  });
  const view = mount();
  await screen.findByRole('button', { name: '加载更多调用' });
  view.update('one', ['app-store', 'owner-a'], true);
  const button = screen.getByRole('button', { name: '加载更多调用' });
  expect((button as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(button);
  expect(appStoreApi.usageCalls).not.toHaveBeenCalled();
});
it('drops a late call continuation after switching the installation', async () => {
  const root = {
    ...record('http'),
    calls: { records: [call('call-a')], more: true, nextCursor: 'call-a' }
  };
  vi.mocked(appStoreApi.usage)
    .mockResolvedValueOnce({ ...empty, records: [root] })
    .mockResolvedValue(empty);
  let resolve!: (v: Usage) => void;
  vi.mocked(appStoreApi.usageCalls).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const view = mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多调用' }));
  await waitFor(() => expect(appStoreApi.usageCalls).toHaveBeenCalledTimes(1));
  const signal = vi.mocked(appStoreApi.usageCalls).mock.calls[0]![3]!;
  view.update('two');
  await screen.findByText('暂无使用记录');
  expect(signal.aborted).toBe(true);
  await act(async () =>
    resolve({
      ...empty,
      records: [{ ...root, calls: { records: [call('call-b', 'external-unknown')], more: false } }]
    })
  );
  expect(screen.queryByText('外部结果未知')).toBeNull();
});

it('resets previously loaded call pages when the authoritative parent record refreshes', async () => {
  const root = {
    ...record('http'),
    calls: { records: [call('call-a')], more: true, nextCursor: 'call-a' }
  };
  vi.mocked(appStoreApi.usage)
    .mockResolvedValueOnce({ ...empty, records: [root] })
    .mockResolvedValueOnce({
      ...empty,
      records: [{ ...root, calls: { records: [], more: false, nextCursor: null } }]
    });
  vi.mocked(appStoreApi.usageCalls).mockResolvedValue({
    ...empty,
    records: [
      {
        ...root,
        calls: { records: [call('call-b', 'external-unknown')], more: false, nextCursor: null }
      }
    ]
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '加载更多调用' }));
  await screen.findByText('外部结果未知');
  fireEvent.click(screen.getByRole('button', { name: '刷新记录' }));
  await screen.findByText('暂无已记录的调用。');
  expect(screen.queryByText('外部结果未知')).toBeNull();
  expect(screen.queryByText('调用成功')).toBeNull();
});
