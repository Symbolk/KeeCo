import { runInNewContext } from 'node:vm';
import { createServer } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  allowHttpDevelopmentSessionCookies,
  localDevelopmentEntryPlugin,
  resolveApiProxyTarget
} from './apiProxyTarget';

describe('personal-local development entry', () => {
  async function visit(hostOrigin: string | null, page: string) {
    const server = await createServer({
      configFile: false,
      plugins: [localDevelopmentEntryPlugin(hostOrigin)],
      server: { middlewareMode: true, hmr: false },
      appType: 'custom'
    });
    try {
      const html = await server.transformIndexHtml('/profile', '<html><head></head></html>');
      const location = new URL(page);
      let destination = page;
      const context = {
        location: {
          origin: location.origin,
          pathname: location.pathname,
          search: location.search,
          hash: location.hash,
          replace: (url: string) => {
            destination = url;
          }
        }
      };
      for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)) {
        if (!match[1].includes('src=')) runInNewContext(match[2], context);
      }
      return destination;
    } finally {
      await server.close();
    }
  }

  it('opens the host browser origin from the Vite port while preserving navigation', async () => {
    expect(
      await visit('http://127.0.0.1:4310', 'http://localhost:5173/profile?tab=device#details')
    ).toBe('http://keeco-4310.localhost:4310/profile?tab=device#details');
  });

  it.each(['http://127.0.0.1:4310', 'http://keeco-4310.localhost:4310'])(
    'does not redirect pages already served through the host at %s',
    async (origin) => {
      expect(await visit('http://127.0.0.1:4310', origin + '/profile')).toBe(origin + '/profile');
    }
  );

  it('leaves account-backed Web development on its own origin', async () => {
    expect(await visit(null, 'http://localhost:5173/profile')).toBe(
      'http://localhost:5173/profile'
    );
  });
});

describe('development API proxy contract', () => {
  it('resolves HTTP(S) targets and rejects non-HTTP or relative targets', () => {
    expect(resolveApiProxyTarget(' https://api.example.com/ ')).toBe('https://api.example.com');
    for (const target of ['', '/api', 'file:///tmp/api', 'ws://localhost', 'invalid']) {
      expect(() => resolveApiProxyTarget(target)).toThrow('absolute HTTP(S)');
    }
  });

  it('keeps session protections while adapting Secure for the HTTP development origin', () => {
    const response = {
      headers: {
        'set-cookie': [
          'session=value; Secure; HttpOnly; SameSite=Lax; Path=/',
          'other=value; secure'
        ],
        'cache-control': 'public'
      }
    };
    allowHttpDevelopmentSessionCookies({
      on(event, listener) {
        expect(event).toBe('proxyRes');
        listener(response);
      }
    });
    expect(response.headers['set-cookie']).toEqual([
      'session=value; HttpOnly; SameSite=Lax; Path=/',
      'other=value'
    ]);
    expect(response.headers['cache-control']).toBe('no-store');
  });
});
