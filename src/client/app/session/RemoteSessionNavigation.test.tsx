import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { RemoteSessionNavigation } from './RemoteSessionNavigation';
import type { RemoteSessionGroup } from './useRemoteSessionGroups';

const state = vi.hoisted(() => ({
  enabled: true,
  isError: false,
  isPending: false,
  isFetching: false,
  refetch: vi.fn(),
  data: { groups: [] as RemoteSessionGroup[] }
}));
vi.mock('./useRemoteSessionGroups', () => ({ useRemoteSessionGroups: () => state }));
afterEach(cleanup);
beforeEach(() => {
  Object.assign(state, { enabled: true, isError: false, isPending: false, isFetching: false });
  state.refetch.mockReset();
  state.data.groups = [
    { deviceId: 'remote', pairingId: 'pair', label: '我的电脑', state: 'unavailable', sessions: [] }
  ];
});
function Location() {
  return <output data-testid="location">{useLocation().pathname}</output>;
}
function setup(beforeNavigate?: () => boolean) {
  return render(
    <MemoryRouter>
      <Location />
      <RemoteSessionNavigation refresh={0} beforeNavigate={beforeNavigate} />
    </MemoryRouter>
  );
}

it('identifies remote scope, keeps recovery separate from collapse and disables duplicate refresh', () => {
  const view = setup();
  const group = screen.getByRole('region', { name: '远端设备：我的电脑' });
  expect(within(group).getByText('远端会话暂不可用')).toBeTruthy();
  fireEvent.click(within(group).getByRole('button', { name: '远端设备：我的电脑' }));
  fireEvent.click(within(group).getByRole('button', { name: '刷新' }));
  expect(state.refetch).toHaveBeenCalledTimes(1);
  state.isFetching = true;
  view.rerender(
    <MemoryRouter>
      <RemoteSessionNavigation refresh={0} />
    </MemoryRouter>
  );
  expect(screen.getByRole('button', { name: '正在刷新…' }).hasAttribute('disabled')).toBe(true);
  state.isFetching = false;
  state.data.groups[0]!.state = 'available';
  view.rerender(
    <MemoryRouter>
      <RemoteSessionNavigation refresh={0} />
    </MemoryRouter>
  );
  expect(screen.queryByText('远端会话暂不可用')).toBeNull();
});

it('retains the navigation guard when opening device management', () => {
  const guard = vi.fn(() => false);
  setup(guard);
  fireEvent.click(screen.getByRole('link', { name: '设备管理' }));
  expect(guard).toHaveBeenCalledOnce();
  expect(screen.getByTestId('location').textContent).toBe('/');
  guard.mockReturnValue(true);
  fireEvent.click(screen.getByRole('link', { name: '设备管理' }));
  expect(screen.getByTestId('location').textContent).toBe('/profile/devices');
});

it('announces directory failure without dropping already visible device groups', () => {
  state.isError = true;
  setup();
  const warning = screen.getByRole('alert');
  expect(within(warning).getByText('远端会话读取失败')).toBeTruthy();
  fireEvent.click(within(warning).getByRole('button', { name: '重试' }));
  expect(state.refetch).toHaveBeenCalledOnce();
  expect(screen.getByRole('region', { name: '远端设备：我的电脑' })).toBeTruthy();
});
