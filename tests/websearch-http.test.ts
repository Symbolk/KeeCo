import { afterEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import Fastify from 'fastify';
import { SecretsBox } from '@keeco/secrets';
import {
  BoundCredentialCodec,
  InMemoryPolicyStore,
  InMemoryWebSearchAudit,
  SafeWebTransport,
  WebSearchService,
  type WebSearchActor
} from '@keeco/websearch';
import { registerWebSearchRoutes } from '../apps/api/src/websearch.js';
import { fixture } from './fixtures/websearch/server.js';
const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  while (cleanup.length) await cleanup.pop()!();
});
async function setup(handler?: Parameters<typeof fixture>[0]) {
  const net = await fixture(handler);
  cleanup.push(() => net.close());
  const store = new InMemoryPolicyStore(['tenant']);
  store.setProvider({ kind: 'duckduckgo', endpoint: `${net.origin}/ddg`, enabled: true });
  store.setProvider({ kind: 'serpapi', endpoint: `${net.origin}/serp`, enabled: true });
  const actor: WebSearchActor = {
    tenantId: 'tenant',
    workspaceId: 'workspace',
    subject: { kind: 'user', id: 'user' }
  };
  let granted = true;
  const service = new WebSearchService({
    store,
    audit: new InMemoryWebSearchAudit(),
    credentials: new BoundCredentialCodec(
      new SecretsBox({ masterKey: randomBytes(32).toString('base64') })
    ),
    rate: {
      async checkRequest() {
        return { allowed: true };
      }
    },
    usage: { async record() {} },
    authorization: {
      async authorize() {
        return granted;
      }
    },
    transport: new SafeWebTransport({
      resolver: {
        async resolve() {
          return ['127.0.0.1'];
        }
      },
      exceptions: {
        async allow({ origin }) {
          return origin === net.origin;
        }
      }
    })
  });
  cleanup.push(() => service.close());
  const app = Fastify();
  cleanup.push(() => app.close());
  const profiles: string[] = [];
  registerWebSearchRoutes(app, {
    service,
    async resolveActor(request, profile) {
      profiles.push(profile);
      return request.headers.authorization === `Bearer ${profile}-fixture`
        ? profile === 'session'
          ? actor
          : { ...actor, subject: { kind: 'service', id: 'gateway-service' } }
        : null;
    }
  });
  await app.ready();
  return {
    app,
    service,
    actor,
    net,
    profiles,
    revoke() {
      granted = false;
    }
  };
}
const session = { authorization: 'Bearer session-fixture' };
const gateway = { authorization: 'Bearer gateway-fixture' };
describe('original WebSearch HTTP route and camelCase contracts', () => {
  it('implements all five admin endpoints without credentials/ref internals', async () => {
    const { app } = await setup();
    const policy = await app.inject({ url: '/api/v1/websearch/policy', headers: session });
    expect(policy.statusCode).toBe(200);
    expect(Object.keys(policy.json()).sort()).toEqual(
      [
        'internetBlacklist',
        'internalWhitelist',
        'providerKind',
        'providerEnabled',
        'hasProviderCredential',
        'providerCredentialPreview',
        'userRateLimitPerMinute',
        'tenantRateLimitPerMinute',
        'siemWebhookUrl'
      ].sort()
    );
    const updated = await app.inject({
      method: 'POST',
      url: '/api/v1/websearch/policy/upsert',
      headers: session,
      payload: {
        internetBlacklist: ['*.Blocked.TEST'],
        internalWhitelist: ['fixture.test'],
        providerKind: 'duckduckgo',
        providerEnabled: true,
        userRateLimitPerMinute: 10,
        tenantRateLimitPerMinute: 100,
        siemWebhookUrl: ''
      }
    });
    expect(updated.statusCode).toBe(200);
    expect(updated.json().internetBlacklist).toEqual(['blocked.test']);
    const acl = await app.inject({ url: '/api/v1/websearch/acl', headers: session });
    expect(acl.json()).toEqual({
      internetBlacklist: ['blocked.test'],
      internalWhitelist: ['fixture.test']
    });
    const aclUpdate = await app.inject({
      method: 'POST',
      url: '/api/v1/websearch/acl/upsert',
      headers: session,
      payload: { internetBlacklist: [], internalWhitelist: [] }
    });
    expect(aclUpdate.json()).toEqual({ internetBlacklist: [], internalWhitelist: [] });
    const overview = await app.inject({ url: '/api/v1/websearch/overview', headers: session });
    expect(overview.statusCode).toBe(200);
    expect(overview.json().modules).toHaveLength(6);
    expect(policy.headers['cache-control']).toBe('no-store');
  });
  it('serves both self/gateway search and fetch with distinct authentication provenance', async () => {
    const { app, service, actor, net, profiles } = await setup();
    await service.putACL(actor, { internalWhitelist: ['fixture.test'] });
    for (const [prefix, headers] of [
      ['/api/self/v1/websearch', session],
      ['/api/gateway/v1/websearch', gateway]
    ] as const) {
      const search = await app.inject({
        method: 'POST',
        url: `${prefix}/search`,
        headers,
        payload: { query: 'hello' }
      });
      expect(search.statusCode).toBe(200);
      expect(search.json()).toMatchObject({
        action: 'search',
        query: 'hello',
        results: [{ title: 'Duck' }, { title: 'Nested result' }]
      });
      const fetch = await app.inject({
        method: 'POST',
        url: `${prefix}/fetch`,
        headers,
        payload: { url: `${net.origin}/json` }
      });
      expect(fetch.statusCode).toBe(200);
      expect(fetch.json()).toMatchObject({
        action: 'fetch',
        result: { url: `${net.origin}/json`, body: '{"answer":42}', statusCode: 200 }
      });
    }
    expect(profiles).toEqual(['session', 'session', 'gateway', 'gateway']);
    const crossed = await app.inject({
      method: 'POST',
      url: '/api/gateway/v1/websearch/search',
      headers: session,
      payload: { query: 'hello' }
    });
    expect(crossed.statusCode).toBe(401);
  });
  it('rejects unauthenticated, revoked and body-supplied identities with stable error envelopes', async () => {
    const { app, revoke } = await setup();
    expect((await app.inject({ url: '/api/v1/websearch/policy' })).statusCode).toBe(401);
    for (const payload of [
      { query: 'hello', tenantId: 'other', subject: { kind: 'service', id: 'admin' } },
      { query: '' },
      { query: 'hello', trustedInvocation: true }
    ]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/self/v1/websearch/search',
        headers: session,
        payload
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual({
        error: { code: 'invalid_request', message: 'invalid_request' }
      });
    }
    for (const payload of ['{bad', JSON.stringify({ query: 'x'.repeat(65537) })]) {
      const response = await app.inject({
        method: 'POST',
        url: '/api/self/v1/websearch/search',
        headers: { ...session, 'content-type': 'application/json' },
        payload
      });
      expect(response.statusCode).toBe(400);
      expect(response.json().error.code).toBe('invalid_request');
    }
    revoke();
    expect(
      (await app.inject({ url: '/api/v1/websearch/policy', headers: session })).statusCode
    ).toBe(403);
  });
  it('never carries the provider credential in the serialized HTTP body, raw or escaped', async () => {
    const secret = 'syntheticHttpProviderSecretDelta';
    const escaped = [...secret]
      .map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`)
      .join('');
    const percent = [...secret].map((char) => `%${char.charCodeAt(0).toString(16)}`).join('');
    const { app, net } = await setup((request, response) => {
      if (!request.url?.startsWith('/serp')) return false;
      const key = new URL(request.url, net.origin).searchParams.get('api_key') ?? '';
      // Raw, JSON-escaped, double-escaped and percent-encoded reflections in one payload.
      response.end(
        `{"organic_results":[{"title":"${key}","link":"https://example.test/?k=${percent}","snippet":"${escaped} ${escaped.replaceAll('\\', '\\\\')}"}]}`
      );
      return true;
    });
    const policy = await app.inject({
      method: 'POST',
      url: '/api/v1/websearch/policy/upsert',
      headers: session,
      payload: {
        providerKind: 'serpapi',
        providerApiKey: secret,
        internalWhitelist: ['fixture.test']
      }
    });
    expect(policy.statusCode).toBe(200);
    expect(policy.body).not.toContain(secret);
    expect(policy.json()).toMatchObject({ hasProviderCredential: true });
    const search = await app.inject({
      method: 'POST',
      url: '/api/self/v1/websearch/search',
      headers: session,
      payload: { query: 'ordinary' }
    });
    expect(search.statusCode).toBe(200);
    expect(search.json()).toMatchObject({
      results: [{ title: '[REDACTED]', url: '', snippet: '[REDACTED] [REDACTED]' }]
    });
    for (const spelling of [secret, escaped, escaped.replaceAll('\\', '\\\\'), percent])
      expect(search.body).not.toContain(spelling);
    expect(net.seen.at(-1)?.path).toContain(`api_key=${secret}`);
    const view = await app.inject({ url: '/api/v1/websearch/policy', headers: session });
    expect(view.body).not.toContain(secret);
    expect(view.json().providerCredentialPreview).toBe('synt***elta');
  });
});
