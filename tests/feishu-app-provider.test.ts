import { expect, it } from 'vitest';
import type { AuthorizedFetch } from '@keeco/connections';
import { feishuProviderDefinition } from '../packages/plugins/src/builtin/connectors/feishu/provider.js';

const clientId = 'cli_app';
function fixture(scopes = ['tenant:tenant:readonly']) {
  const controller = new AbortController();
  const requests: Request[] = [];
  const fetch: AuthorizedFetch = Object.assign(
    async (url: string | URL | Request, init?: RequestInit) => {
      requests.push(new Request(url, init));
      return Response.json({
        code: 0,
        data: {
          tenant: { tenant_key: 'tenant_actual', name: 'Actual enterprise', display_id: 'F100' }
        }
      });
    },
    { boundOrigins: ['https://open.feishu.cn'] }
  );
  const context = {
    authMethod: 'client-credentials',
    app: { clientId },
    grantedScopes: scopes,
    signal: controller.signal,
    expiresAt: new Date(Date.now() + 3600000).toISOString()
  };
  return { fetch, context, requests, controller };
}
const hooks = () => feishuProviderDefinition().hooks;

it('declares app tenant identity scope as a method-specific replacement while retaining user refresh scope', () => {
  expect(feishuProviderDefinition()).toMatchObject({
    authorizationScopes: ['offline_access'],
    authorizationScopesByMethod: {
      'client-credentials': ['tenant:tenant:readonly']
    }
  });
});

it('verifies the actual tenant using the app token instead of calling user-info', async () => {
  const f = fixture();
  const identity = await Reflect.apply(hooks().accountInfo!, undefined, [f.fetch, f.context]);
  expect(identity).toEqual({
    subject: `app:${clientId}`,
    tenantKey: 'tenant_actual',
    label: `飞书应用 ${clientId}`
  });
  expect(f.requests.map((r) => r.url)).toEqual([
    'https://open.feishu.cn/open-apis/tenant/v2/tenant/query'
  ]);
});
it('requires an actual tenant-read grant and never infers it from app identity', async () => {
  const f = fixture([]);
  await expect(
    Reflect.apply(hooks().accountInfo!, undefined, [f.fetch, f.context])
  ).rejects.toBeDefined();
  expect(f.requests).toHaveLength(0);
});
it('keeps app identity in the normalized credential without copying its app secret', async () => {
  const f = fixture();
  const info = {
    subject: `app:${clientId}`,
    tenantKey: 'tenant_actual',
    label: `飞书应用 ${clientId}`,
    app: { clientId, clientSecret: 'PRIVATE_APP_SECRET' },
    authMethod: 'client-credentials',
    grantedScopes: ['tenant:tenant:readonly'],
    expiresAt: new Date(Date.now() + 3600000).toISOString()
  };
  const stored = await Reflect.apply(hooks().buildCredential!, undefined, [
    { token: 'opaque-app-token' },
    info
  ]);
  expect(stored).toEqual({
    token: 'opaque-app-token',
    subject: info.subject,
    tenant: info.tenantKey,
    label: info.label,
    identity: { kind: 'app', clientId, tenantKey: info.tenantKey }
  });
  expect(JSON.stringify(stored)).not.toContain('PRIVATE_APP_SECRET');
  expect(f.requests).toHaveLength(0);
});
it.each([
  { subject: 'ou_user' },
  { app: { clientId: 'cli_other', clientSecret: 'secret' } },
  { tenantKey: '' },
  { grantedScopes: [] },
  { expiresAt: new Date(0).toISOString() }
])(
  'rejects app credential publication when identity or authority context mismatches %j',
  async (patch) => {
    const info = {
      subject: `app:${clientId}`,
      tenantKey: 'tenant_actual',
      label: 'App',
      app: { clientId, clientSecret: 'secret' },
      authMethod: 'client-credentials',
      grantedScopes: ['tenant:tenant:readonly'],
      expiresAt: new Date(Date.now() + 3600000).toISOString(),
      ...patch
    };
    await expect(
      Promise.resolve().then(() =>
        Reflect.apply(hooks().buildCredential!, undefined, [{ token: 'opaque-app-token' }, info])
      )
    ).rejects.toBeDefined();
  }
);
it('advertises the formal application method while keeping manual token credentials refused', () => {
  const provider = feishuProviderDefinition();
  expect(provider.authMethods).toContain('client-credentials');
  expect(provider.hooks.credentialSourceAllowed!({ authMethod: 'client-credentials' })).toBe(true);
  expect(provider.hooks.credentialSourceAllowed!({ authMethod: 'secret-input' })).toBe(false);
});

it('classifies identity for renewal without granting historical manual credentials invocation rights', () => {
  const provider = feishuProviderDefinition();
  const classify = provider.hooks.credentialIdentityKind!;
  expect(classify({ authMethod: 'client-credentials' })).toBe('app');
  for (const authMethod of ['oauth-pkce', 'device-code', 'secret-input']) {
    expect(classify({ authMethod })).toBe('user');
  }
  expect(classify({ authMethod: 'unknown' })).toBe(null);
  expect(provider.hooks.credentialSourceAllowed!({ authMethod: 'secret-input' })).toBe(false);
});

it('never dispatches an application credential through the user refresh-token branch', async () => {
  const f = fixture();
  const refresh = hooks().refresh!;
  const result = await refresh({
    authMethod: 'oauth-pkce',
    signal: f.controller.signal,
    connectionId: 'isolated-connection',
    providerAppId: 'isolated-app',
    app: { clientId, clientSecret: 'isolated-app-secret' },
    grantedScopes: ['tenant:tenant:readonly'],
    fetch: f.fetch,
    credential: {
      token: 'old-app-token',
      refreshToken: 'invalid-user-refresh',
      refreshExpiresAt: Date.now() + 3600000,
      subject: `app:${clientId}`,
      tenant: 'tenant_actual',
      label: 'App',
      identity: { kind: 'app', clientId, tenantKey: 'tenant_actual' }
    }
  });
  expect(result).toEqual({ kind: 'unavailable' });
  expect(f.requests).toHaveLength(0);
});
