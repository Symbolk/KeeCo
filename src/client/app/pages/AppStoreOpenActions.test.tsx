import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppStoreOpenActions, safeAppStoreOpenPath } from './AppStoreOpenActions';
import { appStoreApi, type AppStoreInstallationDetail } from '@keeco/shared/api/appStore';
vi.mock('@keeco/shared/api/appStore', () => ({
  appStoreApi: { installation: vi.fn(), open: vi.fn(), sessionSelection: vi.fn() }
}));
const allowed = {
  installation: {
    id: 'one',
    realizationState: 'ready',
    desiredState: 'enabled',
    controlRevision: 3,
    effectiveRevisionId: 'effective-one',
    admissionOpen: true
  },
  actions: { openAvailable: true },
  candidate: null,
  effective: null,
  operation: { phase: 'succeeded' }
} as unknown as AppStoreInstallationDetail;
function CurrentPath() {
  const location = useLocation();
  return (
    <>
      <output aria-label="当前路径">
        {location.pathname}
        {location.search}
      </output>
      <output aria-label="导航状态">{JSON.stringify(location.state)}</output>
    </>
  );
}
function mount(id = 'one') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Tree = ({
    installationId,
    owner = 'owner'
  }: {
    installationId: string;
    owner?: string;
  }) => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/market?item=item']}>
        <AppStoreOpenActions
          installationId={installationId}
          itemName="资料整理"
          queryScope={['app-store', owner]}
        />
        <CurrentPath />
      </MemoryRouter>
    </QueryClientProvider>
  );
  const result = render(<Tree installationId={id} />);
  return {
    client,
    switchTo: (installationId: string) => result.rerender(<Tree installationId={installationId} />),
    switchOwner: (owner: string) => result.rerender(<Tree installationId={id} owner={owner} />)
  };
}
const group = [
  { skillId: 'skill-a', revisionId: 'revision-a', storeInstallationId: 'one' },
  { skillId: 'skill-b', revisionId: 'revision-b', storeInstallationId: 'one' }
];
it('hands off the selected Agent installation to the shared session without separate dependency skills', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { useInSessionAvailable: true, openAvailable: false }
  });
  vi.mocked(appStoreApi.sessionSelection).mockResolvedValue({
    agentId: '019f0000-0000-7000-8000-000000000001',
    agentInstallationId: 'one',
    skills: []
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await waitFor(() => expect(screen.getByLabelText('当前路径').textContent).toBe('/session'));
  expect(JSON.parse(screen.getByLabelText('导航状态').textContent!)).toEqual({
    mentionAgent: {
      id: '019f0000-0000-7000-8000-000000000001',
      installationId: 'one',
      name: '资料整理'
    }
  });
  expect(appStoreApi.sessionSelection).toHaveBeenCalledWith('one', {
    maxSkills: 8,
    allowAgent: true
  });
});

it('refuses an Agent handoff from a different installation', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { useInSessionAvailable: true, openAvailable: false }
  });
  vi.mocked(appStoreApi.sessionSelection).mockResolvedValue({
    agentId: '019f0000-0000-7000-8000-000000000001',
    agentInstallationId: 'another',
    skills: []
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await screen.findByText('智能体安装绑定已变化，请刷新后重试。');
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
});
it('negotiates capacity and hands off the entire installed skill composition', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { useInSessionAvailable: true, openAvailable: false }
  });
  vi.mocked(appStoreApi.sessionSelection).mockResolvedValue({ skills: group });
  const { client } = mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await waitFor(() => expect(screen.getByLabelText('当前路径').textContent).toBe('/session'));
  expect(JSON.parse(screen.getByLabelText('导航状态').textContent!)).toEqual({
    launchSkills: group.map((skill) => ({ ...skill, name: '资料整理' }))
  });
  expect(appStoreApi.installation).toHaveBeenCalledWith('one', expect.any(AbortSignal), {
    maxSkills: 8,
    allowAgent: true
  });
  expect(appStoreApi.sessionSelection).toHaveBeenCalledWith('one', {
    maxSkills: 8,
    allowAgent: true
  });
  expect(client.getQueryData(['app-store', 'owner', 'installation', 'one'])).toBeUndefined();
  expect(
    client.getQueryData([
      'app-store',
      'owner',
      'installation',
      'one',
      { maxSkills: 8, allowAgent: true }
    ])
  ).toBeDefined();
});
it.each(
  [
    [],
    [group[0]!, { ...group[1]!, storeInstallationId: 'another' }],
    Array.from({ length: 9 }, (_, index) => ({ ...group[0]!, skillId: `skill-${index}` }))
  ].map((skills) => ({ skills }))
)(
  'rejects an incomplete, mixed-installation or oversized composition without partial handoff: %j',
  async ({ skills }) => {
    vi.mocked(appStoreApi.installation).mockResolvedValue({
      ...allowed,
      actions: { useInSessionAvailable: true, openAvailable: false }
    });
    vi.mocked(appStoreApi.sessionSelection).mockResolvedValue({ skills });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
    await screen.findByText('技能安装绑定已变化，请刷新后重试。');
    expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
    expect(JSON.parse(screen.getByLabelText('导航状态').textContent!)).toBeNull();
  }
);
beforeEach(() => {
  vi.mocked(appStoreApi.installation).mockResolvedValue(allowed);
  vi.mocked(appStoreApi.open).mockResolvedValue({ path: '/skills?installed=one' });
});
it('refreshes its capacity-specific preparation state until the complete group is usable', async () => {
  vi.mocked(appStoreApi.installation)
    .mockResolvedValueOnce({
      ...allowed,
      actions: { useInSessionAvailable: false, openAvailable: false },
      operation: { ...allowed.operation, phase: 'preparing' }
    })
    .mockResolvedValue({
      ...allowed,
      actions: { useInSessionAvailable: true, openAvailable: false },
      operation: { ...allowed.operation, phase: 'succeeded' }
    });
  mount();
  expect(
    await screen.findByRole('button', { name: '在会话中使用' }, { timeout: 2000 })
  ).toBeDefined();
  expect(appStoreApi.installation).toHaveBeenCalledTimes(2);
});
it('exposes a failed capacity read and retries it without navigating or using stale permissions', async () => {
  vi.mocked(appStoreApi.installation).mockRejectedValueOnce(new Error('操作状态读取失败'));
  mount();
  await screen.findByText('操作状态读取失败');
  expect(screen.queryByRole('button', { name: '打开' })).toBeNull();
  expect(screen.queryByRole('button', { name: '在会话中使用' })).toBeNull();
  expect(appStoreApi.sessionSelection).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await screen.findByRole('button', { name: '打开' });
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
});
it('shows pending operation lookup without enabling a command', async () => {
  vi.mocked(appStoreApi.installation).mockImplementation(() => new Promise(() => {}));
  mount();
  expect(
    within(screen.getByRole('region', { name: '打开应用' })).getByRole('status').textContent
  ).toBe('正在读取操作…');
  expect(screen.queryByRole('button', { name: '在会话中使用' })).toBeNull();
  expect(screen.queryByRole('button', { name: '打开' })).toBeNull();
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('opens only after the current installation explicitly permits the action', async () => {
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '打开' }));
  await waitFor(() =>
    expect(screen.getByLabelText('当前路径').textContent).toBe('/skills?installed=one')
  );
  expect(appStoreApi.open).toHaveBeenCalledWith('one');
});
it.each([undefined, { openAvailable: false }])(
  'does not infer open permission from ready when actions are %j',
  async (actions) => {
    vi.mocked(appStoreApi.installation).mockResolvedValue({ ...allowed, actions });
    mount();
    await waitFor(() => expect(appStoreApi.installation).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: '打开' })).toBeNull();
    expect(screen.queryByRole('button', { name: '在会话中使用' })).toBeNull();
    expect(appStoreApi.open).not.toHaveBeenCalled();
  }
);
it('blocks opening on a failed current read even when a previous result allowed it', async () => {
  const { client } = mount();
  await screen.findByRole('button', { name: '打开' });
  vi.mocked(appStoreApi.installation).mockRejectedValue(new Error('读取失败'));
  await client.invalidateQueries({ queryKey: ['app-store', 'owner', 'installation', 'one'] });
  await waitFor(() => expect(screen.queryByRole('button', { name: '打开' })).toBeNull());
  expect(appStoreApi.open).not.toHaveBeenCalled();
});
it('allows retry after an open failure without duplicate dispatch while pending', async () => {
  let reject!: (error: Error) => void;
  vi.mocked(appStoreApi.open).mockImplementationOnce(
    () =>
      new Promise((_resolve, no) => {
        reject = no;
      })
  );
  mount();
  const button = await screen.findByRole('button', { name: '打开' });
  fireEvent.click(button);
  fireEvent.click(button);
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(1));
  reject(new Error('宿主暂不可用'));
  await screen.findByText('宿主暂不可用');
  fireEvent.click(screen.getByRole('button', { name: '打开' }));
  await waitFor(() =>
    expect(screen.getByLabelText('当前路径').textContent).toBe('/skills?installed=one')
  );
});
it('ignores a previous instance response after selecting another installation', async () => {
  let resolve!: (value: { path: string }) => void;
  vi.mocked(appStoreApi.open).mockImplementationOnce(
    () =>
      new Promise((yes) => {
        resolve = yes;
      })
  );
  const view = mount();
  fireEvent.click(await screen.findByRole('button', { name: '打开' }));
  await waitFor(() => expect(appStoreApi.open).toHaveBeenCalledTimes(1));
  view.switchTo('two');
  await act(async () => resolve({ path: '/old-instance' }));
  await screen.findByRole('button', { name: '打开' });
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
  fireEvent.click(screen.getByRole('button', { name: '打开' }));
  await waitFor(() => expect(appStoreApi.open).toHaveBeenLastCalledWith('two'));
});
it.each([
  '//evil.example',
  'https://evil.example/path',
  '/\\evil.example',
  '/%5cevil.example',
  '/%2fevil.example',
  '/files\n',
  '/files/%0d',
  '/a/../b',
  'files',
  '/%zz'
])('rejects unsafe or noncanonical destination %s', (value) => {
  expect(safeAppStoreOpenPath(value, 'https://keeco.example')).toBeNull();
});
it('preserves a canonical internal path and its search/hash', () => {
  expect(safeAppStoreOpenPath('/files?type=document#recent', 'https://keeco.example')).toBe(
    '/files?type=document#recent'
  );
});

it('keeps the current page when the open command returns an unsafe path', async () => {
  vi.mocked(appStoreApi.open).mockResolvedValue({ path: '//external.example' });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '打开' }));
  await screen.findByText('应用返回了无效入口，请刷新后重试。');
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
});

it('hands the exact installed skill revision to a new session without losing its installation pin', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { openAvailable: true, useInSessionAvailable: true }
  });
  vi.mocked(appStoreApi.sessionSelection).mockResolvedValue({
    skills: [{ skillId: 'skill', revisionId: 'revision', storeInstallationId: 'one' }]
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await waitFor(() => expect(screen.getByLabelText('当前路径').textContent).toBe('/session'));
  expect(JSON.parse(screen.getByLabelText('导航状态').textContent!)).toEqual({
    launchSkills: [
      {
        skillId: 'skill',
        revisionId: 'revision',
        storeInstallationId: 'one',
        name: '资料整理'
      }
    ]
  });
  expect(appStoreApi.sessionSelection).toHaveBeenCalledWith('one', {
    maxSkills: 8,
    allowAgent: true
  });
  expect(appStoreApi.open).not.toHaveBeenCalled();
});
it('rejects a session selection bound to a different installation', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { openAvailable: false, useInSessionAvailable: true }
  });
  vi.mocked(appStoreApi.sessionSelection).mockResolvedValue({
    skills: [{ skillId: 'skill', revisionId: 'revision', storeInstallationId: 'another' }]
  });
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await screen.findByText('技能安装绑定已变化，请刷新后重试。');
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
});
it('keeps session selection failures recoverable and ignores duplicate actions', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { openAvailable: true, useInSessionAvailable: true }
  });
  let reject!: (error: Error) => void;
  vi.mocked(appStoreApi.sessionSelection)
    .mockImplementationOnce(
      () =>
        new Promise((_resolve, no) => {
          reject = no;
        })
    )
    .mockResolvedValueOnce({
      skills: [{ skillId: 'skill', revisionId: 'revision', storeInstallationId: 'one' }]
    });
  mount();
  const button = await screen.findByRole('button', { name: '在会话中使用' });
  fireEvent.click(button);
  fireEvent.click(button);
  fireEvent.click(screen.getByRole('button', { name: '打开' }));
  await waitFor(() => expect(appStoreApi.sessionSelection).toHaveBeenCalledTimes(1));
  expect(appStoreApi.open).not.toHaveBeenCalled();
  reject(new Error('安装已撤销'));
  await screen.findByText('安装已撤销');
  fireEvent.click(screen.getByRole('button', { name: '在会话中使用' }));
  await waitFor(() => expect(screen.getByLabelText('当前路径').textContent).toBe('/session'));
});
it('does not navigate for a session selection from a previous installation', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { openAvailable: false, useInSessionAvailable: true }
  });
  let resolve!: (value: {
    skills: { skillId: string; revisionId: string; storeInstallationId: string }[];
  }) => void;
  vi.mocked(appStoreApi.sessionSelection).mockImplementationOnce(
    () =>
      new Promise((yes) => {
        resolve = yes;
      })
  );
  const view = mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await waitFor(() => expect(appStoreApi.sessionSelection).toHaveBeenCalledTimes(1));
  view.switchTo('two');
  await act(async () =>
    resolve({ skills: [{ skillId: 'skill', revisionId: 'revision', storeInstallationId: 'one' }] })
  );
  await screen.findByRole('button', { name: '在会话中使用' });
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
});

it('does not carry a previous owner selection into the current owner session', async () => {
  vi.mocked(appStoreApi.installation).mockResolvedValue({
    ...allowed,
    actions: { openAvailable: false, useInSessionAvailable: true }
  });
  let resolve!: (value: {
    skills: { skillId: string; revisionId: string; storeInstallationId: string }[];
  }) => void;
  vi.mocked(appStoreApi.sessionSelection).mockImplementationOnce(
    () =>
      new Promise((yes) => {
        resolve = yes;
      })
  );
  const view = mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await waitFor(() => expect(appStoreApi.sessionSelection).toHaveBeenCalledTimes(1));
  view.switchOwner('another-owner');
  await act(async () =>
    resolve({ skills: [{ skillId: 'skill', revisionId: 'revision', storeInstallationId: 'one' }] })
  );
  await screen.findByRole('button', { name: '在会话中使用' });
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
  expect(JSON.parse(screen.getByLabelText('导航状态').textContent!)).toBeNull();
});

it.each(
  (['open', 'session'] as const).flatMap((command) =>
    (
      [
        'read-error',
        'actions-closed',
        'control-revision',
        'effective-revision',
        'uninstalled',
        'disabled',
        'refreshing'
      ] as const
    ).map((change) => ({ command, change }))
  )
)(
  'does not hand off a pending $command response after installation $change',
  async ({ command, change }) => {
    const before = { ...allowed, actions: { openAvailable: true, useInSessionAvailable: true } };
    vi.mocked(appStoreApi.installation).mockResolvedValue(before);
    let finish!: () => void;
    if (command === 'open')
      vi.mocked(appStoreApi.open).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () => resolve({ path: '/stale-target' });
          })
      );
    else
      vi.mocked(appStoreApi.sessionSelection).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = () =>
              resolve({
                skills: [{ skillId: 'skill', revisionId: 'revision', storeInstallationId: 'one' }]
              });
          })
      );
    const { client } = mount();
    fireEvent.click(
      await screen.findByRole('button', { name: command === 'open' ? '打开' : '在会话中使用' })
    );
    await waitFor(() =>
      expect(
        command === 'open' ? appStoreApi.open : appStoreApi.sessionSelection
      ).toHaveBeenCalledTimes(1)
    );
    const queryKey = [
      'app-store',
      'owner',
      'installation',
      'one',
      { maxSkills: 8, allowAgent: true }
    ];
    await act(async () => {
      if (change === 'read-error') {
        vi.mocked(appStoreApi.installation).mockRejectedValue(new Error('安装信息读取失败'));
        await client.invalidateQueries({ queryKey });
      } else if (change === 'refreshing') {
        vi.mocked(appStoreApi.installation).mockImplementation(() => new Promise(() => {}));
        void client.invalidateQueries({ queryKey });
      } else
        client.setQueryData(queryKey, {
          ...before,
          ...(change === 'actions-closed'
            ? { actions: { openAvailable: false, useInSessionAvailable: false } }
            : {}),
          installation: {
            ...before.installation,
            ...(change === 'control-revision' ? { controlRevision: 4 } : {}),
            ...(change === 'effective-revision' ? { effectiveRevisionId: 'effective-two' } : {}),
            ...(change === 'uninstalled' ? { realizationState: 'uninstalled' } : {}),
            ...(change === 'disabled' ? { desiredState: 'disabled' } : {})
          }
        });
    });
    await act(async () => finish());
    expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
    expect(JSON.parse(screen.getByLabelText('导航状态').textContent!)).toBeNull();
  }
);

it('allows a new explicit session handoff after discarding a stale response and preserves all three binding IDs', async () => {
  const before = { ...allowed, actions: { openAvailable: false, useInSessionAvailable: true } };
  vi.mocked(appStoreApi.installation).mockResolvedValue(before);
  let finish!: () => void;
  vi.mocked(appStoreApi.sessionSelection)
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () =>
            resolve({
              skills: [
                { skillId: 'old-skill', revisionId: 'old-revision', storeInstallationId: 'one' }
              ]
            });
        })
    )
    .mockResolvedValueOnce({
      skills: [{ skillId: 'new-skill', revisionId: 'new-revision', storeInstallationId: 'one' }]
    });
  const { client } = mount();
  fireEvent.click(await screen.findByRole('button', { name: '在会话中使用' }));
  await waitFor(() => expect(appStoreApi.sessionSelection).toHaveBeenCalledTimes(1));
  await act(async () => {
    client.setQueryData(
      ['app-store', 'owner', 'installation', 'one', { maxSkills: 8, allowAgent: true }],
      {
        ...before,
        installation: { ...before.installation, controlRevision: 4 }
      }
    );
    finish();
  });
  await screen.findByText('安装状态已变化，请重新选择操作。');
  expect(screen.getByLabelText('当前路径').textContent).toBe('/market?item=item');
  const retry = screen.getByRole('button', { name: '在会话中使用' });
  await waitFor(() => expect((retry as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(retry);
  await waitFor(() => expect(screen.getByLabelText('当前路径').textContent).toBe('/session'));
  expect(JSON.parse(screen.getByLabelText('导航状态').textContent!)).toEqual({
    launchSkills: [
      {
        skillId: 'new-skill',
        revisionId: 'new-revision',
        storeInstallationId: 'one',
        name: '资料整理'
      }
    ]
  });
});
