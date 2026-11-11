import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { App } from '@keeco/components/basic';
import type { AuthUser } from '../../shared/auth/AuthContext';
import { apiRequest } from '../../shared/api/client';
import { WorkspaceAccountMenu } from './WorkspaceAccountMenu';

const state = vi.hoisted(() => ({
  user: null as AuthUser | null,
  logout: vi.fn(),
  login: vi.fn()
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ user: state.user, status: 'authenticated', logout: state.logout })
}));
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return { ...actual, useAuthChallenge: () => ({ requestLogin: state.login }) };
});

vi.mock('../../shared/api/client', () => ({ apiRequest: vi.fn() }));
vi.mock('@keeco/shared/hooks', () => ({ useAppNotifications: () => ({ data: { data: [] } }) }));
vi.mock('../../shared/host/useHostFeature', () => ({ useHostFeature: () => true }));
function Location() {
  const location = useLocation();
  return (
    <output aria-label="当前位置" data-return={location.state?.settingsReturnTo}>
      {location.pathname}
    </output>
  );
}
function show(beforeNavigate?: () => boolean) {
  render(
    <MemoryRouter initialEntries={['/files?q=doc']}>
      <App>
        <WorkspaceAccountMenu beforeNavigate={beforeNavigate} />
        <Location />
      </App>
    </MemoryRouter>
  );
}
beforeEach(() => {
  state.user = {
    kind: 'local-owner',
    ownerId: 'owner-from-host',
    deviceId: 'device-from-host',
    deviceName: '我的电脑',
    id: 'internal-user',
    tenantId: 'local-scope',
    name: '',
    email: '',
    roles: []
  };
  vi.mocked(apiRequest).mockReset().mockResolvedValue({ scopes: [] });
  state.logout.mockReset();
  state.login.mockReset();
});
it('offers device and connection entry points without an account or logout action', async () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: '应用菜单' }));
  await screen.findByRole('menu', { name: '应用菜单' });
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
    '我的电脑',
    '设置',
    '连接',
    '通知',
    '帮助'
  ]);
  expect(screen.queryByText('退出登录')).toBeNull();
  expect(screen.queryByText('default')).toBeNull();
  expect(screen.getByRole('menuitem', { name: '我的电脑' }).getAttribute('href')).toBe(
    '/profile/devices'
  );
  fireEvent.click(screen.getByRole('menuitem', { name: '连接' }));
  expect(screen.getByLabelText('当前位置').textContent).toBe('/profile/connections');
  expect(state.logout).not.toHaveBeenCalled();
  expect(state.login).not.toHaveBeenCalled();
});
it('opens both management entries for the server-authorized local owner without cloud login', async () => {
  state.user = {
    ...state.user!,
    productSurface: 'application',
    managementAvailable: true,
    roles: ['system_admin']
  };
  vi.mocked(apiRequest).mockResolvedValue({
    scopes: [
      { tenantId: 'local-scope', userId: 'internal-user', roles: ['tenant_admin'] },
      { tenantId: '', userId: 'internal-user', roles: ['system_admin'] }
    ]
  });
  show();
  fireEvent.click(screen.getByRole('button', { name: '应用菜单' }));
  expect((await screen.findByRole('menuitem', { name: '控制台' })).getAttribute('href')).toBe(
    '/console'
  );
  expect(screen.getByRole('menuitem', { name: '平台管理' }).getAttribute('href')).toBe('/platform');
  expect(screen.queryByText('登录 KeeCo')).toBeNull();
  expect(screen.queryByText('退出登录')).toBeNull();
});
it('supports keyboard traversal and restores focus on Escape', async () => {
  show();
  const trigger = screen.getByRole('button', { name: '应用菜单' });
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: '我的电脑' }))
  );
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: '设置' }));
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  expect(document.activeElement).toBe(trigger);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
});
it('retains Web account identity and explicit logout confirmation', async () => {
  state.user = {
    kind: 'account',
    accountId: 'cloud-account',
    id: 'cloud-user',
    name: '小林',
    email: 'lin@example.test',
    roles: []
  };
  show();
  fireEvent.click(screen.getByRole('button', { name: '账户菜单' }));
  await screen.findByRole('menu', { name: '账户菜单' });
  expect(screen.getByRole('menuitem', { name: /小林/ }).getAttribute('href')).toBe('/profile');
  fireEvent.click(screen.getByRole('menuitem', { name: '退出登录' }));
  expect(await screen.findByText('确定退出当前账号？')).toBeTruthy();
  expect(state.logout).not.toHaveBeenCalled();
});

it.each([
  { scopes: [{ tenantId: '', roles: ['system_admin'] }], platform: true, console: false },
  { scopes: [{ tenantId: 'enterprise', roles: ['tenant_admin'] }], platform: false, console: true },
  {
    scopes: [
      { tenantId: '', roles: ['system_admin'] },
      { tenantId: 'enterprise', roles: ['tenant_admin'] }
    ],
    platform: true,
    console: true
  },
  { scopes: [], platform: false, console: false }
])(
  'exposes only live authorized management entries: $platform / $console',
  async ({ scopes, platform, console: consoleAccess }) => {
    state.user = {
      kind: 'account',
      accountId: 'account',
      id: 'user',
      name: '小林',
      email: '',
      roles: ['system_admin'],
      productSurface: 'web'
    };
    vi.mocked(apiRequest).mockResolvedValue({ scopes });
    show();
    fireEvent.click(screen.getByRole('button', { name: '账户菜单' }));
    await waitFor(() => expect(screen.queryByText('读取管理权限')).toBeNull());
    expect(Boolean(screen.queryByRole('menuitem', { name: '平台管理' }))).toBe(platform);
    expect(Boolean(screen.queryByRole('menuitem', { name: '控制台' }))).toBe(consoleAccess);
    if (platform || consoleAccess) {
      fireEvent.click(screen.getByRole('menuitem', { name: platform ? '平台管理' : '控制台' }));
      expect(screen.getByLabelText('当前位置').textContent).toBe(
        platform ? '/platform' : '/console'
      );
      expect(screen.getByRole('button', { name: '账户菜单' }).getAttribute('aria-expanded')).toBe(
        'false'
      );
    }
  }
);
it('recovers a failed management lookup without granting access from account roles', async () => {
  state.user = {
    kind: 'account',
    accountId: 'account',
    id: 'user',
    name: '小林',
    email: '',
    roles: ['system_admin'],
    productSurface: 'web'
  };
  vi.mocked(apiRequest)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValue({ scopes: [{ tenantId: '', roles: ['system_admin'] }] });
  show();
  fireEvent.click(screen.getByRole('button', { name: '账户菜单' }));
  const retry = await screen.findByRole('menuitem', { name: '重新读取管理权限' });
  expect(screen.queryByRole('menuitem', { name: '平台管理' })).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByRole('menuitem', { name: '平台管理' })).toBeTruthy();
});

it('keeps a refused navigation in place and preserves the file location when settings opens', async () => {
  const guard = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
  show(guard);
  fireEvent.click(screen.getByRole('button', { name: '应用菜单' }));
  const settings = await screen.findByRole('menuitem', { name: '设置' });
  fireEvent.click(settings);
  expect(screen.getByLabelText('当前位置').textContent).toBe('/files');
  fireEvent.click(settings);
  expect(screen.getByLabelText('当前位置').textContent).toBe('/settings');
  expect(screen.getByLabelText('当前位置').getAttribute('data-return')).toBe('/files?q=doc');
});
