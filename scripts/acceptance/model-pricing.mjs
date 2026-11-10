// Current API + PostgreSQL pricing contract. --browser keeps a disposable UI alive.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../apps/api/dist/app.js';

const seed = await loadConfig('.local/test-database.yaml');
assert.ok(seed.database, 'Dedicated test database required');
const schema = `model_pricing_${randomBytes(8).toString('hex')}`;
const directory = await mkdtemp(join(tmpdir(), 'keeco-model-pricing-'));
const pool = createPool({ ...seed.database, schema }, () => {});
let app, bootstrap, cookie;
let stop;
const stopped = new Promise((resolve) => {
  stop = resolve;
});
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
const fail = (error) => {
  console.error('Isolated pricing server failed:', error.message);
  process.exitCode = 1;
  stop();
};
process.once('uncaughtException', fail);
try {
  await migrate(pool, 'migrations', schema);
  ({ app } = await buildApp(
    configSchema.parse({
      database: { ...seed.database, schema },
      artifacts: { directory },
      identity: { cookieName: schema },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      logging: { level: 'silent' }
    })
  ));
  const call = async (url, payload) => {
    const response = await app.inject({
      method: payload ? 'POST' : 'GET',
      url,
      headers: cookie ? { cookie } : {},
      ...(payload ? { payload } : {})
    });
    assert.ok(response.statusCode < 300, `${url}: ${response.statusCode} ${response.body}`);
    return response;
  };
  const email = 'model-pricing@example.test';
  const registered = await call('/api/v1/auth/register', {
    email,
    password: randomBytes(24).toString('base64url')
  });
  const rawCookie = registered.headers['set-cookie'];
  const browserCookie = Array.isArray(rawCookie) ? rawCookie[0] : rawCookie;
  cookie = browserCookie.split(';')[0];
  const {
    rows: [user]
  } = await pool.query('SELECT id,tenant_id FROM identity_users WHERE email=$1', [email]);
  // First verify a personal account without organization/admin intervention.
  const price = {
    currency: 'CNY',
    inputPer1k: '0.002',
    outputPer1k: '0.008',
    implicitCacheHitPer1k: '0.0002'
  };
  const ownProvider = (
    await call('/api/v1/model-providers?scope=own', {
      providerKey: 'personal',
      name: 'Personal pricing',
      baseUrl: 'https://example.invalid/v1'
    })
  ).json().data;
  const personal = (
    await call('/api/v1/models?scope=own', {
      providerId: ownProvider.id,
      modelId: 'personal/priced-model',
      upstreamModelId: 'priced',
      name: { zh: '个人定价模型' },
      pricing: price
    })
  ).json().data;
  const expected = {
    pricing: price,
    inputPricePer1k: 0.002,
    inputPriceCentsPer1k: 0.2,
    outputPricePer1k: 0.008,
    outputPriceCentsPer1k: 0.8,
    priceCurrency: 'CNY'
  };
  function check(model) {
    for (const [field, value] of Object.entries(expected))
      assert.deepEqual(model[field], value, field);
  }
  check((await call('/api/v1/models?scope=own')).json().data[0]);
  check((await call('/api/self/v1/models')).json().data[0]);
  check((await call(`/api/self/v1/models/detail?modelId=${personal.id}`)).json().data);
  // Add administration only for the separate shared-catalog scenario.
  await pool.query(
    `INSERT INTO identity_user_roles(user_id,role_id)
    SELECT $1,id FROM identity_roles WHERE code='system_admin' ON CONFLICT DO NOTHING`,
    [user.id]
  );
  const provider = (
    await call('/api/v1/model-providers', {
      providerKey: 'shared',
      name: 'Shared pricing',
      baseUrl: 'https://example.invalid/v1'
    })
  ).json().data;
  const shared = (
    await call('/api/v1/models', {
      providerId: provider.id,
      modelId: 'shared/priced-model',
      upstreamModelId: 'priced',
      name: { zh: '共享定价模型' },
      pricing: price
    })
  ).json().data;
  await call('/api/v1/model-grants', {
    modelCatalogId: shared.id,
    scope: 'tenant',
    subjectId: user.tenant_id
  });
  check((await call('/api/v1/models')).json().data[0]);
  const models = (await call('/api/self/v1/models')).json().data;
  assert.equal(models.length, 2);
  models.forEach(check);
  check((await call(`/api/self/v1/models/detail?modelId=${shared.id}`)).json().data);
  const stored = await pool.query('SELECT pricing FROM models ORDER BY id');
  stored.rows.forEach((row) => assert.deepEqual(row.pricing, price));
  console.log(
    JSON.stringify({
      verified: true,
      personalAndShared: true,
      prices: 'CNY 2 input / 8 output per 1M',
      schema
    })
  );
  if (process.argv.includes('--browser')) {
    await app.listen({ host: '127.0.0.1', port: 4326 });
    bootstrap = createServer((_request, response) => {
      response.writeHead(302, {
        'set-cookie': browserCookie,
        location: 'http://127.0.0.1:4326/docs/app/models?model=shared%2Fpriced-model'
      });
      response.end();
    });
    await new Promise((resolve) => bootstrap.listen(4327, '127.0.0.1', resolve));
    console.log(
      JSON.stringify({
        bootstrap: 'http://127.0.0.1:4327',
        admin: `http://127.0.0.1:4326/tenant/models?tid=${user.tenant_id}`,
        market: 'http://127.0.0.1:4326/market/models'
      })
    );
    await stopped;
  }
} finally {
  if (bootstrap) await new Promise((resolve) => bootstrap.close(resolve));
  await app?.close();
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await pool.end();
    await rm(directory, { recursive: true, force: true });
  }
  process.removeListener('SIGINT', stop);
  process.removeListener('SIGTERM', stop);
  process.removeListener('uncaughtException', fail);
  console.log(JSON.stringify({ cleaned: true, schema }));
}
