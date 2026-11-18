import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import AuthorizationCenter from './AuthorizationCenter';

vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { kind: 'local-owner', ownerId: 'owner' } })
}));
vi.mock('./PluginLibraryPage', () => ({
  PluginLibraryPage: ({ category, management }: { category: string; management: boolean }) => (
    <output>
      {category}:{String(management)}
    </output>
  )
}));
afterEach(cleanup);
function LocationProbe() {
  const location = useLocation();
  return (
    <output>
      {location.pathname}|{location.state?.returnTo}
    </output>
  );
}
it('opens the existing management surface with exactly one active category', () => {
  render(
    <MemoryRouter initialEntries={['/authorizations?category=mcp']}>
      <AuthorizationCenter />
    </MemoryRouter>
  );
  expect(screen.getByRole('heading', { name: '授权' })).toBeTruthy();
  expect(screen.getByText('mcp:true')).toBeTruthy();
  const links = within(screen.getByRole('navigation', { name: '授权分类' })).getAllByRole('link');
  expect(
    links
      .filter((link) => link.getAttribute('aria-current') === 'page')
      .map((link) => link.textContent)
  ).toEqual(['MCP']);
});
it('preserves the legacy pending-authorization bookmark and its navigation state', () => {
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/authorizations',
          search: '?view=waiting',
          state: { returnTo: '/session/original' }
        }
      ]}
    >
      <Routes>
        <Route path="/authorizations" element={<AuthorizationCenter />} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );
  expect(screen.getByRole('status').textContent).toBe('/|/session/original');
});
