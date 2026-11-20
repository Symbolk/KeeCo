import { describe, expect, it } from 'vitest';
import { EgressError, EgressService, type AuthorizedFetch } from '@keeco/connections';
import { Context } from '@keeco/cordis';
import { exchangeFeishuAppToken } from '../packages/plugins/src/modules/connectors/feishu/app-token.js';
import { feishuProviderDefinition } from '../packages/plugins/src/modules/connectors/feishu/provider.js';
const body = (patch: Record<string, unknown> = {}) => ({
  code: 0,
  access_token: 'app.jwt.token',
  token_type: 'Bearer',
  expires_in: 3600,
  scope: 'approval:task',
  ...patch
});
function fixture(response: () => Response | Promise<Response> = () => Response.json(body())) {
  const requests: Request[] = [];
  const controller = new AbortController();
  let now = 1_000_000;
  const fetch: AuthorizedFetch = Object.assign(
    async (input: string | URL | Request, init?: RequestInit) => {
      requests.push(new Request(input, init));
      return response();
    },
    { boundOrigins: ['https://accounts.feishu.cn'] }
  );
  return {
    requests,
    controller,
    setNow: (value: number) => {
      now = value;
    },
    options: {
      fetch,
      signal: controller.signal,
      app: { clientId: 'cli_test', clientSecret: 'private-app-secret' },
      requestedScopes: ['approval:task'],
      now: () => now
    }
  };
}
describe('Feishu application token exchange', () => {
  it('cannot replace the original cancellation signal while token exchange is awaiting its response', async () => {
    let release!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const f = fixture(() => response);
    const pending = exchangeFeishuAppToken(f.options);
    f.controller.abort();
    f.options.signal = new AbortController().signal;
    release(Response.json(body()));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('uses explicit client credentials and only the returned grant, without copying the app secret', async () => {
    const f = fixture();
    f.options.requestedScopes.push('approval:task', 'tenant:tenant:readonly');
    await expect(exchangeFeishuAppToken(f.options)).resolves.toEqual({
      credential: { token: 'app.jwt.token' },
      grantedScopes: ['approval:task'],
      expiresAt: new Date(4_600_000).toISOString()
    });
    const req = f.requests[0]!;
    expect(req.url).toBe('https://accounts.feishu.cn/oauth/v3/token');
    expect(req.method).toBe('POST');
    expect(req.headers.get('authorization')).toBe(null);
    expect(Object.fromEntries(new URLSearchParams(await req.text()))).toEqual({
      grant_type: 'client_credentials',
      client_id: 'cli_test',
      client_secret: 'private-app-secret',
      scope: 'approval:task tenant:tenant:readonly'
    });
  });
  it.each([undefined, ''])(
    'treats missing/empty response scopes as no grant (%s)',
    async (scope) => {
      const f = fixture(() => Response.json(body({ scope })));
      expect((await exchangeFeishuAppToken(f.options)).grantedScopes).toEqual([]);
    }
  );
  it('refuses an empty requested scope set instead of obtaining all platform defaults', async () => {
    const f = fixture();
    f.options.requestedScopes = [];
    await expect(exchangeFeishuAppToken(f.options)).rejects.toMatchObject({
      code: 'feishu_app_token_input_invalid'
    });
    expect(f.requests).toHaveLength(0);
  });
  it('rejects unsolicited effective scopes instead of expanding the requested grant', async () => {
    const f = fixture(() => Response.json(body({ scope: 'approval:task drive:drive' })));
    await expect(exchangeFeishuAppToken(f.options)).rejects.toMatchObject({
      code: 'feishu_app_token_response_invalid'
    });
  });
  it.each([
    { expires_in: undefined },
    { expires_in: 0 },
    { expires_in: -1 },
    { expires_in: 7201 },
    { expires_in: 0.5 },
    { token_type: 'bearer' },
    { code: undefined },
    { error: 'invalid_grant' },
    { access_token: undefined, tenant_access_token: 'old-field' },
    { scope: null },
    { scope: 'approval:task\nother' },
    { access_token: 'token\r\nsecret' }
  ])('rejects invalid authoritative token metadata %j', async (patch) => {
    const f = fixture(() => Response.json(body(patch)));
    await expect(exchangeFeishuAppToken(f.options)).rejects.toMatchObject({
      code: 'feishu_app_token_response_invalid'
    });
    expect(f.requests).toHaveLength(1);
  });
  it('accepts JWT-sized credentials without deriving any unverified identity claims', async () => {
    const token = 'x'.repeat(8192) + '.body.signature';
    const f = fixture(() =>
      Response.json(body({ access_token: token, tenant_key: 'unverified', app_id: 'other-app' }))
    );
    const result = await exchangeFeishuAppToken(f.options);
    expect(result.credential).toEqual({ token });
    expect(result).not.toHaveProperty('tenantKey');
    expect(result).not.toHaveProperty('subject');
  });
  it('uses request-start time conservatively and rejects a token already expired during exchange', async () => {
    const f = fixture(() => {
      f.setNow(1_010_000);
      return Response.json(body());
    });
    expect((await exchangeFeishuAppToken(f.options)).expiresAt).toBe(
      new Date(4_600_000).toISOString()
    );
    const expired = fixture(() => {
      expired.setNow(4_600_000);
      return Response.json(body());
    });
    await expect(exchangeFeishuAppToken(expired.options)).rejects.toMatchObject({
      code: 'feishu_app_token_expired'
    });
  });
  it.each([
    [20068, 'feishu_app_scope_rejected'],
    [20069, 'feishu_app_inactive'],
    [20009, 'feishu_app_not_installed'],
    [20002, 'feishu_app_credentials_rejected'],
    [20050, 'feishu_app_token_unavailable']
  ])(
    'maps platform code %s without leaking request or response secrets',
    async (code, expected) => {
      const f = fixture(() =>
        Response.json(
          { code, error: 'private-app-secret', error_description: 'private response' },
          { status: 400 }
        )
      );
      const error = await exchangeFeishuAppToken(f.options).catch((e: unknown) => e);
      expect(error).toMatchObject({ code: expected });
      expect(String(error)).not.toContain('private');
      expect(f.requests).toHaveLength(1);
    }
  );
  it('bounds token responses and closes their streams', async () => {
    let cancelled = false;
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(new Uint8Array(256 * 1024 + 1));
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    await expect(exchangeFeishuAppToken(f.options)).rejects.toMatchObject({
      code: 'feishu_app_token_response_invalid'
    });
    expect(cancelled).toBe(true);
  });
  it('cancels pending response consumption without publishing a grant', async () => {
    let start!: () => void;
    const ready = new Promise<void>((r) => {
      start = r;
    });
    let cancelled = false;
    const f = fixture(
      () =>
        new Response(
          new ReadableStream({
            pull() {
              start();
            },
            cancel() {
              cancelled = true;
            }
          })
        )
    );
    const pending = exchangeFeishuAppToken(f.options);
    await ready;
    f.controller.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(cancelled).toBe(true);
  });
  it.each(['revoked', 'audit'] as const)(
    'uses the original authentication gateway boundary (%s)',
    async (mode) => {
      const ctx = new Context();
      const f = fixture();
      let prepared = false,
        sent = 0;
      const service = new EgressService(ctx, {
        auditRequired: true,
        auditSink: (entry) => {
          if (mode === 'audit' && entry.outcome === 'response') {
            f.controller.abort();
            throw new Error('private audit');
          }
        }
      });
      const gateway = service.bind({
        tenantId: 'isolated-tenant',
        connectionId: 'attempt:isolated',
        activity: 'authentication',
        refresh: false,
        provider: {
          ...feishuProviderDefinition(),
          transport: {
            async prepare() {
              prepared = true;
              return {
                async send() {
                  sent++;
                  return Response.json(body());
                }
              };
            }
          }
        },
        operation: {
          id: 'app-token',
          title: 'App token',
          version: '1',
          effect: 'none',
          requiredScopes: [],
          dataClasses: [],
          resourceType: 'authentication',
          inputSchema: {},
          timeoutMs: 1000
        },
        call: { runId: 'connections-auth', callId: 'isolated-attempt' },
        obligations: [],
        credential: {
          async read() {
            if (mode === 'revoked' && prepared) throw new Error('attempt revoked');
            return null;
          }
        }
      });
      try {
        const pending = exchangeFeishuAppToken({ ...f.options, fetch: gateway });
        if (mode === 'audit') {
          await expect(pending).rejects.toBeInstanceOf(EgressError);
          await expect(gateway.settle!()).rejects.toMatchObject({ code: 'egress_audit_failed' });
        } else {
          await expect(pending).rejects.toThrow();
          await gateway.settle!();
        }
        expect(sent).toBe(mode === 'revoked' ? 0 : 1);
      } finally {
        gateway.close?.();
        await ctx.fiber.dispose();
      }
    }
  );
});
