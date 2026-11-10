import { expect, it } from 'vitest';
import Fastify from 'fastify';
import helmet from '@fastify/helmet';
import { registerHtmlRenderer } from '../apps/api/src/html-renderer.js';

it('isolates file execution without relaxing the application CSP or storing file content', async () => {
  const app = Fastify();
  try {
    await app.register(helmet);
    registerHtmlRenderer(app);
    app.get('/app', () => 'application');
    const frame = await app.inject('/api/self/v1/files/render-html');
    expect(frame.statusCode).toBe(200);
    expect(frame.headers['content-security-policy']).toContain('sandbox allow-scripts');
    expect(frame.headers['content-security-policy']).not.toContain('allow-same-origin');
    expect(frame.headers['content-security-policy']).toContain("connect-src 'none'");
    expect(frame.headers['content-security-policy']).toContain("frame-src 'none'");
    expect(frame.headers['content-security-policy']).toContain("script-src-attr 'unsafe-inline'");
    expect(frame.body).toContain('event.source !== parent');
    expect(frame.headers['cache-control']).toBe('no-store');
    expect((await app.inject('/app')).headers['content-security-policy']).toContain(
      "script-src-attr 'none'"
    );
  } finally {
    await app.close();
  }
});
