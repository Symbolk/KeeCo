import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setActiveTenantScope } from '@keeco/shared/api';
import {
  beginConnectionAttempt,
  cancelConnectionAttempt,
  continueConnectionAttempt,
  disconnectConnection,
  listProviderApps,
  listProviderAppAuthMethods,
  migrateLegacyConnection,
  savePersonalProviderApp,
  updateConnectionOperations
} from './connectionAttempt';

/**
 * 传输契约测试：不 mock `@keeco/shared/api`（那会重蹈 apiCommand 形参
 * 误用的错误），只替换底层 fetch，观察最终 HTTP 方法、URL 与请求体。
 */
const fetchMock = vi.fn();

function lastCall(): { url: string; init: RequestInit } {
  const call = fetchMock.mock.calls.at(-1);
  if (!call) throw new Error('fetch was not called');
  return { url: String(call[0]), init: (call[1] ?? {}) as RequestInit };
}

function lastBody(): unknown {
  const { init } = lastCall();
  expect(init.body).toBeTypeOf('string');
  return JSON.parse(init.body as string);
}

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => new Response('{}', { status: 200 }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  setActiveTenantScope(null);
  vi.unstubAllGlobals();
});

it('does not treat an accepted approval requirement as a completed migration', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { error: { code: 'authorization_approval_required', message: '此操作需要审批' } },
      { status: 202 }
    )
  );
  await expect(migrateLegacyConnection('legacy-connection')).rejects.toMatchObject({
    status: 202,
    message: '此操作需要审批'
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('reads the provider app directory with an explicit GET and no body', async () => {
  await listProviderApps();
  const { url, init } = lastCall();
  expect(url).toBe('/api/v1/connections/apps');
  expect(init.method).toBe('GET');
  expect(init.body).toBeUndefined();
});

it('reads auth methods for the exact application and original connection without inherited tenant context', async () => {
  const result = {
    appId: 'app/1',
    providerId: 'feishu',
    connectionId: 'connection/1',
    methods: [
      { id: 'client-credentials', available: true, requiredScopes: [], reason: null },
      { id: 'device-code', available: false, requiredScopes: [], reason: 'identity-mismatch' }
    ]
  };
  fetchMock.mockResolvedValueOnce(Response.json(result));
  setActiveTenantScope('unrelated');
  await expect(
    listProviderAppAuthMethods('feishu', 'app/1', { connectionId: 'connection/1' })
  ).resolves.toEqual(result);
  expect(lastCall().url).toBe(
    '/api/v1/connections/apps/app%2F1/auth-methods?connectionId=connection%2F1'
  );
  expect(lastCall().init.method).toBe('GET');
  expect(lastCall().init.body).toBeUndefined();
});

it.each([
  { appId: 'other' },
  { providerId: 'other' },
  { connectionId: 'other' },
  { methods: [{ id: 'client-credentials', available: true }] }
])('rejects mismatched or incomplete app auth method facts: %j', async (override) => {
  fetchMock.mockResolvedValueOnce(
    Response.json({
      appId: 'app-1',
      providerId: 'feishu',
      connectionId: null,
      methods: [],
      ...override
    })
  );
  await expect(listProviderAppAuthMethods('feishu', 'app-1')).rejects.toThrow();
});

it('submits personal app registration as a direct POST body exactly as the contract allows', async () => {
  await savePersonalProviderApp({
    providerId: 'github',
    clientType: 'public',
    clientId: 'my-oauth-app'
  });
  expect(lastCall().url).toBe('/api/v1/connections/apps');
  expect(lastCall().init.method).toBe('POST');
  expect(lastBody()).toEqual({
    providerId: 'github',
    appType: 'personal',
    clientType: 'public',
    clientId: 'my-oauth-app',
    redirectUris: []
  });

  await savePersonalProviderApp({
    providerId: 'github',
    clientType: 'confidential',
    clientId: 'my-oauth-app',
    clientSecret: 'secret-once'
  });
  expect(lastBody()).toEqual({
    providerId: 'github',
    appType: 'personal',
    clientType: 'confidential',
    clientId: 'my-oauth-app',
    clientSecret: 'secret-once',
    redirectUris: []
  });
  // 提交体绝不含 owner 或任何实体 ID 字段：归属由服务端按主体写入。
  const body = lastBody() as Record<string, unknown>;
  expect(Object.keys(body)).not.toContain('owner');
  expect(Object.keys(body)).not.toContain('ownerId');
  expect(Object.keys(body)).not.toContain('appId');
});

it('posts attempt begin with binding fields only when provided', async () => {
  await beginConnectionAttempt({ providerId: 'github', requestedScopes: [] });
  expect(lastCall().url).toBe('/api/v1/connections/attempts');
  expect(lastCall().init.method).toBe('POST');
  expect(lastBody()).toEqual({ providerId: 'github', requestedScopes: [] });

  await beginConnectionAttempt({
    providerId: 'github',
    requestedScopes: [],
    authMethod: 'secret-input',
    appId: 'app-1',
    connectionId: 'conn-1',
    returnTo: { kind: 'settings' }
  });
  expect(lastBody()).toEqual({
    providerId: 'github',
    requestedScopes: [],
    authMethod: 'secret-input',
    appId: 'app-1',
    connectionId: 'conn-1',
    returnTo: { kind: 'settings' }
  });
});

it('posts the step input directly to the encoded continue route', async () => {
  await continueConnectionAttempt('attempt/1', { kind: 'cli-completed' });
  const { url, init } = lastCall();
  expect(url).toBe('/api/v1/connections/attempts/attempt%2F1/continue');
  expect(init.method).toBe('POST');
  expect(lastBody()).toEqual({ kind: 'cli-completed' });
});

it('cancels attempts and disconnects connections with a real DELETE', async () => {
  await cancelConnectionAttempt('attempt-1');
  expect(lastCall().url).toBe('/api/v1/connections/attempts/attempt-1');
  expect(lastCall().init.method).toBe('DELETE');
  expect(lastCall().init.body).toBeUndefined();

  await disconnectConnection('conn-1');
  expect(lastCall().url).toBe('/api/v1/connections/conn-1');
  expect(lastCall().init.method).toBe('DELETE');
});

it('patches the operations list with a real PATCH', async () => {
  await updateConnectionOperations('conn-1', ['repos.list']);
  const { url, init } = lastCall();
  expect(url).toBe('/api/v1/connections/conn-1/operations');
  expect(init.method).toBe('PATCH');
  expect(lastBody()).toEqual({ enabledOperations: ['repos.list'] });
});

it('carries the active tenant scope as a query on reads and drops it when inactive', async () => {
  setActiveTenantScope('tenant-1');
  await listProviderApps();
  expect(lastCall().url).toBe('/api/v1/connections/apps?tenantId=tenant-1');

  setActiveTenantScope(null);
  await listProviderApps();
  expect(lastCall().url).toBe('/api/v1/connections/apps');

  // 无租户作用域时命令路由保持原样，不残留查询串。
  await beginConnectionAttempt({ providerId: 'github', requestedScopes: [] });
  expect(lastCall().url).toBe('/api/v1/connections/attempts');
});

it('migrates the selected legacy ID with no body or inferred owner', async () => {
  await migrateLegacyConnection('selected/id');
  expect(lastCall().url).toBe('/api/v1/connections/selected%2Fid/migrate');
  expect(lastCall().init.method).toBe('POST');
  expect(lastCall().init.body).toBeUndefined();
});
