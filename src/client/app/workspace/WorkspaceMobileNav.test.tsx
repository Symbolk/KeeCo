import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { WorkspaceMobileNav } from './WorkspaceMobileNav';
const state = vi.hoisted(() => ({
  activate: vi.fn(),
  toggle: vi.fn(),
  guard: vi.fn(() => true),
  login: vi.fn(),
  native: false,
  user: null as { productSurface: 'web' } | null,
  status: 'authenticated'
}));
vi.mock('../../shared/api/mobileNativeTransport', () => ({
  hasMobileNativeCarrier: () => state.native
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: state.status, user: state.user })
}));
vi.mock('@keeco/shared/auth/authChallengeContext', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@keeco/shared/auth/authChallengeContext')>();
  return { ...actual, useAuthChallenge: () => ({ requestLogin: state.login }) };
});

vi.mock('./WorkspaceAccountMenu', () => ({
  WorkspaceAccountMenu: () => <button>账户菜单</button>
}));
vi.mock('../session/SessionLayout', () => ({
  useSharedSessionLayout: () => ({ toggleHistory: state.toggle, beforeNavigate: state.guard })
}));
function Location() {
  return <output aria-label="地址">{useLocation().pathname}</output>;
}
function show() {
  return render(
    <MemoryRouter initialEntries={['/files']}>
      <WorkspaceMobileNav
        surfaces={[
          {
            id: 'market',
            location: {
              pathname: '/market/plugins',
              search: '?keyword=retained',
              hash: '',
              state: null,
              key: 'market'
            }
          },
          {
            id: 'session',
            location: {
              pathname: '/session/retained',
              search: '',
              hash: '',
              state: null,
              key: 'retained'
            }
          }
        ]}
        activateApplication={state.activate}
      />
      <Location />
    </MemoryRouter>
  );
}
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  state.guard.mockReturnValue(true);
  state.status = 'authenticated';
  state.native = false;
  state.user = null;
});
it('keeps the account and management menu reachable in narrow Web navigation', () => {
  state.user = { productSurface: 'web' };
  show();
  expect(screen.getByRole('button', { name: '账户菜单' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '设置' })).toBeNull();
});
it('keeps native navigation aligned with the shared application groups', () => {
  state.native = true;
  show();
  expect(screen.getByRole('link', { name: '会话' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '设置' })).toBeTruthy();
  for (const name of ['资料', '能力', '自动化']) {
    expect(screen.getAllByRole('link', { name })).toHaveLength(1);
  }
  for (const name of ['应用商店', '考拉', '授权']) {
    expect(screen.queryByRole('link', { name })).toBeNull();
  }
});
it('offers concise navigation with settings and new conversation, without a drawer', () => {
  show();
  expect(screen.getByRole('link', { name: '设置' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '新会话' }).getAttribute('href')).toBe('/');
  expect(document.querySelector('a[href="/session/companion"]')).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('模型')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '收起导航' }));
  expect(state.toggle).toHaveBeenCalledOnce();
});
it('restores the retained session through the existing host authority', () => {
  show();
  fireEvent.click(screen.getByRole('link', { name: '会话' }));
  expect(state.activate).toHaveBeenCalledWith('session', '/');
});
it('honors a refused draft guard', () => {
  state.guard.mockReturnValue(false);
  show();
  fireEvent.click(screen.getByRole('link', { name: '会话' }));
  expect(state.activate).not.toHaveBeenCalled();
  expect(screen.getByLabelText('地址').textContent).toBe('/files');
});
it('opens the requested destination when no matching surface is retained', () => {
  show();
  fireEvent.click(screen.getByRole('link', { name: '自动化' }));
  expect(state.activate).not.toHaveBeenCalled();
  expect(screen.getByLabelText('地址').textContent).toBe('/automations');
});

it('restores the matching plugin surface through the host', () => {
  show();
  fireEvent.click(screen.getByRole('link', { name: '能力' }));
  expect(state.activate).toHaveBeenCalledWith('market', '/market/protocols');
});
it('opens settings directly and gives guests the real login action', () => {
  show();
  fireEvent.click(screen.getByRole('link', { name: '设置' }));
  expect(screen.getByLabelText('地址').textContent).toBe('/settings');
  cleanup();
  state.status = 'anonymous';
  show();
  fireEvent.click(screen.getByRole('button', { name: '登录' }));
  expect(state.login).toHaveBeenCalledWith('manual');
});

it('protects the current draft when starting a new conversation', () => {
  state.guard.mockReturnValue(false);
  show();
  fireEvent.click(screen.getByRole('link', { name: '新会话' }));
  expect(screen.getByLabelText('地址').textContent).toBe('/files');
});
