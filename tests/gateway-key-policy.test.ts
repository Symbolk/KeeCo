import Fastify from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { registerGatewayRoutes } from '../apps/api/src/gateway.js';
import { configSchema } from '@keeco/config';

const cleanup: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0)) await close();
});

async function world(scopes: Record<string, unknown>, native = true) {
  const app = Fastify();
  cleanup.push(() => app.close());
  let calls = 0;
  registerGatewayRoutes(app, {
    keys: {
      verify: async () => ({ id: 'key', tenantId: 'tenant', userId: 'user', scopes })
    } as never,
    modelCall: async () => {
      calls++;
      return { content: 'ok' };
    },
    ...(native
      ? {
          nativeCall: async () => {
            calls++;
            return {
              status: 200,
              headers: { 'content-type': 'application/json' },
              body: new Response('{}').body!
            };
          }
        }
      : {}),
    listAuthorizedModels: async () => [
      { id: 'allowed', name: 'Allowed' },
      { id: 'denied', name: 'Denied' }
    ]
  });
  return { app, calls: () => calls };
}

describe('application and Coding key scope enforcement', () => {
  it.each([true, false])(
    'rejects a model outside key scope before calling upstream (native=%s)',
    async (native) => {
      const w = await world({ models: ['allowed'] }, native);
      const r = await w.app.inject({
        method: 'POST',
        url: '/api/gateway/v1/chat/completions',
        headers: { authorization: 'Bearer test' },
        payload: { model: 'denied', messages: [{ role: 'user', content: 'hello' }] }
      });
      expect(r.statusCode, r.body).toBe(403);
      expect(w.calls()).toBe(0);
    }
  );
  it('filters discovery, allows the original model and refuses an unauthorized protocol', async () => {
    const w = await world({ models: ['allowed'], endpoints: ['responses'] });
    const headers = { authorization: 'Bearer test' };
    expect(
      (await w.app.inject({ url: '/api/gateway/v1/models', headers }))
        .json()
        .data.map((m: { id: string }) => m.id)
    ).toEqual(['allowed']);
    expect(
      (
        await w.app.inject({
          method: 'POST',
          url: '/api/gateway/v1/responses',
          headers,
          payload: { model: 'allowed', input: 'hello' }
        })
      ).statusCode
    ).toBe(200);
    expect(
      (
        await w.app.inject({
          method: 'POST',
          url: '/api/gateway/anthropic/v1/messages',
          headers,
          payload: { model: 'allowed', messages: [] }
        })
      ).statusCode
    ).toBe(403);
    expect(w.calls()).toBe(1);
  });
  it('checks the actual multipart model and path model, not a JSON-only precheck', async () => {
    const w = await world({ models: ['allowed'] });
    const boundary = 'scope-boundary';
    const r = await w.app.inject({
      method: 'POST',
      url: '/api/gateway/v1/images/edits',
      headers: {
        authorization: 'Bearer test',
        'content-type': `multipart/form-data; boundary=${boundary}`
      },
      payload: `--${boundary}\r\nContent-Disposition: form-data; name="model"\r\n\r\ndenied\r\n--${boundary}--\r\n`
    });
    expect(r.statusCode, r.body).toBe(403);
    const path = await w.app.inject({
      method: 'POST',
      url: '/api/gateway/v1/models/denied:generateContent',
      headers: { authorization: 'Bearer test' },
      payload: { model: 'allowed', contents: [] }
    });
    expect(path.statusCode, path.body).toBe(403);
    expect(w.calls()).toBe(0);
  });
  it('rejects a short legacy verifier secret at configuration load', () => {
    expect(configSchema.safeParse({ gateway: { legacyKeyPepper: 'short' } }).success).toBe(false);
    expect(configSchema.safeParse({ gateway: { legacyKeyPepper: 'x'.repeat(32) } }).success).toBe(
      true
    );
  });
});
