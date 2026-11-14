import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AppStoreManagement } from './AppStoreManagement';
import { ApiError } from '@keeco/shared/api/errors';
import { AuthContext, type AuthContextValue, type AuthUser } from '@keeco/shared/auth/AuthContext';
import {
  pluginResourceManagementApi,
  type ExternalPublication
} from '@keeco/shared/api/pluginResourceManagement';
vi.mock('@keeco/shared/api/pluginResourceManagement', () => ({
  pluginResourceManagementApi: {
    targets: vi.fn(),
    activateTarget: vi.fn(),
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
const candidate = {
  tenantId: 'enterprise-a',
  userId: 'member-a',
  name: '企业甲',
  roles: ['member']
};
const web = {
  kind: 'account',
  accountId: 'account-a',
  productSurface: 'web',
  id: 'owner',
  name: '',
  email: '',
  roles: []
} as AuthUser;
function mount(user = web) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (current: AuthUser) => (
    <AuthContext.Provider value={{ user: current, status: 'authenticated' } as AuthContextValue}>
      <QueryClientProvider client={client}>
        <AppStoreManagement queryScope={['app-store', current.accountId ?? 'local']} />
      </QueryClientProvider>
    </AuthContext.Provider>
  );
  const view = render(tree(user));
  return { ...view, changeUser: (current: AuthUser) => view.rerender(tree(current)) };
}
async function selectEnterprise() {
  fireEvent.mouseDown(await screen.findByRole('combobox', { name: '管理对象' }));
  fireEvent.click(await screen.findByText('企业甲'));
}
it('isolates a pending personal publication page when switching to enterprise management', async () => {
  const job = (id: string) =>
    ({
      id,
      status: 'blocked',
      revokedAt: null,
      components: [{ entryPath: `${id}/SKILL.md` }]
    }) as ExternalPublication;
  let resolve!: (value: ExternalPublication[]) => void;
  let oldSignal: AbortSignal | undefined;
  vi.mocked(pluginResourceManagementApi.publications).mockImplementation(
    (signal, enterprise, page) => {
      if (enterprise) return Promise.resolve([job('enterprise-record')]);
      if (!page?.after)
        return Promise.resolve(Array.from({ length: 100 }, (_, i) => job(`personal-${i}`)));
      oldSignal = signal;
      return new Promise((done) => {
        resolve = done;
      });
    }
  );
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: '加载更多' }));
  await selectEnterprise();
  await screen.findByText('暂无可管理条目');
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  await screen.findByRole('button', { name: 'enterprise-record/SKILL.md' });
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => resolve([job('late-personal')]));
  expect(screen.queryByRole('button', { name: 'late-personal/SKILL.md' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'personal-0/SKILL.md' })).toBeNull();
  expect(pluginResourceManagementApi.publications).toHaveBeenLastCalledWith(
    expect.anything(),
    'enterprise-a',
    { after: undefined }
  );
});
beforeEach(() => {
  vi.mocked(pluginResourceManagementApi.targets).mockResolvedValue({
    scopes: [candidate],
    active: null
  });
  vi.mocked(pluginResourceManagementApi.activateTarget).mockResolvedValue({ active: candidate });
  vi.mocked(pluginResourceManagementApi.items).mockResolvedValue([]);
  vi.mocked(pluginResourceManagementApi.publications).mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
it('loads Web candidates read-only, preserves personal default, and verifies a selected enterprise without role guesses', async () => {
  mount();
  await screen.findByRole('combobox', { name: '管理对象' });
  expect(pluginResourceManagementApi.activateTarget).not.toHaveBeenCalled();
  await selectEnterprise();
  await waitFor(() =>
    expect(pluginResourceManagementApi.activateTarget).toHaveBeenCalledWith('enterprise-a')
  );
  await waitFor(() =>
    expect(pluginResourceManagementApi.items).toHaveBeenCalledWith(
      expect.anything(),
      'enterprise-a'
    )
  );
  expect(await screen.findByText('暂无可管理条目')).toBeTruthy();
});
it('does not load or show enterprise targets for local owners', async () => {
  mount({ ...web, kind: 'local-owner', ownerId: 'local', accountId: undefined });
  await screen.findByText('暂无可管理条目');
  expect(pluginResourceManagementApi.targets).not.toHaveBeenCalled();
  expect(screen.queryByRole('combobox', { name: '管理对象' })).toBeNull();
});
it('retains a denied target with recovery and never presents denial as an empty list', async () => {
  vi.mocked(pluginResourceManagementApi.items).mockImplementation(async (_signal, target) => {
    if (target) throw new ApiError(403, 'Forbidden');
    return [];
  });
  mount();
  await selectEnterprise();
  await screen.findByText('此企业的应用管理访问被拒绝，请确认权限后重试。');
  expect(screen.queryByText('暂无可管理条目')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新验证管理权限' }));
  await waitFor(() => expect(pluginResourceManagementApi.activateTarget).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole('button', { name: '返回个人管理' }));
  await screen.findByText('暂无可管理条目');
});
it('rejects mismatched active scope and suppresses a previous account activation result', async () => {
  vi.mocked(pluginResourceManagementApi.activateTarget).mockResolvedValueOnce({
    active: { ...candidate, tenantId: 'wrong' }
  });
  const view = mount();
  await selectEnterprise();
  await screen.findByText('管理授权与所选企业不匹配，请重新验证。');
  let resolve!: (value: { active: typeof candidate }) => void;
  vi.mocked(pluginResourceManagementApi.activateTarget).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  fireEvent.click(screen.getByRole('button', { name: '重新验证管理权限' }));
  view.changeUser({ ...web, accountId: 'account-b' });
  await act(async () => resolve({ active: candidate }));
  expect(
    vi
      .mocked(pluginResourceManagementApi.items)
      .mock.calls.some((call) => call[1] === 'enterprise-a')
  ).toBe(false);
});
it('requires an explicit discard before switching away from an upload draft', async () => {
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: '上传来源' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '未提交技能' } });
  await selectEnterprise();
  expect(await screen.findByRole('dialog')).toBeTruthy();
  expect(pluginResourceManagementApi.activateTarget).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
  expect((screen.getByLabelText('名称') as HTMLInputElement).value).toBe('未提交技能');
  await selectEnterprise();
  fireEvent.click(screen.getByRole('button', { name: '放弃并切换' }));
  await waitFor(() => expect(pluginResourceManagementApi.activateTarget).toHaveBeenCalledTimes(1));
});
it('guards duplicate activation and retains the upload draft through expired-credential recovery', async () => {
  mount();
  await selectEnterprise();
  await screen.findByText('暂无可管理条目');
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: '上传来源' }));
  fireEvent.change(screen.getByLabelText('名称'), { target: { value: '企业草稿' } });
  act(() => window.dispatchEvent(new Event('keeco:management-session-expired')));
  expect(screen.queryByRole('textbox', { name: '名称' })).toBeNull();
  let resolve!: (value: { active: typeof candidate }) => void;
  vi.mocked(pluginResourceManagementApi.activateTarget).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  const retry = screen.getByRole('button', { name: '重新验证管理权限' });
  fireEvent.click(retry);
  fireEvent.click(retry);
  expect(pluginResourceManagementApi.activateTarget).toHaveBeenCalledTimes(2);
  await act(async () => resolve({ active: candidate }));
  expect(((await screen.findByRole('textbox', { name: '名称' })) as HTMLInputElement).value).toBe(
    '企业草稿'
  );
});
it('does not let an old upload completion navigate the new target after confirmed discard', async () => {
  let resolve!: (value: ExternalPublication) => void;
  vi.mocked(pluginResourceManagementApi.submitPublication).mockImplementation(
    () =>
      new Promise((r) => {
        resolve = r;
      })
  );
  mount();
  fireEvent.click(screen.getByRole('tab', { name: '发布与扫描' }));
  fireEvent.click(await screen.findByRole('button', { name: '上传来源' }));
  const file = new File(['# Skill'], 'SKILL.md');
  fireEvent.change(screen.getByLabelText('文件', { selector: 'input' }), {
    target: { files: [file] }
  });
  fireEvent.change(screen.getByLabelText('文件路径 1'), {
    target: { value: 'skills/test/SKILL.md' }
  });
  for (const [label, value] of [
    ['入口路径', 'skills/test/SKILL.md'],
    ['名称', '技能'],
    ['版本', '1.0'],
    ['发布者', '作者']
  ])
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: '上传并扫描' }));
  await waitFor(() =>
    expect(pluginResourceManagementApi.submitPublication).toHaveBeenCalledTimes(1)
  );
  await selectEnterprise();
  fireEvent.click(screen.getByRole('button', { name: '放弃并切换' }));
  await screen.findByText('暂无可管理条目');
  await act(async () => resolve({ id: 'old-personal-publication' } as ExternalPublication));
  expect(pluginResourceManagementApi.publication).not.toHaveBeenCalled();
});
