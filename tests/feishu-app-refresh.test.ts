import { expect, it, vi } from 'vitest';
import { Context } from '@keeco/cordis';
import { EgressService, type AuthorizedFetch } from '@keeco/connections';
import { refreshFeishuAppCredential } from '../packages/plugins/src/modules/connectors/feishu/app-refresh.js';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/connectors/feishu/provider.js';

const scope = 'tenant:tenant:readonly';
const tokenUrl = 'https://accounts.feishu.cn/oauth/v3/token';
const tenantUrl = 'https://open.feishu.cn/open-apis/tenant/v2/tenant/query';
const token = (patch = {}) =>
  Response.json({
    code: 0,
    access_token: 'new.app.token',
    token_type: 'Bearer',
    expires_in: 3600,
    scope,
    ...patch
  });
const tenant = (key = 'bound-tenant') =>
  Response.json({
    code: 0,
    data: { tenant: { tenant_key: key, name: 'Current tenant name', display_id: 'F123' } }
  });
function fixture(
  respond: (request: Request) => Response | Promise<Response> = (request) =>
    request.url === tokenUrl ? token() : tenant()
) {
  const requests: Request[] = [];
  const controller = new AbortController();
  const fetch: AuthorizedFetch = Object.assign(
    async (url: string | URL | Request, init?: RequestInit) => {
      const request = new Request(url, init);
      requests.push(request);
      return respond(request);
    },
    { boundOrigins: ['https://accounts.feishu.cn', 'https://open.feishu.cn'] }
  );
  return {
    requests,
    controller,
    input: {
      signal: controller.signal,
      authMethod: 'client-credentials',
      connectionId: 'original-connection',
      providerAppId: 'original-provider-app',
      fetch,
      app: { clientId: 'cli_selected', clientSecret: 'PRIVATE_APP_SECRET' },
      grantedScopes: [scope, 'approval:task'],
      credential: {
        token: 'old.app.token',
        subject: 'app:cli_selected',
        tenant: 'bound-tenant',
        label: 'Original label',
        identity: { kind: 'app', clientId: 'cli_selected', tenantKey: 'bound-tenant' }
      }
    }
  };
}

it('reacquires only existing scopes and verifies the new token tenant without changing source facts', async () => {
  const f = fixture();
  const result = await refreshFeishuAppCredential(f.input);
  expect(result).toEqual({
    kind: 'refreshed',
    credential: { ...f.input.credential, token: 'new.app.token' },
    grantedScopes: [scope],
    expiresAt: expect.any(String)
  });
  expect(JSON.stringify(result)).not.toContain('PRIVATE_APP_SECRET');
  expect(result).not.toHaveProperty('refreshToken');
  expect(f.requests.map((r) => r.url)).toEqual([tokenUrl, tenantUrl]);
  expect(f.requests[0]!.headers.has('authorization')).toBe(false);
  expect(Object.fromEntries(new URLSearchParams(await f.requests[0]!.text()))).toEqual({
    grant_type: 'client_credentials',
    client_id: 'cli_selected',
    client_secret: 'PRIVATE_APP_SECRET',
    scope: `${scope} approval:task`
  });
  expect(f.requests[1]!.method).toBe('GET');
  expect(await f.requests[1]!.text()).toBe('');
  expect(f.requests[1]!.headers.get('authorization')).toBe('Bearer new.app.token');
  expect(f.requests.every((r) => r.redirect === 'manual')).toBe(true);
});

it.each([
  { authMethod: 'oauth-pkce' },
  { app: { clientId: 'cli_other', clientSecret: 'PRIVATE_APP_SECRET' } },
  { app: { clientId: 'cli_selected', clientSecret: null } },
  { providerAppId: null },
  { connectionId: '' },
  { grantedScopes: ['approval:task'] },
  {
    credential: {
      ...fixture().input.credential,
      identity: { kind: 'user', clientId: 'cli_selected', tenantKey: 'bound-tenant' }
    }
  },
  {
    credential: {
      ...fixture().input.credential,
      identity: { kind: 'app', clientId: 'cli_other', tenantKey: 'bound-tenant' }
    }
  },
  { credential: { ...fixture().input.credential, subject: 'ou_user' } },
  { credential: { ...fixture().input.credential, tenant: 'other-tenant' } },
  { credential: { ...fixture().input.credential, identity: undefined } }
])('rejects invalid original app authority before any request: %j', async (patch) => {
  const f = fixture();
  expect(await refreshFeishuAppCredential({ ...f.input, ...patch } as never)).toEqual({
    kind: 'unavailable'
  });
  expect(f.requests).toHaveLength(0);
});

it.each([undefined, '', 'approval:task', `${scope} unrequested:scope`])(
  'does not refresh on missing or expanded scope response: %s',
  async (returnedScope) => {
    const f = fixture(() => token({ scope: returnedScope }));
    expect(await refreshFeishuAppCredential(f.input)).toEqual({ kind: 'unavailable' });
    expect(f.requests).toHaveLength(1);
  }
);

it('rejects mismatched tenant and never tries user_info or refresh_token', async () => {
  const f = fixture((r) => (r.url === tokenUrl ? token() : tenant('other-tenant')));
  expect(await refreshFeishuAppCredential(f.input)).toEqual({ kind: 'unavailable' });
  expect(f.requests.map((r) => r.url)).toEqual([tokenUrl, tenantUrl]);
});

it('does not publish a token that expires during tenant verification', async () => {
  let now = 1_000_000;
  const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
  try {
    const f = fixture((request) => {
      if (request.url === tokenUrl) return token({ expires_in: 1 });
      now += 1000;
      return tenant();
    });
    expect(await refreshFeishuAppCredential(f.input)).toEqual({ kind: 'unavailable' });
    expect(f.requests).toHaveLength(2);
  } finally {
    clock.mockRestore();
  }
});

it('snapshots original app, identity, grants and capability across an asynchronous token response', async () => {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const f = fixture((r) => (r.url === tokenUrl ? pending : tenant()));
  const other = fixture();
  const work = refreshFeishuAppCredential(f.input);
  f.input.app.clientId = 'cli_other';
  f.input.credential.identity.tenantKey = 'other-tenant';
  f.input.credential.label = 'Changed label';
  f.input.grantedScopes.push('other:scope');
  f.input.fetch = other.input.fetch;
  release(token());
  expect(await work).toMatchObject({
    kind: 'refreshed',
    credential: {
      subject: 'app:cli_selected',
      tenant: 'bound-tenant',
      label: 'Original label',
      identity: { clientId: 'cli_selected', tenantKey: 'bound-tenant' }
    },
    grantedScopes: [scope]
  });
  expect(other.requests).toHaveLength(0);
});

it('keeps cancellation on the original signal and never publishes a late token', async () => {
  let release!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => {
    release = resolve;
  });
  const f = fixture(() => pending);
  const work = refreshFeishuAppCredential(f.input);
  f.input.signal = new AbortController().signal;
  f.controller.abort();
  release(token());
  await expect(work).rejects.toMatchObject({ name: 'AbortError' });
  expect(f.requests).toHaveLength(1);
});

it.each(['success', 'revoke-token', 'revoke-tenant', 'audit-tenant'] as const)(
  'uses original refresh gateway final authority: %s',
  async (mode) => {
    const f = fixture();
    const ctx = new Context();
    const trace: string[] = [];
    let phase = '';
    const gateway = new EgressService(ctx, {
      auditRequired: true,
      auditSink(entry) {
        if (mode === 'audit-tenant' && phase === tenantUrl && entry.outcome === 'response') {
          f.controller.abort();
          throw new Error('PRIVATE_AUDIT');
        }
      }
    }).bind({
      tenantId: 'isolated-tenant',
      connectionId: f.input.connectionId,
      activity: 'refresh',
      signal: f.controller.signal,
      provider: {
        ...feishuProviderDefinition(),
        transport: {
          async prepare(request) {
            phase = request.url;
            trace.push(`prepare:${phase}`);
            return {
              async send(actual) {
                trace.push(`send:${actual.url}`);
                if (actual.url === tenantUrl)
                  expect(actual.headers.get('authorization')).toBe('Bearer new.app.token');
                return actual.url === tokenUrl ? token() : tenant();
              }
            };
          }
        }
      },
      operation: {
        id: 'refresh',
        title: 'Refresh',
        version: '1',
        effect: 'external-unknown',
        requiredScopes: [],
        dataClasses: [],
        resourceType: 'connections.refresh',
        inputSchema: {},
        timeoutMs: 1000
      },
      call: { runId: 'isolated-run', callId: 'isolated-call' },
      obligations: [],
      refresh: false,
      credential: {
        async read() {
          trace.push(`authorize:${phase}`);
          if (
            (mode === 'revoke-token' && phase === tokenUrl) ||
            (mode === 'revoke-tenant' && phase === tenantUrl)
          )
            throw new Error('PRIVATE_REVOKED');
          return null;
        }
      },
      markEffectStarted() {
        trace.push(`effect:${phase}`);
      }
    });
    try {
      const work = refreshFeishuAppCredential({ ...f.input, fetch: gateway });
      if (mode === 'audit-tenant') {
        await expect(work).rejects.toMatchObject({
          code: 'egress_audit_failed',
          message: expect.not.stringContaining('PRIVATE_')
        });
        await expect(gateway.settle!()).rejects.toMatchObject({ code: 'egress_audit_failed' });
      } else {
        expect(await work).toMatchObject({
          kind: mode === 'success' ? 'refreshed' : 'unavailable'
        });
        await gateway.settle!();
      }
      expect(trace.filter((e) => e.startsWith('send:'))).toHaveLength(
        mode === 'revoke-token' ? 0 : mode === 'revoke-tenant' ? 1 : 2
      );
      for (const url of [tokenUrl, tenantUrl])
        if (trace.includes(`send:${url}`)) {
          expect(trace.indexOf(`prepare:${url}`)).toBeLessThan(trace.indexOf(`authorize:${url}`));
          expect(trace.indexOf(`authorize:${url}`)).toBeLessThan(trace.indexOf(`effect:${url}`));
          expect(trace.indexOf(`effect:${url}`)).toBeLessThan(trace.indexOf(`send:${url}`));
        }
    } finally {
      gateway.close!();
      await ctx.fiber.dispose();
    }
  }
);
