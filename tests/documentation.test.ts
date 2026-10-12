import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema } from '@keeco/config';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

const cleanup: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function fixture(dev = false) {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-docs-'));
  cleanup.push(() => rm(directory, { recursive: true, force: true }));
  const docs = join(directory, 'documentation');
  const ui = join(directory, 'ui');
  await mkdir(join(docs, 'app/coding-agent'), { recursive: true });
  await mkdir(join(docs, 'assets'), { recursive: true });
  await mkdir(ui);
  await writeFile(join(docs, 'index.html'), '<html>Documentation home</html>');
  await writeFile(join(docs, 'app/coding-agent.html'), '<html>Coding Agent guide</html>');
  await writeFile(join(docs, 'app/coding-agent/codex.html'), '<html>Codex tutorial</html>');
  await writeFile(join(docs, 'assets/main.js'), '/* documentation asset */');
  await writeFile(join(docs, '.private'), 'never expose');
  await writeFile(join(directory, 'outside.txt'), 'outside documentation root');
  await symlink(join(directory, 'outside.txt'), join(docs, 'assets/outside.txt'));
  await writeFile(join(ui, 'index.html'), '<html>Product SPA</html>');
  const identity = new IdentityService({
    store: new InMemoryIdentityStore(),
    tenantId: 'docs-unit',
    sessionTtlMs: 60_000,
    rememberMeTtlMs: 60_000,
    throttle: new LoginThrottle({ maxAttempts: 10, lockoutMs: 1000 })
  });
  await identity.createUser({
    email: 'docs@example.test',
    displayName: 'Docs',
    password: 'documentation-test-password'
  });
  const login = await identity.login({
    email: 'docs@example.test',
    password: 'documentation-test-password',
    ip: null,
    userAgent: null
  });
  if (!login.ok) throw new Error('Fixture login failed');
  const config = configSchema.parse({
    logging: { level: 'silent' },
    identity: { cookieName: 'docs_unit' },
    ...(dev ? { dev: { ui: { upstream: 'http://127.0.0.1:9' } } } : {})
  });
  const { app } = await buildApp(config, {
    identity,
    uiDirectory: ui,
    documentationDirectory: docs
  });
  cleanup.push(() => app.close());
  return {
    app,
    identity,
    token: login.sessionToken,
    headers: { cookie: `docs_unit=${login.sessionToken}`, accept: 'text/html' }
  };
}

describe('authenticated documentation site', () => {
  for (const dev of [false, true])
    it(`serves docs and assets independently of the ${dev ? 'dev proxy' : 'SPA'}`, async () => {
      const { app, headers } = await fixture(dev);
      for (const url of ['/docs', '/docs/'])
        expect((await app.inject({ url, headers })).body, url).toContain('Documentation home');
      for (const url of [
        '/docs/app/coding-agent',
        '/docs/app/coding-agent/',
        '/docs/app/coding-agent?section=codex'
      ]) {
        const response = await app.inject({ url, headers });
        expect(response.statusCode, url + response.body).toBe(200);
        expect(response.body).toContain('Coding Agent guide');
        expect(response.headers['cache-control']).toContain('no-store');
      }
      expect((await app.inject({ url: '/docs/app/coding-agent/codex', headers })).body).toContain(
        'Codex tutorial'
      );
      expect((await app.inject({ url: '/docs/assets/main.js', headers })).body).toContain(
        'documentation asset'
      );
      const head = await app.inject({ method: 'HEAD', url: '/docs/app/coding-agent', headers });
      expect(head.statusCode).toBe(200);
      expect(head.body).toBe('');
      for (const url of [
        '/docs/missing',
        '/docs/assets/missing.js',
        '/docs/.private',
        '/docs/%2eprivate',
        '/docs/assets/outside.txt',
        '/docs/assets/%2e%2e%2f%2e%2e%2foutside.txt',
        '/docs-site/old',
        '/api/missing'
      ]) {
        expect((await app.inject({ url, headers })).statusCode, url).toBe(404);
      }
      const legacy = await app.inject({ url: '/docs/app/aaas', headers });
      expect(legacy.statusCode).toBe(308);
      expect(legacy.headers.location).toBe('/docs/app/agent-catalog');
    });
  it('protects HTML and assets and rejects revoked sessions', async () => {
    const { app, identity, token, headers } = await fixture();
    for (const url of ['/docs', '/docs/app/coding-agent', '/docs/assets/main.js']) {
      expect((await app.inject({ url })).statusCode).toBe(401);
      expect((await app.inject({ url, headers: { cookie: 'docs_unit=invalid' } })).statusCode).toBe(
        401
      );
    }
    await identity.logout(token);
    expect((await app.inject({ url: '/docs/app/coding-agent', headers })).statusCode).toBe(401);
  });
  it('fails closed without an identity service', async () => {
    const { app } = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => app.close());
    expect((await app.inject('/docs/app/coding-agent')).statusCode).toBe(401);
  });
});
