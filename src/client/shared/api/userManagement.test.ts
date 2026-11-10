import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loginEventsApi, usersApi } from './endpoints';
import { markSessionAbsent, markSessionPresent } from './session';
import { setActiveTenantScope } from './tenantScope';

const fetchMock = vi.fn();

function logicalPath(value: unknown): string {
  const url = new URL(String(value), 'http://localhost');
  url.searchParams.delete('tenantId');
  const path = url.pathname;
  const query = url.searchParams.toString();
  return query ? `${path}?${query}` : path;
}

describe('tenant user management endpoints', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setActiveTenantScope('Tenant123456');
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ data: [], total: 0 }), { status: 200 }))
    );
  });

  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    setActiveTenantScope(null);
    vi.unstubAllGlobals();
  });

  it('converts table pagination and login filters to backend query parameters', async () => {
    await loginEventsApi.list({
      page: 3,
      pageSize: 20,
      search: 'user@example.com',
      method: 'feishu',
      result: 'success'
    });
    const url = logicalPath(fetchMock.mock.calls[0][0]);
    expect(url).toContain('/api/v1/login-events');
    expect(url).toContain('pageSize=20');
    expect(url).toContain('page=3');
    expect(url).toContain('method=feishu');
    expect(url).toContain('result=success');
  });

  it('calls real user security actions', async () => {
    await usersApi.resetPassword('UserId123456');
    await usersApi.clearLoginFailures('UserId123456');
    await usersApi.restore('UserId123456');
    expect(fetchMock.mock.calls.map((call) => logicalPath(call[0]))).toEqual([
      '/api/v1/users/reset-password?id=UserId123456',
      '/api/v1/users/clear-login-failures?id=UserId123456',
      '/api/v1/users/restore?id=UserId123456'
    ]);
  });
});
