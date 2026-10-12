import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import pg from 'pg';
import { createServer } from 'node:http';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';

const seed = await loadConfig(process.env.DOCS_TEST_CONFIG ?? '.local/test-database.yaml');
const url = new URL(seed.database.connectionString);
assert.ok(
  (url.hostname === '127.0.0.1' && url.port === '55432') ||
    (url.hostname === 'keeco-documentation-test-db' &&
      url.pathname === '/keeco_documentation_test'),
  'Documentation acceptance requires the dedicated test database'
);
const suffix = randomBytes(6).toString('hex');
const name = `keeco_documentation_test_${suffix}`;
const schema = `documentation_${suffix}`;
const cookieName = `documentation_${suffix}`;
const admin = new pg.Pool({ connectionString: url.toString() });
const report = { verified: false, databaseRemoved: false, attachmentsRemoved: false };
let app,
  documentationHost,
  pool,
  directory,
  bootstrap,
  created = false;
let stop;
const stopped = new Promise((resolve) => {
  stop = resolve;
});
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  url.pathname = `/${name}`;
  const database = {
    ...seed.database,
    connectionString: url.toString(),
    schema,
    maxConnections: 8
  };
  pool = createPool(database, () => {});
  await migrate(pool, 'migrations', schema);
  directory = await mkdtemp(join(tmpdir(), 'keeco-documentation-'));
  ({ app } = await buildApp(
    configSchema.parse({
      database,
      artifacts: { directory },
      identity: { cookieName },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      logging: { level: 'silent' }
    })
  ));
  let browserCookie;
  const registration = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: {
      email: 'documentation@example.test',
      password: randomBytes(24).toString('base64url')
    }
  });
  assert.equal(registration.statusCode, 201, registration.body);
  browserCookie = String(registration.headers['set-cookie']);
  const cookie = browserCookie.split(';')[0];
  const headers = { cookie, accept: 'text/html' };
  if (process.argv.includes('--bridge')) {
    const { buildDocumentationHost } = await import('../maintenance/documentation-host.mjs');
    await app.listen({ host: '127.0.0.1', port: 0 });
    documentationHost = await buildDocumentationHost({
      upstream: 'http://127.0.0.1:' + app.server.address().port,
      release: 'isolated-documentation-test'
    });
    report.authenticationBridge = true;
  }
  const site = documentationHost ?? app;
  for (const path of ['/docs', '/docs/app/coding-agent', '/docs/assets/missing.js']) {
    assert.equal((await site.inject(path)).statusCode, 401);
    assert.equal(
      (await site.inject({ url: path, headers: { cookie: `${cookieName}=invalid` } })).statusCode,
      401
    );
  }
  async function files(root) {
    const entries = await readdir(root, { withFileTypes: true });
    return (
      await Promise.all(
        entries.map((e) => (e.isDirectory() ? files(join(root, e.name)) : [join(root, e.name)]))
      )
    ).flat();
  }
  const builtFiles = await files('dist/documentation');
  const pages = builtFiles.filter((p) => p.endsWith('.html'));
  const assets = new Set(
    builtFiles
      .map((file) => relative('dist/documentation', file))
      .filter((file) => file.startsWith('assets/'))
      .map((file) => `/docs/${file}`)
  );
  for (const page of pages) {
    const rel = relative('dist/documentation', page);
    const route = '/docs/' + (rel === 'index.html' ? '' : rel.replace(/\.html$/, ''));
    const response = await site.inject({ url: route, headers });
    assert.equal(response.statusCode, 200, route);
    assert.match(String(response.headers['content-type']), /text\/html/);
    assert.ok(!response.body.includes('src="/assets/'), 'Must not serve product SPA');
    assert.ok(
      !/<script>([\s\S]*?)<\/script>/.test(response.body),
      'Inline executable scripts violate CSP'
    );
    for (const m of response.body.matchAll(/(?:src|href)="(\/docs\/assets\/[^"?#]+)/g))
      assets.add(m[1]);
  }
  for (const url of assets)
    assert.equal((await site.inject({ url, headers })).statusCode, 200, url);
  for (const url of [
    '/docs/missing',
    '/docs/.env',
    '/docs/assets/missing.js',
    '/docs-site/old',
    '/api/missing'
  ]) {
    assert.equal((await site.inject({ url, headers })).statusCode, 404, url);
  }
  assert.equal((await site.inject({ url: '/docs/app/coding-agent/', headers })).statusCode, 200);
  const head = await site.inject({ method: 'HEAD', url: '/docs/app/coding-agent', headers });
  assert.equal(head.statusCode, 200);
  assert.equal(head.body, '');
  report.pages = pages.length;
  report.assets = assets.size;
  report.personalAccountWithoutOrganization = true;
  if (process.argv.includes('--browser')) {
    await app.listen({ host: '127.0.0.1', port: 4326 });
    bootstrap = createServer((_request, response) => {
      response.writeHead(302, {
        'set-cookie': browserCookie,
        location: 'http://127.0.0.1:4326/docs/app/coding-agent'
      });
      response.end();
    });
    await new Promise((resolve) => bootstrap.listen(4325, '127.0.0.1', resolve));
    console.log('Isolated documentation browser ready: http://127.0.0.1:4325');
    await stopped;
  }
  assert.equal(
    (await app.inject({ method: 'POST', url: '/api/v1/auth/logout', headers })).statusCode,
    200
  );
  assert.equal((await site.inject({ url: '/docs/app/coding-agent', headers })).statusCode, 401);
  report.verified = true;
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
} finally {
  if (bootstrap) await new Promise((resolve) => bootstrap.close(resolve));
  if (documentationHost) await documentationHost.close();
  if (app) await app.close();
  if (pool) await pool.end();
  if (directory) {
    await rm(directory, { recursive: true, force: true });
    report.attachmentsRemoved = true;
  }
  if (created) {
    await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    report.databaseRemoved =
      (await admin.query('SELECT 1 FROM pg_database WHERE datname=$1', [name])).rowCount === 0;
  }
  await admin.end();
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  await writeFile('.local/documentation-result.json', JSON.stringify(report, null, 2) + '\n', {
    mode: 0o600
  });
  console.log(JSON.stringify(report));
}
