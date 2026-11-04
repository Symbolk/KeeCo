import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkspaceSearch } from './WorkspaceSearch';
import { applicationCatalog } from '../../shared/applications/catalog';
const api = vi.hoisted(() => ({
  query: vi.fn(),
  user: {
    id: 'owner',
    tenantId: 'personal',
    roles: [] as string[],
    productSurface: 'application' as 'application' | 'web'
  }
}));
vi.mock('@keeco/shared/api', () => ({ apiCommand: api.query }));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: api.user }) }));
vi.mock('../../shared/auth/useManagementScopes', () => ({
  useManagementScopes: () => ({ scopes: [{ tenantId: 'enterprise', roles: api.user.roles }] })
}));
const first = {
  id: '01a12573-73a9-759e-8dfd-1510ea567fd3',
  kind: 'session',
  category: 'sessions',
  title: '发布计划',
  location: '产品发布',
  href: '/session/01a12573-73a9-759e-8dfd-1510ea567fd3',
  excerpt: '',
  updatedAt: '',
  matchedField: 'title'
};
const second = {
  ...first,
  id: '01a12573-73a9-759e-8dfd-1510ea567fd4',
  title: '发布复盘',
  href: '/session/01a12573-73a9-759e-8dfd-1510ea567fd4'
};
function Location() {
  return <output aria-label="当前路径">{useLocation().pathname}</output>;
}
function show(props: Partial<Parameters<typeof WorkspaceSearch>[0]> = {}) {
  const close = vi.fn();
  const view = render(
    <MemoryRouter>
      <WorkspaceSearch open signedIn onClose={close} onLogin={vi.fn()} {...props} />
      <Location />
    </MemoryRouter>
  );
  return { ...view, close };
}
const input = () => screen.getByRole('combobox', { name: '搜索工作空间内容' });
const results = () => within(screen.getByRole('listbox', { name: '搜索结果' }));
beforeEach(() => {
  api.query.mockResolvedValue({ items: [first, second], unavailable: [], hasMore: false });
});
afterEach(() => {
  cleanup();
  api.user.roles = [];
  api.user.productSurface = 'application';
  vi.resetAllMocks();
});
it.each(['application', 'web'] as const)(
  'only lists management search entries on Web (%s)',
  (productSurface) => {
    api.user.roles = ['system_admin'];
    api.user.productSurface = productSurface;
    show();
    fireEvent.change(input(), { target: { value: '模型与供应商' } });
    expect(Boolean(results().queryByRole('option', { name: /模型与供应商/ }))).toBe(
      productSurface === 'web'
    );
  }
);
it('shows recent conversations with project context and opens the keyboard selection', async () => {
  const { close } = show();
  await results().findByRole('option', { name: /发布计划/ });
  expect(api.query.mock.calls[0]?.[1]).toEqual({
    query: '',
    category: 'sessions',
    offset: 0,
    language: 'zh'
  });
  expect(results().getAllByText('产品发布')).toHaveLength(2);
  fireEvent.keyDown(input(), { key: 'ArrowDown' });
  expect(
    results()
      .getByRole('option', { name: /发布复盘/ })
      .getAttribute('aria-selected')
  ).toBe('true');
  fireEvent.keyDown(input(), { key: 'Enter' });
  expect(screen.getByLabelText('当前路径').textContent).toBe(second.href);
  expect(close).toHaveBeenCalledOnce();
});
it('ignores Enter during Chinese composition and supports direct result shortcuts', async () => {
  const { close } = show({ initialCategory: 'sessions' });
  await results().findByRole('option', { name: /发布计划/ });
  expect(screen.queryByRole('tablist', { name: '搜索范围' })).toBeNull();
  expect(screen.queryByRole('button', { name: '搜索文件' })).toBeNull();
  fireEvent.keyDown(input(), { key: 'Enter', isComposing: true });
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(input(), { key: '2', ctrlKey: true });
  expect(screen.getByLabelText('当前路径').textContent).toBe(second.href);
});
it('uses the backend for the selected scope, appends pages and rejects stale responses', async () => {
  let resolveOld!: (value: unknown) => void;
  api.query.mockImplementation((_path, body) =>
    body.query === '旧'
      ? new Promise((resolve) => {
          resolveOld = resolve;
        })
      : Promise.resolve({
          items: body.offset ? [second] : [first],
          unavailable: [],
          hasMore: !body.offset
        })
  );
  show({ initialCategory: 'sessions' });
  await results().findByRole('option', { name: /发布计划/ });
  fireEvent.click(screen.getByRole('button', { name: '加载更多结果' }));
  await results().findByRole('option', { name: /发布复盘/ });
  expect(api.query.mock.calls.at(-1)?.[1].offset).toBe(20);
  fireEvent.change(input(), { target: { value: '旧' } });
  await waitFor(() => expect(resolveOld).toBeDefined());
  const oldSignal = api.query.mock.calls.at(-1)?.[2].signal as AbortSignal;
  fireEvent.change(input(), { target: { value: '新' } });
  await results().findByRole('option', { name: /发布计划/ });
  expect(oldSignal.aborted).toBe(true);
  expect(api.query.mock.calls.at(-1)?.[1].category).toBe('sessions');
  resolveOld({ items: [second], unavailable: [], hasMore: false });
  await waitFor(() => expect(results().queryByRole('option', { name: /发布复盘/ })).toBeNull());
});
it('keeps the dialog open when the existing draft navigation guard blocks a result', async () => {
  const guard = vi.fn(() => false);
  const { close } = show({ beforeNavigate: guard });
  fireEvent.click(await results().findByRole('option', { name: /发布计划/ }));
  expect(guard).toHaveBeenCalledOnce();
  expect(close).not.toHaveBeenCalled();
  expect(screen.getByLabelText('当前路径').textContent).toBe('/');
});
it('retries failed requests without presenting failure as an empty result', async () => {
  api.query.mockRejectedValueOnce(new Error('offline'));
  show();
  await screen.findByRole('alert');
  expect(screen.queryByText('暂无最近记录')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重试' }));
  await results().findByRole('option', { name: /发布计划/ });
});
it('switches search scope through category tabs and respects the search length limit', async () => {
  show();
  fireEvent.click(screen.getByRole('tab', { name: applicationCatalog.files.name }));
  await waitFor(() => expect(api.query.mock.calls.at(-1)?.[1].category).toBe('files'));
  expect(input().getAttribute('maxlength')).toBe('120');
  fireEvent.click(screen.getByRole('tab', { name: '知识库' }));
  await waitFor(() => expect(api.query.mock.calls.at(-1)?.[1].category).toBe('knowledge'));
  expect(document.activeElement).toBe(input());
});
it('searches inline while keeping the empty home navigation and respecting the guard', async () => {
  const guard = vi.fn(() => false);
  show({
    inline: true,
    initialCategory: 'sessions',
    emptyContent: <p>首页项目</p>,
    beforeNavigate: guard
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.getByText('首页项目')).toBeTruthy();
  expect(api.query).not.toHaveBeenCalled();
  fireEvent.change(input(), { target: { value: '发布' } });
  fireEvent.click(await screen.findByRole('option', { name: /发布计划/ }));
  expect(guard).toHaveBeenCalledOnce();
  expect(screen.getByLabelText('当前路径').textContent).toBe('/');
  fireEvent.change(input(), { target: { value: '' } });
  expect(screen.getByText('首页项目')).toBeTruthy();
});
