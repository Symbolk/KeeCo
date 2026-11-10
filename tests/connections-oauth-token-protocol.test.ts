import { expect, it } from 'vitest';
import {
  createDeviceCodeAuthMethod,
  createOAuthPkceAuthMethod,
  type AttemptHandle
} from '@keeco/connections';

function attempt(body: Record<string, unknown>): AttemptHandle {
  const secrets = new Map<string, unknown>([
    ['state', 'state'],
    ['verifier', 'verifier'],
    ['redirect_uri', 'https://callback.example/'],
    ['device_code', 'device-code']
  ]);
  return {
    id: 'protocol-attempt',
    signal: new AbortController().signal,
    requestedScopes: ['read'],
    step: {
      kind: 'show-code',
      userCode: 'CODE',
      verificationUri: 'https://provider.example/device',
      intervalSec: 5,
      expiresAt: new Date(Date.now() + 60_000).toISOString()
    },
    provider: {
      id: 'protocol',
      title: 'Protocol',
      appTypes: ['product'],
      clientTypes: ['public'],
      authMethods: ['oauth-pkce', 'device-code'],
      scopes: {},
      hooks: {},
      endpoints: { origins: ['https://provider.example'], token: 'https://provider.example/token' }
    },
    app: {
      appId: 'protocol-app',
      providerId: 'protocol',
      appType: 'product',
      clientType: 'public',
      tenantId: null,
      clientId: 'public-client',
      redirectUris: ['https://callback.example/'],
      status: 'active'
    },
    fetch: Object.assign(async () => Response.json(body), {
      boundOrigins: ['https://provider.example']
    }),
    putSecret: async (key, value) => {
      secrets.set(key, value);
    },
    getSecret: async (key) => secrets.get(key)
  };
}

const methods = [
  [
    'authorization-code',
    (body: Record<string, unknown>) =>
      createOAuthPkceAuthMethod().continue(attempt(body), {
        kind: 'callback',
        query: { state: 'state', code: 'code' }
      })
  ],
  [
    'device-code',
    (body: Record<string, unknown>) => createDeviceCodeAuthMethod().poll!(attempt(body))
  ]
] as const;

for (const [name, complete] of methods) {
  it(`${name} keeps explicit empty scope and standard omitted scope distinct`, async () => {
    expect(await complete({ access_token: 'canonical', scope: '' })).toMatchObject({
      kind: 'completed',
      grantedScopes: [],
      expiresAt: null
    });
    expect(await complete({ access_token: 'canonical' })).toMatchObject({
      kind: 'completed',
      grantedScopes: ['read'],
      expiresAt: null
    });
    expect(
      await complete({ access_token: 'canonical', scope: 'read', expires_in: 60 })
    ).toMatchObject({ kind: 'completed', grantedScopes: ['read'], expiresAt: expect.any(String) });
  });
  it.each(['accessToken', 'token'])(
    `${name} rejects a conflicting %s before completion`,
    async (alias) => {
      await expect(
        complete({ access_token: 'canonical', [alias]: 'different' })
      ).rejects.toMatchObject({ code: 'token_exchange_invalid' });
    }
  );
}

it('authorization-code does not accept an alias-only or ID-token-only response as an API grant', async () => {
  for (const body of [
    { token: 'alias-only' },
    { accessToken: 'alias-only' },
    { id_token: 'identity-only' }
  ])
    await expect(methods[0][1](body)).rejects.toMatchObject({ code: 'token_exchange_invalid' });
});

it('device-code retains pending state, increases slow-down interval and refuses an ID token as an API grant', async () => {
  expect(await methods[1][1]({ error: 'authorization_pending' })).toEqual({ kind: 'waiting' });
  expect(await methods[1][1]({ error: 'slow_down' })).toMatchObject({
    kind: 'show-code',
    intervalSec: 10,
    userCode: 'CODE'
  });
  await expect(methods[1][1]({ id_token: 'identity-only' })).rejects.toMatchObject({
    code: 'token_exchange_invalid'
  });
});
