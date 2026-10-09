import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiBaseUrl, apiQuery, apiRequest, apiResponse } from './client';
import { getClientApp, setClientApp } from './clientApp';
import { ApiError } from './errors';
import {
  clearSessionHint,
  getSessionFlag,
  markSessionAbsent,
  markSessionPresent,
  onAuthChallenge
} from './session';
import { setActiveTenantScope } from './tenantScope';

const fetchMock = vi.fn();

describe('apiBaseUrl', () => {
  it('defaults to empty (same-origin) when env unset', () => {
    vi.stubEnv('VITE_API_BASE_URL', '');
    expect(apiBaseUrl()).toBe('');
  });

  it('ignores retired environment overrides', () => {
    vi.stubEnv('VITE_API_BASE_URL', 'http://localhost:8080/');
    expect(apiBaseUrl()).toBe('');
  });
});

describe('apiRequest', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    markSessionPresent();
    setClientApp('admin');
  });
  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    clearSessionHint();
    setActiveTenantScope(null);
    setClientApp('admin');
    vi.unstubAllEnvs();
  });

  it('sends credentials + JSON body, returns parsed JSON (session via cookie, no bearer)', async () => {
    setActiveTenantScope('7Qx4mN9pL2aZ');
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ id: '1' }), { status: 200 }));

    const result = await apiRequest<{ id: string }>('/api/v1/me', {
      body: { x: 1 }
    });

    expect(result).toEqual({ id: '1' });
    const [url, init] = fetchMock.mock.calls[0];
    const transportUrl = new URL(String(url), 'http://localhost');
    expect(transportUrl.pathname).toBe('/api/v1/me');
    expect(transportUrl.searchParams.get('tenantId')).toBe('7Qx4mN9pL2aZ');
    // Session token is in an HttpOnly cookie, never a bearer header on the
    // control-plane client.
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
    expect(init.headers['X-TLAIC-Client-App']).toBe('admin');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe(JSON.stringify({ x: 1 }));
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('include');
    expect(init.cache).toBe('no-store');
  });

  it('allows callers to override the default no-store cache policy', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));

    await apiQuery('/api/public/v1/branding', { cache: 'reload' });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.cache).toBe('reload');
  });

  it('declares the employee client app so sessions stay isolated', async () => {
    setClientApp('app');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await apiQuery('/api/center/v1/me');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-TLAIC-Client-App']).toBe('app');
  });

  it('declares the platform client app independently from tenant admin', async () => {
    setClientApp('platform');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));

    await apiQuery('/api/center/v1/me');

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-TLAIC-Client-App']).toBe('platform');
  });

  it('can probe the admin session once without changing the active employee app', async () => {
    setClientApp('app');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));

    await apiQuery('/api/center/v1/me', { clientApp: 'admin' });

    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)['X-TLAIC-Client-App']).toBe('admin');
    expect(getClientApp()).toBe('app');
  });

  it('appends query params, skipping null/undefined', async () => {
    fetchMock.mockResolvedValueOnce(new Response('null', { status: 200 }));
    await apiRequest('/api/v1/auth/login', {
      query: { month: '2026-06', drop: undefined, keep: 0 }
    });
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain('month=2026-06');
    expect(url).toContain('keep=0');
    expect(url).not.toContain('drop');
  });

  it('moves path identifiers into named query parameters', async () => {
    setActiveTenantScope('7Qx4mN9pL2aZ');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await apiQuery('/api/v1/models/routes', { query: { id: 'model-1' } });
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(url.pathname).toBe('/api/v1/models/routes');
    expect(url.searchParams.get('id')).toBe('model-1');
  });

  it('sends active tenant scope for tenant API requests', async () => {
    setActiveTenantScope('7Qx4mN9pL2aZ');
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await apiQuery('/api/v1/models');
    const url = new URL(String(fetchMock.mock.calls[0][0]), 'http://localhost');
    expect(url.pathname).toBe('/api/v1/models');
    expect(url.searchParams.get('tenantId')).toBe('7Qx4mN9pL2aZ');
  });

  it('drops the in-memory session flag on a 401 backend error', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid credentials' }), { status: 401 })
    );
    await expect(apiRequest('/api/v1/auth/login')).rejects.toMatchObject({
      name: 'ApiError',
      status: 401,
      code: 'unauthorized',
      message: 'invalid credentials'
    });
    expect(getSessionFlag()).toBe(false);
  });
  it('preserves a workspace login when personal memory requires an independent account', async () => {
    const reasons: string[] = [];
    const stop = onAuthChallenge((reason) => reasons.push(reason));
    try {
      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 'independent_account_required', message: '此功能需要独立个人账号' }
          }),
          { status: 403 }
        )
      );
      await expect(apiQuery('/api/v1/account/memory')).rejects.toMatchObject({ status: 403 });
      expect(getSessionFlag()).toBe(true);
      expect(reasons).toEqual([]);
    } finally {
      stop();
    }
  });

  it('drops the session for raw streaming responses before the caller reads the body', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'authentication required' }), { status: 401 })
    );

    const response = await apiResponse('/api/v1/auth/login', {
      headers: { Accept: 'text/event-stream' }
    });

    expect(response.status).toBe(401);
    expect(getSessionFlag()).toBe(false);
    await expect(response.json()).resolves.toEqual({ error: 'authentication required' });
  });

  it('keeps session on tenant context 401 so center sessions survive tenant-scope mistakes', async () => {
    setActiveTenantScope('7Qx4mN9pL2aZ');
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'tenant context required' }), { status: 401 })
    );
    await expect(apiQuery('/api/v1/models')).rejects.toBeInstanceOf(ApiError);
    expect(getSessionFlag()).toBe(true);
  });

  it('challenges with expired when a hinted session receives a 401', async () => {
    const reasons: string[] = [];
    const stop = onAuthChallenge((reason) => reasons.push(reason));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'expired' }), { status: 401 })
    );

    await expect(apiRequest('/api/v1/auth/login')).rejects.toMatchObject({ status: 401 });
    expect(reasons).toEqual(['expired']);
    expect(getSessionFlag()).toBe(false);
    stop();
  });

  it('challenges with missing when a 401 arrives without a session hint', async () => {
    markSessionAbsent();
    clearSessionHint();
    const reasons: string[] = [];
    const stop = onAuthChallenge((reason) => reasons.push(reason));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'authentication required' }), { status: 401 })
    );

    await expect(apiRequest('/api/v1/auth/login')).rejects.toMatchObject({ status: 401 });
    expect(reasons).toEqual(['missing']);
    stop();
  });

  it('does not challenge a failed unauthenticated login request', async () => {
    const reasons: string[] = [];
    const stop = onAuthChallenge((reason) => reasons.push(reason));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid credentials' }), { status: 401 })
    );

    await expect(apiRequest('/api/v1/auth/login', { unauthenticated: true })).rejects.toMatchObject(
      { status: 401 }
    );
    expect(reasons).toEqual([]);
    stop();
  });

  it('keeps the session when tolerate401 is set', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'expired' }), { status: 401 })
    );
    await expect(apiRequest('/api/v1/auth/login', { tolerate401: true })).rejects.toBeInstanceOf(
      ApiError
    );
    expect(getSessionFlag()).toBe(true);
  });

  it('uses a safe public message for an unstructured server error', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 500, statusText: 'boom' }));
    await expect(apiRequest('/api/v1/auth/login')).rejects.toMatchObject({
      status: 500,
      code: 'server_error',
      message: '服务暂时异常，请稍后重试'
    });
  });

  it('does not expose a reverse-proxy HTML error page as user-visible copy', async () => {
    const html = '<html><head><title>502 Bad Gateway</title></head><body>nginx</body></html>';
    fetchMock.mockResolvedValueOnce(
      new Response(html, {
        status: 502,
        statusText: 'Bad Gateway',
        headers: { 'Content-Type': 'text/html' }
      })
    );

    await expect(apiRequest('/api/v1/auth/login', { unauthenticated: true })).rejects.toMatchObject(
      {
        status: 502,
        code: 'server_error',
        message: '服务暂时不可用，请稍后重试',
        body: html
      }
    );
  });

  it('does not expose a structured internal error as user-visible copy', async () => {
    const body = {
      code: 'internal_error',
      error: 'An internal error occurred. [internal_error]',
      request_id: 'request-1'
    };
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify(body), {
        status: 500,
        headers: { 'Content-Type': 'application/json' }
      })
    );

    await expect(apiRequest('/api/v1/plugin-market/offers')).rejects.toMatchObject({
      status: 500,
      code: 'server_error',
      message: '服务暂时异常，请稍后重试',
      body
    });
  });

  it('keeps a structured backend error message for server failures', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: '登录服务正在启动' }), { status: 503 })
    );

    await expect(apiRequest('/api/v1/auth/login', { unauthenticated: true })).rejects.toMatchObject(
      {
        status: 503,
        message: '登录服务正在启动'
      }
    );
  });

  it('converts a network failure into ApiError(code=network)', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(apiRequest('/api/v1/auth/login')).rejects.toMatchObject({
      code: 'network'
    });
  });

  it('omits Authorization when unauthenticated (login)', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await apiRequest('/api/v1/auth/login', { unauthenticated: true });
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>).Authorization).toBeUndefined();
  });
});

describe('apiQuery', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    setClientApp('app');
  });
  afterEach(() => {
    fetchMock.mockReset();
    markSessionAbsent();
    clearSessionHint();
    setClientApp('admin');
    vi.unstubAllEnvs();
  });

  it.each([401, 404, 405])('does not retry a failed GET when the status is %s', async (status) => {
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'query failed' }), { status })
    );

    await expect(
      apiQuery('/api/self/v1/collaboration-runs', {
        query: { limit: 20 },
        tolerate401: true
      })
    ).rejects.toMatchObject({ status });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      '/api/self/v1/collaboration-runs?limit=20'
    );
    expect((fetchMock.mock.calls[0][1] as RequestInit).method).toBe('GET');
  });
});
