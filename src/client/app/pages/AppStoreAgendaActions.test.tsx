import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { apiCommand } from '@keeco/shared/api';
import { appStoreApi, type AppStoreDetail } from '@keeco/shared/api/appStore';
import type { AppStoreInstallation } from '@keeco/contracts';
import { ApiError } from '@keeco/shared/api/errors';
import { AppStoreAgendaActions } from './AppStoreAgendaActions';
vi.mock('@keeco/shared/api', () => ({ apiCommand: vi.fn() }));
vi.mock('@keeco/shared/api/appStore', () => ({
  appStoreApi: { installation: vi.fn(), open: vi.fn() }
}));
afterEach(cleanup);
beforeEach(() => vi.resetAllMocks());
const detail = {
  item: { id: 'files', name: '文件' },
  installAvailable: true,
  version: { id: 'new', manifest: { capabilities: [{ role: 'native', systemApp: 'files' }] } }
} as AppStoreDetail;
function Location() {
  const location = useLocation();
  return (
    <>
      <output aria-label="当前位置">{location.pathname + location.search}</output>
      <output aria-label="返回路径">{location.state?.returnTo}</output>
    </>
  );
}
async function click(name: string) {
  const button = (await screen.findByRole('button', { name })) as HTMLButtonElement;
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
}
function mount(stopped = false, domain = 'files') {
  const installation = {
    id: 'installed',
    desiredState: stopped ? 'disabled' : 'enabled',
    admissionOpen: !stopped,
    realizationState: 'ready',
    controlRevision: 3
  } as AppStoreInstallation;
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation,
    effective: { version: { id: 'old', label: '2026.11.01.1' } },
    operation: { phase: 'succeeded' }
  } as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const entry = {
    ...detail,
    version: {
      ...detail.version,
      manifest: {
        ...detail.version.manifest,
        capabilities: [{ role: 'native', systemApp: domain }]
      }
    }
  } as AppStoreDetail;
  const tree = (
    next = entry,
    record = installation,
    scope = ['isolated-files'],
    unavailable = false,
    readError?: string
  ) => (
    <MemoryRouter>
      <QueryClientProvider client={client}>
        <AppStoreAgendaActions
          detail={next}
          installation={record}
          queryScope={scope}
          unavailable={unavailable}
          readError={readError}
        />
        <Location />
      </QueryClientProvider>
    </MemoryRouter>
  );
  const view = render(tree());
  return {
    client,
    installation,
    entry,
    ...view,
    update: (
      next = entry,
      record = installation,
      scope = ['isolated-files'],
      unavailable = false,
      readError?: string
    ) => view.rerender(tree(next, record, scope, unavailable, readError))
  };
}
it('shows explicit update beside open and reuses its original plan and key after an uncertain response', async () => {
  vi.mocked(apiCommand)
    .mockResolvedValueOnce({
      id: 'plan',
      itemId: 'files',
      installationId: 'installed',
      expectedRevision: 3,
      versionId: 'new'
    })
    .mockRejectedValueOnce(new Error('网络中断'))
    .mockResolvedValueOnce({});
  mount();
  const update = await screen.findByRole('button', { name: '更新' });
  expect(screen.getByRole('button', { name: '打开' })).toBeTruthy();
  fireEvent.click(update);
  await screen.findByText('网络中断');
  fireEvent.click(screen.getByRole('button', { name: '更新' }));
  await waitFor(() => expect(apiCommand).toHaveBeenCalledTimes(3));
  const calls = vi.mocked(apiCommand).mock.calls;
  expect(calls[0]?.[0]).toContain('/update-plan');
  expect(calls[0]?.[1]).toEqual({ versionId: 'new', expectedRevision: 3 });
  expect(calls[1]?.[1]).toEqual(calls[2]?.[1]);
  expect(calls[1]?.[1]).toMatchObject({ planId: 'plan' });
});
it('does not offer update as a way to re-enable a stopped file application', async () => {
  mount(true);
  await screen.findByText('生效版本：2026.11.01.1');
  expect(screen.queryByRole('button', { name: '更新' })).toBeNull();
  expect(apiCommand).not.toHaveBeenCalled();
});

it.each([
  ['whiteboard', '/whiteboards'],
  ['projects', '/projects'],
  ['directory', '/contacts'],
  ['data', '/files/sources'],
  ['meeting', '/files/meetings'],
  ['documents', '/files?type=document'],
  ['files', '/files'],
  ['sessions', '/session'],
  ['notifications', '/notifications'],
  ['todos', '/?homeView=todos'],
  ['agenda', '/session/agenda']
])(
  'opens %s only at its exact original destination and keeps failures retryable',
  async (domain, path) => {
    vi.mocked(appStoreApi.open)
      .mockRejectedValueOnce(new Error('读取失败'))
      .mockResolvedValueOnce({ path: '/files?forged=true' })
      .mockResolvedValueOnce({ path });
    mount(false, domain);
    await click('打开');
    await screen.findByText('读取失败');
    expect(screen.getByLabelText('当前位置').textContent).toBe('/');
    await click('打开');
    await screen.findByText('应用入口暂不可用。');
    expect(screen.getByLabelText('当前位置').textContent).toBe('/');
    await click('打开');
    await waitFor(() => expect(screen.getByLabelText('当前位置').textContent).toBe(path));
    expect(screen.queryByRole('button', { name: '安装' })).toBeNull();
    if (domain === 'whiteboard') expect(screen.getByLabelText('返回路径').textContent).toBe('/');
  }
);

it('does not navigate a late native open after its owner changed', async () => {
  let resolve!: (value: { path: string }) => void;
  vi.mocked(appStoreApi.open).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const view = mount();
  await screen.findByRole('button', { name: '更新' });
  fireEvent.click(screen.getByRole('button', { name: '打开' }));
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(1));
  view.update(view.entry, view.installation, ['other-owner']);
  await act(async () => resolve({ path: '/files' }));
  expect(screen.getByLabelText('当前位置').textContent).toBe('/');
});
it('does not submit an update plan prepared before the selected version changed', async () => {
  let resolve!: (value: unknown) => void;
  vi.mocked(apiCommand).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const view = mount();
  fireEvent.click(await screen.findByRole('button', { name: '更新' }));
  await waitFor(() => expect(apiCommand).toHaveBeenCalledTimes(1));
  view.update({ ...view.entry, version: { ...view.entry.version, id: 'newer' } });
  await act(async () =>
    resolve({
      id: 'old-plan',
      itemId: 'files',
      installationId: 'installed',
      expectedRevision: 3,
      versionId: 'new'
    })
  );
  expect(apiCommand).toHaveBeenCalledTimes(1);
});

it.each([
  'instance',
  'revision',
  'version',
  'host',
  'unavailable',
  'uninstalled',
  'unmount'
] as const)('rejects native open completing after %s changes', async (change) => {
  let resolve!: (value: { path: string }) => void;
  vi.mocked(appStoreApi.open).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const view = mount();
  await click('打开');
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(1));
  if (change === 'unmount') view.unmount();
  else if (change === 'version')
    view.update({ ...view.entry, version: { ...view.entry.version, id: 'another-version' } });
  else if (change === 'host') view.update({ ...view.entry, installAvailable: false });
  else if (change === 'unavailable')
    view.update(view.entry, view.installation, ['isolated-files'], true, '目录读取失败');
  else {
    const record = {
      ...view.installation,
      ...(change === 'instance'
        ? { id: 'other' }
        : change === 'revision'
          ? { controlRevision: 4 }
          : { desiredState: 'uninstalled', realizationState: 'uninstalled' })
    } as AppStoreInstallation;
    vi.mocked(appStoreApi.installation).mockResolvedValue({
      installation: record,
      operation: { phase: 'succeeded' }
    } as never);
    await act(async () =>
      view.client.setQueryData(['isolated-files', 'installation', record.id], {
        installation: record,
        operation: { phase: 'succeeded' }
      })
    );
    view.update(view.entry, record);
  }
  await act(async () => resolve({ path: '/files' }));
  if (change !== 'unmount') expect(screen.getByLabelText('当前位置').textContent).toBe('/');
});
it('blocks cached-ready operations after a failed installation refresh and shows a recoverable parent read error', async () => {
  const view = mount();
  await screen.findByRole('button', { name: '更新' });
  vi.mocked(appStoreApi.installation).mockRejectedValue(new Error('安装读取失败'));
  await act(async () =>
    view.client.invalidateQueries({ queryKey: ['isolated-files', 'installation'] })
  );
  await screen.findByText('安装读取失败');
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(apiCommand).not.toHaveBeenCalled();
  expect(appStoreApi.open).not.toHaveBeenCalled();
  view.update(view.entry, view.installation, ['isolated-files'], true, '安装列表读取失败');
  expect(screen.getByText('安装列表读取失败')).toBeTruthy();
  expect(screen.getByRole('button', { name: '刷新状态' })).toBeTruthy();
});
it('synchronously guards repeated and cross-action clicks', async () => {
  let resolve!: (value: { path: string }) => void;
  vi.mocked(appStoreApi.open).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  mount();
  await screen.findByRole('button', { name: '更新' });
  const openButton = screen.getByRole('button', { name: '打开' }),
    updateButton = screen.getByRole('button', { name: '更新' });
  fireEvent.click(openButton);
  fireEvent.click(openButton);
  fireEvent.click(updateButton);
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(1));
  expect(apiCommand).not.toHaveBeenCalled();
  await act(async () => resolve({ path: '/files' }));
});
it('keeps legacy preparation recovery on the original item without introducing installation', async () => {
  const view = mount(false, 'todos');
  await screen.findByRole('button', { name: '打开' });
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    installation: { ...view.installation, realizationState: 'pending' },
    candidate: { versionId: 'old' },
    operation: { phase: 'preparing' }
  } as never);
  await act(async () =>
    view.client.setQueryData(['isolated-files', 'installation', 'installed'], {
      installation: { ...view.installation, realizationState: 'pending' },
      candidate: { versionId: 'old' },
      operation: { phase: 'preparing' }
    })
  );
  await click('重试');
  await waitFor(() =>
    expect(apiCommand).toHaveBeenCalledWith(
      '/api/v1/app-store/items/files/permissions/recover',
      {},
      { inheritTenantScope: false }
    )
  );
  expect(screen.queryByRole('button', { name: '安装' })).toBeNull();
});

it.each(['owner', 'instance', 'revision', 'host', 'read-error', 'unmount'] as const)(
  'does not first-submit a prepared update after %s changed',
  async (change) => {
    let resolve!: (value: unknown) => void;
    vi.mocked(apiCommand).mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    const view = mount();
    await click('更新');
    await waitFor(() => expect(apiCommand).toHaveBeenCalledTimes(1));
    if (change === 'owner') view.update(view.entry, view.installation, ['other-owner']);
    else if (change === 'host') view.update({ ...view.entry, installAvailable: false });
    else if (change === 'read-error')
      view.update(view.entry, view.installation, ['isolated-files'], true, '安装读取失败');
    else if (change === 'unmount') view.unmount();
    else {
      const record = {
        ...view.installation,
        ...(change === 'instance' ? { id: 'other' } : { controlRevision: 4 })
      };
      vi.mocked(appStoreApi.installation).mockResolvedValue({
        installation: record,
        operation: { phase: 'succeeded' }
      } as never);
      await act(async () =>
        view.client.setQueryData(['isolated-files', 'installation', record.id], {
          installation: record,
          operation: { phase: 'succeeded' }
        })
      );
      view.update(view.entry, record);
    }
    await act(async () =>
      resolve({
        id: 'plan',
        itemId: 'files',
        installationId: 'installed',
        expectedRevision: 3,
        versionId: 'new'
      })
    );
    expect(apiCommand).toHaveBeenCalledTimes(1);
  }
);
it('does not reuse an uncertain update on a different owner and retains its plan and key across refused replay', async () => {
  vi.mocked(apiCommand)
    .mockResolvedValueOnce({
      id: 'plan',
      itemId: 'files',
      installationId: 'installed',
      expectedRevision: 3,
      versionId: 'new'
    })
    .mockRejectedValueOnce(new Error('结果不明确'))
    .mockRejectedValueOnce(new ApiError(403, '暂不能核对'))
    .mockResolvedValueOnce({});
  const view = mount();
  await click('更新');
  await screen.findByText('结果不明确');
  view.update(view.entry, view.installation, ['other-owner']);
  fireEvent.click(screen.getByRole('button', { name: '更新' }));
  expect(apiCommand).toHaveBeenCalledTimes(2);
  view.update(
    { ...view.entry, version: { ...view.entry.version, id: 'newer' } },
    view.installation
  );
  await click('更新');
  await screen.findByText('暂不能核对');
  await click('更新');
  await waitFor(() => expect(apiCommand).toHaveBeenCalledTimes(4));
  const calls = vi.mocked(apiCommand).mock.calls;
  expect(calls[2]).toEqual(calls[1]);
  expect(calls[3]).toEqual(calls[1]);
});
it('rejects a returned update plan for another installation without committing it', async () => {
  vi.mocked(apiCommand).mockResolvedValue({
    id: 'plan',
    itemId: 'files',
    installationId: 'other',
    expectedRevision: 3,
    versionId: 'new'
  });
  mount();
  await click('更新');
  await screen.findByText('更新计划与当前应用不匹配，请刷新后重试。');
  expect(apiCommand).toHaveBeenCalledTimes(1);
});
it('does not revive a stale open when host availability returns before the response', async () => {
  let resolve!: (value: { path: string }) => void;
  vi.mocked(appStoreApi.open).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const view = mount();
  await click('打开');
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(1));
  view.update({ ...view.entry, installAvailable: false });
  view.update(view.entry);
  await act(async () => resolve({ path: '/files' }));
  expect(screen.getByLabelText('当前位置').textContent).toBe('/');
});
it('treats a newer parent installation revision as unreadable until the detail catches up', async () => {
  const view = mount();
  await screen.findByRole('button', { name: '更新' });
  view.update(view.entry, { ...view.installation, controlRevision: 4 });
  expect(screen.getByText('安装状态已变化，请刷新状态。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  expect(apiCommand).not.toHaveBeenCalled();
  expect(appStoreApi.open).not.toHaveBeenCalled();
});
it.each(['open', 'update'] as const)(
  'rejects a %s completion when the query cache changed before React committed',
  async (command) => {
    let resolve!: (value: unknown) => void;
    if (command === 'open')
      vi.mocked(appStoreApi.open).mockImplementation(
        () =>
          new Promise((r) => {
            resolve = (value) => r(value as never);
          })
      );
    else
      vi.mocked(apiCommand).mockImplementation(
        () =>
          new Promise((r) => {
            resolve = r;
          })
      );
    const view = mount();
    await click(command === 'open' ? '打开' : '更新');
    await waitFor(() =>
      expect(command === 'open' ? appStoreApi.open : apiCommand).toHaveBeenCalledTimes(1)
    );
    await act(async () => {
      const key = ['isolated-files', 'installation', 'installed'];
      const prior = view.client.getQueryData<{ installation: AppStoreInstallation }>(key)!;
      if (command === 'open')
        view.client
          .getQueryCache()
          .find({ queryKey: key })!
          .setState({ status: 'error', error: new Error('读取失败') });
      else
        view.client.setQueryData(key, {
          ...prior,
          installation: { ...prior.installation, controlRevision: 4 }
        });
      resolve(
        command === 'open'
          ? { path: '/files' }
          : {
              id: 'plan',
              itemId: 'files',
              installationId: 'installed',
              expectedRevision: 3,
              versionId: 'new'
            }
      );
      await Promise.resolve();
    });
    expect(screen.getByLabelText('当前位置').textContent).toBe('/');
    expect(apiCommand).toHaveBeenCalledTimes(command === 'update' ? 1 : 0);
  }
);

it.each(['actual-id', 'effective', 'desired', 'admission', 'realization', 'fetching'] as const)(
  'blocks same-tick native navigation after cache %s changed',
  async (change) => {
    let resolve!: (value: { path: string }) => void;
    vi.mocked(appStoreApi.open).mockImplementation(
      () =>
        new Promise((r) => {
          resolve = r;
        })
    );
    const view = mount();
    await click('打开');
    await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(1));
    await act(async () => {
      const key = ['isolated-files', 'installation', 'installed'];
      const prior = view.client.getQueryData<{ installation: AppStoreInstallation }>(key)!;
      if (change === 'fetching')
        view.client.getQueryCache().find({ queryKey: key })!.setState({ fetchStatus: 'fetching' });
      else
        view.client.setQueryData(key, {
          ...prior,
          installation: {
            ...prior.installation,
            ...(change === 'actual-id'
              ? { id: 'other' }
              : change === 'effective'
                ? { effectiveRevisionId: 'new-effective' }
                : change === 'desired'
                  ? { desiredState: 'disabled' }
                  : change === 'admission'
                    ? { admissionOpen: false }
                    : { realizationState: 'uninstalled' })
          }
        });
      resolve({ path: '/files' });
      await Promise.resolve();
    });
    expect(screen.getByLabelText('当前位置').textContent).toBe('/');
  }
);

it('allows a second native open without waiting for unrelated catalogue refresh', async () => {
  vi.mocked(appStoreApi.open).mockResolvedValue({ path: '/files' });
  const view = mount();
  const refresh = vi
    .spyOn(view.client, 'invalidateQueries')
    .mockImplementation(() => new Promise<void>(() => {}));
  await click('打开');
  await waitFor(() => expect(screen.getByLabelText('当前位置').textContent).toBe('/files'));
  await click('打开');
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(2));
  expect(refresh).not.toHaveBeenCalled();
});
