import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import ProfileDeviceConnections from './ProfileDeviceConnections';
it('keeps device settings as a shortcut to the native device-link plugin', () => {
  render(
    <MemoryRouter>
      <ProfileDeviceConnections />
    </MemoryRouter>
  );
  expect(screen.getByRole('link', { name: 'KeeCo 设备连接' }).getAttribute('href')).toContain(
    encodeURIComponent('@keeco/plugins/device-link')
  );
  expect(screen.queryByRole('button')).toBeNull();
});
