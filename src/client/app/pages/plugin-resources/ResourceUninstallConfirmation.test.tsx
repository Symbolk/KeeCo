import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConfigProvider } from 'antd';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AppStoreInstallation, AppStoreUninstallImpact } from '@keeco/contracts';
import { pluginResourcesApi } from '@keeco/shared/api/pluginResources';
import { ApiError } from '@keeco/shared/api/errors';
import { ResourceUninstallConfirmation } from './ResourceUninstallConfirmation';
vi.mock('@keeco/shared/api/pluginResources', () => ({
  pluginResourcesApi: { uninstallImpact: vi.fn(), control: vi.fn() }
}));
const installation = {
  id: 'installation',
  itemId: 'item',
  controlRevision: 3,
  effectiveRevisionId: 'effective',
  realizationState: 'ready'
} as AppStoreInstallation;
const impact: AppStoreUninstallImpact = {
  installationId: 'installation',
  controlRevision: 3,
  available: true,
  effects: {
    newUses: 'denied',
    runningUses: 'next-use-revalidated',
    sourceContent: 'retained',
    otherInstallations: 'retained'
  },
  activeRunIds: ['run-private'],
  moreActiveRuns: true
};
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (record = installation, owner = 'owner', unavailable = false, visible = true) => (
    <ConfigProvider theme={{ token: { motion: false } }}>
      <QueryClientProvider client={client}>
        <ResourceUninstallConfirmation
          installation={record}
          itemId="item"
          itemName="技能"
          versionId="version"
          queryScope={['app-store', owner]}
          unavailable={unavailable}
          visible={visible}
        />
      </QueryClientProvider>
    </ConfigProvider>
  );
  const view = render(tree());
  return {
    client,
    update: (record = installation, owner = 'owner', unavailable = false, visible = true) =>
      view.rerender(tree(record, owner, unavailable, visible))
  };
}
const open = async () => {
  fireEvent.click(screen.getByRole('button', { name: '卸载' }));
  await screen.findByRole('dialog');
};
const ready = () =>
  waitFor(() =>
    expect((screen.getByRole('button', { name: '确认卸载' }) as HTMLButtonElement).disabled).toBe(
      false
    )
  );
async function retryOriginal() {
  const button = screen.getByRole('button', { name: '重试原卸载请求' }) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}
beforeEach(() => {
  vi.mocked(pluginResourcesApi.uninstallImpact).mockResolvedValue(impact);
  vi.mocked(pluginResourcesApi.control).mockResolvedValue({});
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('only reads impact after opening and displays partial binding evidence without claiming a stop', async () => {
  mount();
  expect(pluginResourcesApi.uninstallImpact).not.toHaveBeenCalled();
  await open();
  await ready();
  expect(screen.getByText('本次只读取部分活动运行绑定，尚有更多。')).toBeTruthy();
  expect(
    screen.getByText('卸载后拒绝新的使用；运行中的任务在后续使用时重新校验，不代表立即停止。')
  ).toBeTruthy();
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
});
it.each([
  { ...impact, available: false, effects: null },
  { ...impact, effects: null }
])('blocks first uninstall without an available effects projection', async (value) => {
  vi.mocked(pluginResourcesApi.uninstallImpact).mockResolvedValue(value);
  mount();
  await open();
  await screen.findByText('卸载影响暂不可用，暂不能确认卸载。');
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
});
it.each([
  { ...impact, installationId: 'other' },
  { ...impact, controlRevision: 4 }
])('rejects impact for a different installation or revision', async (value) => {
  vi.mocked(pluginResourcesApi.uninstallImpact).mockResolvedValue(value);
  mount();
  await open();
  await screen.findByText('安装状态已变化，请重新读取卸载影响。');
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
});
it('blocks a stale response after owner or revision changes and hides old evidence', async () => {
  let resolve!: (value: AppStoreUninstallImpact) => void;
  vi.mocked(pluginResourcesApi.uninstallImpact).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const view = mount();
  await open();
  view.update({ ...installation, controlRevision: 4 }, 'other-owner');
  await act(async () => resolve(impact));
  expect(screen.queryByText('已知活动运行绑定')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
});
it('recovers an impact read failure only through a new explicit read and blocks latest parent read errors', async () => {
  vi.mocked(pluginResourcesApi.uninstallImpact)
    .mockRejectedValueOnce(new Error('读取失败'))
    .mockResolvedValue(impact);
  const view = mount();
  await open();
  await screen.findByText('读取失败');
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新读取卸载影响' }));
  await ready();
  view.update(installation, 'owner', true);
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
});
it('retains the original id, revision and key after ambiguous delivery even if the installation is now uninstalled', async () => {
  vi.mocked(pluginResourcesApi.control)
    .mockRejectedValueOnce(new Error('响应丢失'))
    .mockResolvedValue({});
  const view = mount();
  await open();
  await ready();
  const button = screen.getByRole('button', { name: '确认卸载' });
  fireEvent.click(button);
  fireEvent.click(button);
  await screen.findByText('响应丢失');
  expect(pluginResourcesApi.control).toHaveBeenCalledTimes(1);
  view.update(
    { ...installation, controlRevision: 4, realizationState: 'uninstalled' },
    'owner',
    false,
    false
  );
  await retryOriginal();
  await waitFor(() => expect(pluginResourcesApi.control).toHaveBeenCalledTimes(2));
  expect(vi.mocked(pluginResourcesApi.control).mock.calls[1]).toEqual(
    vi.mocked(pluginResourcesApi.control).mock.calls[0]
  );
});
it('requires fresh impact and explicit review after a definitive revision conflict', async () => {
  vi.mocked(pluginResourcesApi.control).mockRejectedValueOnce(new ApiError(409, '冲突'));
  const view = mount();
  await open();
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  await screen.findByText('冲突');
  expect((screen.getByRole('button', { name: '确认卸载' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  vi.mocked(pluginResourcesApi.uninstallImpact).mockResolvedValue({
    ...impact,
    controlRevision: 4
  });
  view.update({ ...installation, controlRevision: 4 });
  fireEvent.click(screen.getByRole('button', { name: '重新读取卸载影响' }));
  await ready();
  expect(pluginResourcesApi.control).toHaveBeenCalledTimes(1);
});
it('hides a previously loaded impact snapshot when the account changes', async () => {
  const view = mount();
  await open();
  await ready();
  expect(screen.getByText('已知活动运行绑定')).toBeTruthy();
  view.update(installation, 'another-owner');
  expect(screen.queryByText('已知活动运行绑定')).toBeNull();
  expect((screen.getByRole('button', { name: '确认卸载' }) as HTMLButtonElement).disabled).toBe(
    true
  );
});
it('allows leaving a mismatched ambiguous dialog and resumes the same request only on its original target', async () => {
  vi.mocked(pluginResourcesApi.control)
    .mockRejectedValueOnce(new Error('响应不明确'))
    .mockResolvedValue({});
  const view = mount();
  await open();
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  await screen.findByText('响应不明确');
  const original = vi.mocked(pluginResourcesApi.control).mock.calls[0];
  view.update({ ...installation, id: 'other' }, 'other-owner');
  expect(
    (screen.getByRole('button', { name: '重试原卸载请求' }) as HTMLButtonElement).disabled
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '核对卸载结果' }));
  expect(
    (screen.getByRole('button', { name: '重试原卸载请求' }) as HTMLButtonElement).disabled
  ).toBe(true);
  expect(pluginResourcesApi.control).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  view.update(installation);
  fireEvent.click(screen.getByRole('button', { name: '核对卸载结果' }));
  await retryOriginal();
  await waitFor(() => expect(pluginResourcesApi.control).toHaveBeenCalledTimes(2));
  expect(vi.mocked(pluginResourcesApi.control).mock.calls[1]).toEqual(original);
});
it.each([401, 403, 409, 429])(
  'retains an ambiguous original request across a %s replay rejection',
  async (status) => {
    const replayFailure = new ApiError(status, '重放被拒');
    vi.mocked(pluginResourcesApi.control)
      .mockRejectedValueOnce(new Error('原响应丢失'))
      .mockRejectedValueOnce(replayFailure)
      .mockResolvedValue({});
    mount();
    await open();
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
    await screen.findByText('原响应丢失');
    await retryOriginal();
    await screen.findByText(replayFailure.message);
    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '核对卸载结果' }));
    await retryOriginal();
    await waitFor(() => expect(pluginResourcesApi.control).toHaveBeenCalledTimes(3));
    const calls = vi.mocked(pluginResourcesApi.control).mock.calls;
    expect(calls[1]).toEqual(calls[0]);
    expect(calls[2]).toEqual(calls[0]);
    expect(pluginResourcesApi.uninstallImpact).toHaveBeenCalledTimes(1);
  }
);

it('does not refetch impact while a successful control is refreshing installation state', async () => {
  let resolveControl!: (value: unknown) => void;
  let finishRefresh!: () => void;
  const refresh = new Promise<void>((resolve) => {
    finishRefresh = resolve;
  });
  vi.mocked(pluginResourcesApi.control).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveControl = resolve;
      })
  );
  vi.mocked(pluginResourcesApi.uninstallImpact)
    .mockResolvedValueOnce(impact)
    .mockResolvedValue({ ...impact, controlRevision: 4 });
  const view = mount();
  const invalidate = view.client.invalidateQueries.bind(view.client);
  const refreshed = vi.fn();
  vi.spyOn(view.client, 'invalidateQueries').mockImplementation(async (filters) => {
    await invalidate(filters);
    refreshed();
    await refresh;
  });
  await open();
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  await act(async () => resolveControl({}));
  await waitFor(() => expect(refreshed).toHaveBeenCalled());
  expect(pluginResourcesApi.uninstallImpact).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('卸载影响读取失败')).toBeNull();
  expect(screen.getByText('正在提交卸载请求')).toBeTruthy();
  await act(async () => finishRefresh());
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});
it('shows request progress instead of stale snapshot errors when the installation advances during control', async () => {
  let resolveControl!: (value: unknown) => void;
  vi.mocked(pluginResourcesApi.control).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveControl = resolve;
      })
  );
  const view = mount();
  await open();
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  view.update(
    { ...installation, controlRevision: 4, realizationState: 'uninstalling' },
    'owner',
    true
  );
  expect(screen.getByText('正在提交卸载请求')).toBeTruthy();
  expect(screen.queryByText('安装对象或版本已变化，请重新读取卸载影响。')).toBeNull();
  expect(screen.queryByText('安装状态暂不可用，请刷新后重新确认。')).toBeNull();
  await act(async () => resolveControl({}));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('checks the live impact cache before first submission even before React renders its invalidation', async () => {
  const view = mount();
  await open();
  await ready();
  const button = screen.getByRole('button', { name: '确认卸载' });
  act(() => {
    view.client.setQueryData(['app-store', 'owner', 'uninstall-impact', 'installation', 3, 1], {
      ...impact,
      available: false,
      effects: null
    });
    fireEvent.click(button);
  });
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
});
it('closes a confirmed successful uninstall without waiting for unrelated catalog refresh', async () => {
  const view = mount();
  await open();
  await ready();
  vi.spyOn(view.client, 'invalidateQueries').mockImplementation(() => new Promise(() => {}));
  fireEvent.click(screen.getByRole('button', { name: '确认卸载' }));
  await waitFor(() => expect(pluginResourcesApi.control).toHaveBeenCalledTimes(1));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
});

it('requires reviewing newly discovered running-use impact before submitting the old confirmation', async () => {
  const view = mount();
  await open();
  await ready();
  const button = screen.getByRole('button', { name: '确认卸载' });
  act(() => {
    view.client.setQueryData(['app-store', 'owner', 'uninstall-impact', 'installation', 3, 1], {
      ...impact,
      activeRunIds: [...impact.activeRunIds, 'another-run']
    });
    fireEvent.click(button);
  });
  expect(pluginResourcesApi.control).not.toHaveBeenCalled();
});
