import { expect, it } from 'vitest';
import type { AuthStep } from '@keeco/contracts';
import { createDeviceCodeAuthMethod, type AttemptHandle } from '@keeco/connections';

const responseBody = () => ({
  device_code: 'private-device-code',
  user_code: 'ABCD-EFGH',
  verification_uri: 'https://accounts.example/device',
  verification_uri_complete: 'https://accounts.example/device?user_code=ABCD-EFGH',
  expires_in: 240,
  interval: 5
});
function fixture(
  options: { confidential?: boolean; basic?: boolean; secret?: string | null } = {}
) {
  const state = {
    body: responseBody() as Record<string, unknown>,
    status: 200,
    requests: [] as Request[],
    secretReads: 0
  };
  const secrets = new Map<string, unknown>();
  const handle: AttemptHandle & { step?: AuthStep } = {
    id: 'protocol-attempt',
    signal: new AbortController().signal,
    requestedScopes: ['calendar:calendar:read'],
    provider: Object.assign(
      {
        id: 'protocol',
        title: 'Protocol',
        appTypes: ['enterprise' as const],
        clientTypes: ['confidential' as const, 'public' as const],
        authMethods: ['device-code' as const],
        scopes: {},
        hooks: {},
        endpoints: {
          origins: ['https://accounts.example'],
          deviceCode: 'https://accounts.example/device_authorization',
          token: 'https://accounts.example/token'
        }
      },
      options.basic ? { deviceAuthorizationClientAuth: 'basic' as const } : {}
    ),
    app: {
      appId: 'protocol-app',
      providerId: 'protocol',
      appType: 'enterprise',
      clientType: options.confidential ? 'confidential' : 'public',
      tenantId: 'isolated',
      clientId: 'cli_protocol',
      redirectUris: [],
      status: 'active'
    },
    fetch: Object.assign(
      async (input: string | URL | Request, init?: RequestInit) => {
        state.requests.push(new Request(input, init));
        return Response.json(state.body, { status: state.status });
      },
      { boundOrigins: ['https://accounts.example'] }
    ),
    putSecret: async (key, value) => {
      secrets.set(key, value);
    },
    getSecret: async (key) => {
      if (key === 'client_secret') {
        state.secretReads++;
        return options.secret === undefined ? 'app-secret' : options.secret;
      }
      return secrets.get(key);
    }
  };
  const method = createDeviceCodeAuthMethod();
  return {
    state,
    handle,
    method,
    secrets,
    begin: async () => (handle.step = await method.begin(handle))
  };
}

it('authenticates confidential device initiation with Basic and token polling with the app secret', async () => {
  const f = fixture({ confidential: true, basic: true });
  const step = await f.begin();
  expect(step).toMatchObject({
    kind: 'show-code',
    userCode: 'ABCD-EFGH',
    verificationUri: responseBody().verification_uri_complete,
    intervalSec: 5
  });
  expect(JSON.stringify(step)).not.toMatch(/private-device-code|app-secret/);
  const request = f.state.requests[0]!;
  expect(request.headers.get('authorization')).toBe(
    `Basic ${Buffer.from('cli_protocol:app-secret').toString('base64')}`
  );
  expect(Object.fromEntries(new URLSearchParams(await request.text()))).toEqual({
    client_id: 'cli_protocol',
    scope: 'calendar:calendar:read'
  });
  f.state.body = { access_token: 'user-token', scope: 'calendar:calendar:read' };
  expect(await f.method.poll!(f.handle)).toMatchObject({ kind: 'completed' });
  expect(Object.fromEntries(new URLSearchParams(await f.state.requests[1]!.text()))).toEqual({
    client_id: 'cli_protocol',
    client_secret: 'app-secret',
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: 'private-device-code'
  });
  expect(f.state.requests[1]!.headers.get('authorization')).toBeNull();
});

it('never reads or sends an app secret for a public client', async () => {
  const f = fixture();
  await f.begin();
  f.state.body = { access_token: 'user-token' };
  await f.method.poll!(f.handle);
  expect(f.state.secretReads).toBe(0);
  for (const request of f.state.requests) {
    expect(request.headers.get('authorization')).toBeNull();
    expect(await request.text()).not.toContain('client_secret');
  }
});

it('refuses a confidential client without its stored secret before egress', async () => {
  const f = fixture({ confidential: true, basic: true, secret: null });
  await expect(f.begin()).rejects.toMatchObject({ code: 'client_secret_missing' });
  expect(f.state.requests).toEqual([]);
});

it.each([
  { error: 'access_denied' },
  { verification_uri_complete: 'https://attacker.example/verify' },
  { verification_uri_complete: 'javascript:alert(1)' },
  { verification_uri_complete: 'https://user:pass@accounts.example/verify' },
  { device_code: '' },
  { user_code: '' },
  { expires_in: undefined },
  { expires_in: 0 },
  { expires_in: -1 },
  { interval: 0 },
  { interval: 0.5 }
])('rejects invalid device challenges %j without persisting a code', async (patch) => {
  const f = fixture();
  f.state.body = { ...responseBody(), ...patch };
  await expect(f.begin()).rejects.toMatchObject({ code: 'device_authorization_invalid' });
  expect(f.secrets.has('device_code')).toBe(false);
});

it('persists increasing slow_down intervals in the returned public challenge without changing the code', async () => {
  const f = fixture();
  const original = await f.begin();
  f.state.body = { error: 'slow_down' };
  f.state.status = 400;
  const next = await f.method.poll!(f.handle);
  expect(next).toEqual({ ...original, intervalSec: 10 });
  f.handle.step = next as AuthStep;
  expect(await f.method.poll!(f.handle)).toEqual({ ...original, intervalSec: 15 });
});

it('stops polling an expired challenge before sending its device code', async () => {
  const f = fixture();
  const step = await f.begin();
  if (step.kind !== 'show-code') throw new Error('Expected device challenge');
  f.handle.step = { ...step, expiresAt: new Date(Date.now() - 1000).toISOString() };
  await expect(f.method.poll!(f.handle)).rejects.toMatchObject({ code: 'device_expired_token' });
  expect(f.state.requests).toHaveLength(1);
});

it.each([{}, { token: 'alias-only' }])(
  'rejects malformed successful polling responses %j',
  async (body) => {
    const f = fixture();
    await f.begin();
    f.state.body = body;
    await expect(f.method.poll!(f.handle)).rejects.toMatchObject({
      code: 'token_exchange_invalid'
    });
  }
);

it.each([429, 503])(
  'marks HTTP %s as recoverable without exposing the provider body',
  async (status) => {
    const f = fixture();
    await f.begin();
    f.state.status = status;
    f.state.body = {
      error: 'temporarily_unavailable',
      error_description: 'private-provider-detail'
    };
    await expect(f.method.poll!(f.handle)).rejects.toMatchObject({
      code: 'token_exchange_unavailable',
      retryable: true
    });
  }
);
