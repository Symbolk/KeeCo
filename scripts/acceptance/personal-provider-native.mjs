// Run against the built release with an independent TEST database only.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import fs from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { loadConfig, configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';

const loaded = await loadConfig('.local/test-database.yaml');
assert.ok(loaded.database);
const testUrl = new URL(loaded.database.connectionString);
if (fs.existsSync('config/local.yaml')) {
  const daily = await loadConfig('config/local.yaml');
  assert.ok(daily.database);
  const dailyUrl = new URL(daily.database.connectionString);
  assert.notEqual(
    `${testUrl.host}${testUrl.pathname}`,
    `${dailyUrl.host}${dailyUrl.pathname}`,
    'TEST database must be independent'
  );
} else {
  assert.match(testUrl.pathname, /test|validation/i, 'Explicit TEST database required');
}
const schema = `personal_native_${randomBytes(8).toString('hex')}`;
const directory = fs.mkdtempSync(resolve(tmpdir(), 'keeco-personal-native-'));
const database = { ...loaded.database, schema };
const pool = createPool(database, () => {});
const report = { passed: false, checks: [], schemaRemoved: false, attachmentsRemoved: false };
const check = (name) => {
  report.checks.push(name);
  console.log(`PASS ${name}`);
};
const received = [];
const sse =
  'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":5,"output_tokens":0}}}\n\nevent: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"synthetic"}}}\n\nevent: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":3}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n';
const upstream = createServer((req, res) => {
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = JSON.parse(Buffer.concat(chunks).toString());
    received.push({ model: body.model, path: req.url, auth: req.headers['x-api-key'] });
    res.setHeader('content-type', body.stream ? 'text/event-stream' : 'application/json');
    res.end(
      req.url.endsWith('/count_tokens')
        ? JSON.stringify({ input_tokens: 5 })
        : body.stream
          ? sse
          : JSON.stringify({
              id: 'synthetic-message',
              type: 'message',
              role: 'assistant',
              model: body.model,
              content: [{ type: 'text', text: 'synthetic' }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 5, output_tokens: 3 }
            })
    );
  });
});
let app;
try {
  await migrate(pool, resolve('migrations'), schema);
  await new Promise((done) => upstream.listen(0, '127.0.0.1', done));
  ({ app } = await buildApp(
    configSchema.parse({
      database,
      artifacts: { directory },
      identity: { cookieName: `test_${schema}` },
      logging: { level: 'silent' },
      secrets: { masterKey: randomBytes(32).toString('base64') }
    })
  ));
  const register = async (email) => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email, password: 'Synthetic-isolated-123' }
    });
    assert.equal(r.statusCode, 201, r.body);
    const value = r.headers['set-cookie'];
    return { cookie: (Array.isArray(value) ? value[0] : value).split(';')[0] };
  };
  const owner = await register('owner@example.test'),
    stranger = await register('stranger@example.test');
  const p = await app.inject({
    method: 'POST',
    url: '/api/v1/model-providers?scope=own',
    headers: owner,
    payload: {
      providerKey: 'zai',
      name: 'Synthetic ZAI',
      baseUrl: `http://127.0.0.1:${upstream.address().port}/api/anthropic`,
      apiKey: 'synthetic-key'
    }
  });
  assert.equal(p.statusCode, 201, p.body);
  const provider = p.json().data;
  const k = await app.inject({
    method: 'POST',
    url: '/api/self/v1/gateway/api-keys',
    headers: owner,
    payload: { name: 'isolated' }
  });
  assert.equal(k.statusCode, 201, k.body);
  const key = k.json();
  const call = (model = 'zai/glm-5.3', stream = false, count = false) =>
    app.inject({
      method: 'POST',
      url: `/api/gateway/anthropic/v1/messages${count ? '/count_tokens' : ''}`,
      headers: { 'x-api-key': key.token },
      payload: {
        model,
        stream,
        max_tokens: 16,
        messages: [{ role: 'user', content: 'synthetic input' }]
      }
    });
  const update = async (patch) => {
    const r = await app.inject({
      method: 'POST',
      url: `/api/v1/model-providers/update?scope=own&id=${provider.id}`,
      headers: owner,
      payload: { id: provider.id, ...patch }
    });
    assert.equal(r.statusCode, 200, r.body);
  };
  const first = await call();
  assert.equal(first.statusCode, 200, first.body);
  assert.deepEqual(received[0], {
    model: 'glm-5.3',
    path: '/api/anthropic/v1/messages',
    auth: 'synthetic-key'
  });
  check('provider-only native model routing');
  assert.equal((await call('zai/vendor/glm-5.3', true)).body, sse);
  assert.equal(received[1].model, 'vendor/glm-5.3');
  assert.deepEqual((await call(undefined, false, true)).json(), { input_tokens: 5 });
  check('SSE bytes, nested model names and count_tokens');
  assert.equal((await pool.query('SELECT count(*)::int n FROM models')).rows[0].n, 0);
  const usage = (
    await pool.query(
      'SELECT model_catalog_id,route_id,provider_id,total_tokens,cost_micros FROM usage_events'
    )
  ).rows;
  assert.equal(usage.length, 2);
  assert.ok(
    usage.every(
      (x) =>
        x.model_catalog_id === null &&
        x.route_id === null &&
        x.provider_id === provider.id &&
        x.total_tokens === 8 &&
        x.cost_micros === null
    )
  );
  assert.equal((await pool.query('SELECT count(*)::int n FROM request_traces')).rows[0].n, 3);
  check('zero model rows; authoritative provider identity, usage and traces');
  const foreign = await app.inject({
    method: 'POST',
    url: '/api/self/v1/gateway/anthropic/messages',
    headers: stranger,
    payload: { model: 'zai/glm-5.3', max_tokens: 16, messages: [] }
  });
  assert.equal(foreign.statusCode, 404);
  for (const scopes of [{ models: ['other/model'] }, { endpoints: ['responses'] }]) {
    await pool.query('UPDATE gateway_api_keys SET scopes=$1 WHERE id=$2', [
      JSON.stringify(scopes),
      key.id
    ]);
    assert.equal((await call()).statusCode, 403);
  }
  await pool.query("UPDATE gateway_api_keys SET scopes='{}' WHERE id=$1", [key.id]);
  await update({ status: 'disabled' });
  assert.equal((await call()).statusCode, 503);
  await update({ status: 'active', rpmLimit: 1 });
  assert.equal((await call()).statusCode, 200);
  const limited = await call('zai/other-model');
  assert.equal(limited.statusCode, 429);
  assert.ok(limited.headers['retry-after']);
  await update({ rpmLimit: null, tpmLimit: 100 });
  assert.equal((await call()).statusCode, 503);
  await update({ tpmLimit: null, spendLimitMicros: 100 });
  assert.equal((await call()).statusCode, 503);
  await update({ spendLimitMicros: null });
  const revoked = await app.inject({
    method: 'POST',
    url: '/api/self/v1/gateway/api-keys/delete',
    headers: owner,
    payload: { id: key.id }
  });
  assert.equal(revoked.statusCode, 200);
  assert.equal((await call()).statusCode, 401);
  assert.equal(received.length, 4);
  check(
    'ownership, Key scopes/revocation, disabled provider, shared RPM and strict budget refusal'
  );
  report.passed = true;
} finally {
  try {
    await app?.close();
  } finally {
    upstream.closeAllConnections();
    await new Promise((done) => upstream.close(() => done()));
    try {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      report.schemaRemoved =
        (await pool.query('SELECT 1 FROM pg_namespace WHERE nspname=$1', [schema])).rowCount === 0;
    } finally {
      await pool.end();
      fs.rmSync(directory, { recursive: true, force: true });
      report.attachmentsRemoved = !fs.existsSync(directory);
      fs.writeFileSync(
        '.local/personal-provider-native-result.json',
        JSON.stringify(report, null, 2)
      );
    }
  }
}
assert.ok(report.schemaRemoved && report.attachmentsRemoved);
console.log(JSON.stringify(report));
