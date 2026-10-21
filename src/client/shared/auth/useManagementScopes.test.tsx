import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { apiRequest } from '../api/client';
import { MANAGEMENT_SESSION_EXPIRED } from '../api/credentialAudience';
import type { AuthUser } from './AuthContext';
import { useManagementScopes } from './useManagementScopes';

vi.mock('../api/client', () => ({ apiRequest: vi.fn() }));
const user: AuthUser = {
  id: 'owner',
  accountId: 'account',
  name: 'User',
  email: '',
  roles: ['system_admin'],
  productSurface: 'web'
};
afterEach(() => vi.resetAllMocks());

it('reads actual grants and clears them when authority is revoked', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ scopes: [{ tenantId: 'enterprise', roles: ['tenant_admin'] }] })
    .mockResolvedValueOnce({ scopes: [] });
  const view = renderHook(() => useManagementScopes(user));
  expect(view.result.current.scopes).toEqual([]);
  await waitFor(() => expect(view.result.current.scopes).toHaveLength(1));
  act(() => window.dispatchEvent(new Event(MANAGEMENT_SESSION_EXPIRED)));
  await waitFor(() => expect(view.result.current.loading).toBe(false));
  expect(view.result.current.scopes).toEqual([]);
});

it('does not expose a previous account grant after an account change or read failure', async () => {
  vi.mocked(apiRequest)
    .mockResolvedValueOnce({ scopes: [{ tenantId: '', roles: ['system_admin'] }] })
    .mockRejectedValueOnce(new Error('offline'));
  const view = renderHook(({ account }) => useManagementScopes(account), {
    initialProps: { account: user }
  });
  await waitFor(() => expect(view.result.current.scopes).toHaveLength(1));
  view.rerender({ account: { ...user, accountId: 'another-account' } });
  expect(view.result.current.scopes).toEqual([]);
  await waitFor(() => expect(view.result.current.error).toBe(true));
});

it('never queries management grants from the application product surface', () => {
  const view = renderHook(() => useManagementScopes({ ...user, productSurface: 'application' }));
  expect(view.result.current.scopes).toEqual([]);
  expect(apiRequest).not.toHaveBeenCalled();
});
