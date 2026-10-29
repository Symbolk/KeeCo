import { cleanup, render, screen } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, it, vi } from 'vitest';
import ModelSetupGuide from './ModelSetupGuide';
const readiness = vi.hoisted(() => vi.fn());
vi.mock('@keeco/shared/auth', () => ({
  useAuth: () => ({ status: 'authenticated', user: { accountId: 'owner' } })
}));
vi.mock('./modelReadiness', () => ({
  checkModelReadiness: readiness,
  startupModelKey: () => ['startup'],
  startupSetupDismissed: () => false,
  dismissStartupSetup: () => {}
}));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
it.each([
  '/',
  '/session/existing',
  '/market/models',
  '/session/existing?device=computer&pairing=pair&grant=grant',
  '/?homeDevice=computer',
  '/memory/personal',
  '/profile/devices',
  '/profile/model-access'
])('does not interrupt %s with local model setup', (path) => {
  const router = createMemoryRouter(
    [
      {
        path: '*',
        handle: { surface: 'app' },
        element: (
          <>
            <ModelSetupGuide />
            <p>当前内容</p>
          </>
        )
      }
    ],
    { initialEntries: [path] }
  );
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  );
  expect(screen.getByText('当前内容')).toBeTruthy();
  expect(readiness).not.toHaveBeenCalled();
  expect(screen.queryByRole('dialog')).toBeNull();
});
