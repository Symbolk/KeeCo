import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { AccountIdentityService } from '@keeco/identity';
import {
  registerLocalDefaultAuth,
  assertRuntimeIdentityStorage
} from '../apps/api/src/local-default-auth.js';

describe('local default startup boundary', () => {
  it('does not expose the identity-free test composition through runtime entrypoints', () => {
    expect(() => assertRuntimeIdentityStorage(null)).toThrow('Persistent identity storage');
    expect(() => assertRuntimeIdentityStorage({})).not.toThrow();
  });
  it.each([
    { host: '0.0.0.0', origin: 'http://127.0.0.1:4310' },
    { host: '127.0.0.1', origin: 'https://cloud.example.test' },
    { host: '127.0.0.1', origin: 'http://127.0.0.1:4310/proxy' },
    { host: '127.0.0.1', origin: 'http://user@127.0.0.1:4310' }
  ])('refuses unsafe local deployment $host $origin', async ({ host, origin }) => {
    const app = Fastify();
    try {
      expect(() =>
        registerLocalDefaultAuth(app, {
          mode: 'local-default',
          host,
          origin,
          accounts: {} as AccountIdentityService,
          cookie: { name: 'isolated', secure: false }
        })
      ).toThrow('loopback-only');
    } finally {
      await app.close();
    }
  });
  it('requires persistent identity instead of silently bypassing authentication', async () => {
    const app = Fastify();
    try {
      expect(() =>
        registerLocalDefaultAuth(app, {
          mode: 'local-default',
          host: '127.0.0.1',
          origin: 'http://127.0.0.1:4310',
          accounts: null,
          cookie: { name: 'isolated', secure: false }
        })
      ).toThrow('persistent identity');
    } finally {
      await app.close();
    }
  });
  it('accepts explicit local proxy origins but rejects cross-origin and remote requests', async () => {
    const app = Fastify();
    registerLocalDefaultAuth(app, {
      mode: 'local-default',
      host: '127.0.0.1',
      origin: 'http://127.0.0.1:4310',
      additionalOrigins: ['http://127.0.0.1:8080', 'http://localhost:8080'],
      accounts: {} as AccountIdentityService,
      cookie: { name: 'isolated', secure: false }
    });
    app.get('/probe', async () => ({ ok: true }));
    try {
      for (const host of ['127.0.0.1:8080', 'localhost:8080']) {
        expect(
          (await app.inject({ url: '/probe', headers: { host, origin: `http://${host}` } }))
            .statusCode
        ).toBe(200);
      }
      for (const headers of [
        { host: '127.0.0.1:8080', origin: 'https://external.example' },
        { host: '127.0.0.1:8080', origin: 'http://127.0.0.1:4310' },
        { host: '127.0.0.1:8081' },
        { host: '127.0.0.1:8080', 'x-forwarded-for': '203.0.113.1' }
      ])
        expect((await app.inject({ url: '/probe', headers })).statusCode).toBe(403);
      expect(
        (
          await app.inject({
            url: '/probe',
            remoteAddress: '203.0.113.1',
            headers: { host: '127.0.0.1:8080' }
          })
        ).statusCode
      ).toBe(403);
    } finally {
      await app.close();
    }
  });

  it('does not apply the local-only origin policy to a managed host', async () => {
    const app = Fastify();
    try {
      registerLocalDefaultAuth(app, {
        mode: 'managed',
        host: '0.0.0.0',
        origin: 'https://managed.example',
        accounts: {} as AccountIdentityService,
        cookie: { name: 'isolated', secure: true }
      });
      expect((await app.inject({ url: '/api/public/v1/auth-mode' })).json()).toEqual({
        mode: 'managed'
      });
    } finally {
      await app.close();
    }
  });
});
