import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { MobileHomeDevices } from './MobileHomeDevices';
import { MobileDeviceSessions } from './MobileDeviceSessions';
const state = vi.hoisted(() => ({
  enabled: true,
  isLoading: false,
  isError: false,
  refetch: vi.fn(),
  data: {
    groups: [] as Array<{
      deviceId: string;
      pairingId: string;
      label: string;
      state: string;
      sessions: { id: string; title: string; grantId: string; actions: string[] }[];
    }>
  }
}));
vi.mock('../session/useRemoteSessionGroups', () => ({ useRemoteSessionGroups: () => state }));
vi.mock('../session/SessionLayout', () => ({ useSharedSessionLayout: () => undefined }));
afterEach(() => {
  cleanup();
  state.data.groups = [];
  state.isError = false;
  vi.clearAllMocks();
});
const show = (selected = '') => {
  const select = vi.fn();
  render(
    <MemoryRouter>
      <MobileHomeDevices selected={selected} onSelect={select} />
    </MemoryRouter>
  );
  return select;
};
it('offers a real connection entry before any device is paired', () => {
  show();
  expect(screen.getByRole('link', { name: '连接设备' }).getAttribute('href')).toBe(
    '/profile/devices'
  );
});
it('selects a device in place and keeps unavailable state distinct', () => {
  state.data.groups = [
    {
      deviceId: 'computer',
      pairingId: 'pair',
      label: '工作电脑',
      state: 'unavailable',
      sessions: []
    }
  ];
  const select = show('computer');
  expect(
    screen.getByRole('button', { name: /工作电脑\s*不可达/ }).getAttribute('aria-pressed')
  ).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '本机' }));
  expect(select).toHaveBeenCalledWith('');
});
it('retries a directory failure without disguising it as an empty list', () => {
  state.isError = true;
  show();
  fireEvent.click(screen.getByRole('button', { name: '设备读取失败，重试' }));
  expect(state.refetch).toHaveBeenCalledOnce();
});
it('opens the authoritative remote session and keeps the selected device in the return address', () => {
  state.data.groups = [
    {
      deviceId: 'computer',
      pairingId: 'pair',
      label: '工作电脑',
      state: 'available',
      sessions: [{ id: 'session', title: '电脑上的会话', grantId: 'grant', actions: ['read'] }]
    }
  ];
  render(
    <MemoryRouter initialEntries={['/?homeDevice=computer']}>
      <MobileDeviceSessions deviceId="computer" searchOpen={false} onCloseSearch={vi.fn()} />
    </MemoryRouter>
  );
  expect(screen.getByRole('link', { name: /电脑上的会话\s*只读/ }).getAttribute('href')).toBe(
    '/session/session?device=computer&pairing=pair&grant=grant'
  );
});
it('does not fall back to local conversations when a selected device disappears', () => {
  render(
    <MemoryRouter>
      <MobileDeviceSessions deviceId="missing" searchOpen={false} onCloseSearch={vi.fn()} />
    </MemoryRouter>
  );
  expect(screen.getByRole('status').textContent).toContain('连接已失效');
  expect(screen.queryByRole('link')).toBeNull();
});
