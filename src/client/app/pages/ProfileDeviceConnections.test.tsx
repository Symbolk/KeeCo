import { MemoryRouter, useLocation } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ProfileDeviceConnections from './ProfileDeviceConnections';
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { kind: 'local-owner' } }) }));
vi.mock('@keeco/plugins/connections/client/LocalPeerConnections', () => ({
  LocalPeerConnections: ({ connectOnOpen }: { connectOnOpen?: boolean }) => (
    <button type="button" data-opening={connectOnOpen}>
      连接设备
    </button>
  )
}));
it('opens the shared pairing controls inside My Devices and links enterprise settings separately', () => {
  render(
    <MemoryRouter>
      <ProfileDeviceConnections />
    </MemoryRouter>
  );
  expect(screen.getByRole('button', { name: '连接设备' })).toBeTruthy();
  expect(screen.getByRole('link', { name: 'KeeCo 企业连接' }).getAttribute('href')).toContain(
    encodeURIComponent('@keeco/plugins/enterprise-link')
  );
});

it('opens connection controls from the home shortcut and consumes its one-time route request', async () => {
  function Location() {
    return <output>{useLocation().search || 'clean'}</output>;
  }
  render(
    <MemoryRouter initialEntries={['/profile/devices?connect=1']}>
      <ProfileDeviceConnections />
      <Location />
    </MemoryRouter>
  );
  expect(screen.getByRole('button', { name: '连接设备' }).dataset.opening).toBe('true');
  await waitFor(() => expect(screen.getByText('clean')).toBeTruthy());
  expect(screen.getByRole('button', { name: '连接设备' }).dataset.opening).toBe('true');
});
