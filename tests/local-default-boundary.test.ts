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
});
