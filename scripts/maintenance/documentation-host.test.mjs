import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildDocumentationHost } from './documentation-host.mjs';

test('documentation bridge validates live identity and fails closed', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'docs-bridge-'));
  await writeFile(join(directory, 'index.html'), '<html>protected documentation</html>');
  let status = 200;
  let body = { id: 'synthetic-test-principal', status: 'active' };
  let calls = 0;
  const upstream = createServer((request, response) => {
    calls++;
    assert.equal(request.url, '/api/v1/me');
    assert.equal(request.headers.cookie, 'isolated=synthetic');
    response.writeHead(status, {
      'content-type': 'application/json',
      location: 'http://127.0.0.1:9'
    });
    response.end(JSON.stringify(body));
  });
  await new Promise((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const app = await buildDocumentationHost({
    upstream: `http://127.0.0.1:${upstream.address().port}`,
    directory,
    release: 'test'
  });
  try {
    assert.equal((await app.inject('/docs')).statusCode, 401);
    assert.equal(calls, 0);
    const request = { url: '/docs', headers: { cookie: 'isolated=synthetic' } };
    assert.equal((await app.inject(request)).statusCode, 200);
    for (const code of [401, 403, 302, 500]) {
      status = code;
      assert.equal(
        (await app.inject(request)).statusCode,
        code === 401 || code === 403 ? code : 503
      );
    }
    status = 200;
    body = { ready: true };
    assert.equal((await app.inject(request)).statusCode, 503);
    body = { id: 'synthetic-test-principal', status: 'disabled' };
    assert.equal((await app.inject(request)).statusCode, 503);
    upstream.closeAllConnections();
    await new Promise((resolve) => upstream.close(resolve));
    assert.equal((await app.inject(request)).statusCode, 503);
  } finally {
    await app.close();
    upstream.closeAllConnections();
    if (upstream.listening) await new Promise((resolve) => upstream.close(resolve));
    await rm(directory, { recursive: true, force: true });
  }
});
