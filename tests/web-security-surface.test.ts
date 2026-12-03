import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { downloadPublisherPath, type DownloadPublisher } from '@keeco/contracts/download-publisher';
import {
  registerSecuritySurface,
  selectDownloadPublisher
} from '../apps/api/src/composition/web/security-surface.js';

const publisher: DownloadPublisher = {
  origin: 'https://downloads.example.com',
  channel: 'stable',
  mobilePlatforms: []
};

describe('selectDownloadPublisher', () => {
  it('matches the configured host case-insensitively and strips :443', () => {
    expect(
      selectDownloadPublisher(publisher, 'downloads.example.com', 'Downloads.Example.COM:443')
    ).toBe(publisher);
  });

  it('refuses a foreign host, a missing host and a missing publisher', () => {
    expect(
      selectDownloadPublisher(publisher, 'downloads.example.com', 'evil.example.com')
    ).toBeNull();
    expect(selectDownloadPublisher(publisher, 'downloads.example.com', undefined)).toBeNull();
    expect(selectDownloadPublisher(null, null, 'downloads.example.com')).toBeNull();
  });
});

describe('registerSecuritySurface', () => {
  it('sets CSP without HSTS and serves the publisher only to the matching host', async () => {
    const app = Fastify({ logger: false });
    await registerSecuritySurface(app, { publisher, devUi: null });
    app.get('/probe', async () => ({ ok: true }));
    try {
      const matched = await app.inject({
        url: '/probe',
        headers: { host: 'downloads.example.com' }
      });
      expect(matched.statusCode).toBe(200);
      const csp = String(matched.headers['content-security-policy']);
      expect(csp).toContain("connect-src 'self' https://downloads.example.com/downloads/desktop/");
      expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval';");
      expect(matched.headers['strict-transport-security']).toBeUndefined();

      const foreign = await app.inject({ url: '/probe', headers: { host: 'other.example.com' } });
      expect(String(foreign.headers['content-security-policy'])).toContain("connect-src 'self';");

      const published = await app.inject({
        url: downloadPublisherPath,
        headers: { host: 'downloads.example.com' }
      });
      expect(published.json()).toEqual({ publisher });
      const notPublished = await app.inject({
        url: downloadPublisherPath,
        headers: { host: 'other.example.com' }
      });
      expect(notPublished.json()).toEqual({ publisher: null });
    } finally {
      await app.close();
    }
  });

  it('allows the dev UI websocket and inline script only with a dev upstream', async () => {
    const app = Fastify({ logger: false });
    await registerSecuritySurface(app, {
      publisher: null,
      devUi: new URL('http://127.0.0.1:9901')
    });
    app.get('/probe', async () => ({ ok: true }));
    try {
      const response = await app.inject({ url: '/probe' });
      const csp = String(response.headers['content-security-policy']);
      expect(csp).toContain('ws://127.0.0.1:9901');
      expect(csp).toContain('wss://127.0.0.1:9901');
      expect(csp).toContain("script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline';");
      expect(csp).toContain("connect-src 'self' ws://127.0.0.1:9901 wss://127.0.0.1:9901;");
    } finally {
      await app.close();
    }
  });
});
