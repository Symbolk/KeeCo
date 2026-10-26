import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import { MobileHomeDevices } from './MobileHomeDevices';
const state = vi.hoisted(() => ({
  native: false,
  rows: [] as Array<{
    id: string;
    view: { peerKind: string; peerLabel: string };
    status: string;
    summary: { label: string };
  }>,
  connections: vi.fn()
}));
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ status: 'authenticated' }) }));
vi.mock('../../shared/api/mobileNativeTransport', () => ({
  hasMobileNativeCarrier: () => state.native
}));
vi.mock('../../shared/host/connectionsStatus', () => ({
  useConnections: (enabled: boolean) => {
    state.connections(enabled);
    return { data: { rows: state.rows } };
  }
}));
afterEach(() => {
  cleanup();
  state.rows = [];
  state.native = false;
  vi.clearAllMocks();
});
const show = () =>
  render(
    <MemoryRouter>
      <MobileHomeDevices />
    </MemoryRouter>
  );
it('omits the row when no devices exist', () => {
  show();
  expect(screen.queryByRole('navigation')).toBeNull();
});
it('shows only actual device connections and their reported state', () => {
  state.rows = [
    {
      id: 'desktop',
      view: { peerKind: 'desktop', peerLabel: '工作电脑' },
      status: 'pending',
      summary: { label: '待确认' }
    },
    {
      id: 'service',
      view: { peerKind: 'service', peerLabel: '资料服务' },
      status: 'active',
      summary: { label: '已连接' }
    },
    {
      id: 'revoked',
      view: { peerKind: 'desktop', peerLabel: '旧电脑' },
      status: 'revoked',
      summary: { label: '已撤销' }
    }
  ];
  show();
  expect(screen.getByRole('link', { name: /工作电脑\s*待确认/ }).getAttribute('href')).toBe(
    '/profile/connections'
  );
  expect(screen.queryByText('资料服务')).toBeNull();
  expect(screen.queryByText('旧电脑')).toBeNull();
});
it('does not expose a cached Web device list when the native carrier lacks this transport', () => {
  state.native = true;
  state.rows = [
    {
      id: 'desktop',
      view: { peerKind: 'desktop', peerLabel: '工作电脑' },
      status: 'active',
      summary: { label: '已连接' }
    }
  ];
  show();
  expect(state.connections).toHaveBeenCalledWith(false);
  expect(screen.queryByRole('navigation')).toBeNull();
});
