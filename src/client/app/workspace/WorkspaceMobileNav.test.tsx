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
  status: 'authenticated'
}));
vi.mock('../../shared/api/mobileNativeTransport', () => ({
  hasMobileNativeCarrier: () => state.native
}));
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: state.status }),
  useAuthChallenge: () => ({ requestLogin: state.login })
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
});
it('keeps native navigation limited to usable mobile destinations', () => {
  state.native = true;
  show();
  expect(screen.getByRole('link', { name: '会话' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '设置' })).toBeTruthy();
  for (const name of ['资料', '记忆', '自动化', '应用商店', '考拉']) {
    expect(screen.queryByRole('link', { name })).toBeNull();
  }
});
it('offers concise navigation with settings and new conversation, without a drawer', () => {
  show();
  expect(screen.getByRole('link', { name: '设置' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '新会话' }).getAttribute('href')).toBe('/');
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
it('opens skills directly when the retained market surface belongs to plugins', () => {
  show();
  fireEvent.click(screen.getByRole('link', { name: '技能' }));
  expect(state.activate).not.toHaveBeenCalled();
  expect(screen.getByLabelText('地址').textContent).toBe('/market/skills');
});

it('restores the matching plugin surface through the host', () => {
  show();
  fireEvent.click(screen.getByRole('link', { name: '插件' }));
  expect(state.activate).toHaveBeenCalledWith('market', '/market/plugins');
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
