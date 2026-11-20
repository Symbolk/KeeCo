import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import ProfileDeviceConnections from './ProfileDeviceConnections';
vi.mock('@keeco/shared/auth', () => ({ useAuth: () => ({ user: { kind: 'local-owner' } }) }));
it('keeps device settings as shortcuts to two independent native plugins', () => {
  render(
    <MemoryRouter>
      <ProfileDeviceConnections />
    </MemoryRouter>
  );
  expect(screen.getByRole('link', { name: 'KeeCo 企业连接' }).getAttribute('href')).toContain(
    encodeURIComponent('@keeco/plugins/enterprise-link')
  );
  expect(screen.getByRole('link', { name: 'KeeCo 设备连接' }).getAttribute('href')).toContain(
    encodeURIComponent('@keeco/plugins/device-link')
  );
  expect(screen.queryByRole('button')).toBeNull();
});
