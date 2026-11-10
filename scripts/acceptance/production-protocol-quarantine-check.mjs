import assert from 'node:assert/strict';
import { randomBytes, createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { buildApp } from '../../apps/api/dist/app.js';

const url = process.argv[2];
assert.match(new URL(url).pathname, /^\/keeco_protocol_test_/);
const directory = await mkdtemp('/tmp/quarantine-check-');
const schema = `quarantine_check_${randomBytes(8).toString('hex')}`;
const database = { connectionString: url, schema };
const pool = createPool(database, () => {});
let app;
try {
  await migrate(pool, 'migrations', schema);
  const config = configSchema.parse({
    database,
    identity: { cookieName: schema },
    artifacts: { directory },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' }
  });
  ({ app } = await buildApp(config));
  const registered = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email: 'quarantine@example.test', password: randomBytes(24).toString('base64url') }
  });
  assert.equal(registered.statusCode, 201);
  const cookie = String(registered.headers['set-cookie']).split(';')[0];
  const post = async (url, payload) => {
    const r = await app.inject({ method: 'POST', url, payload, headers: { cookie } });
    assert.equal(r.statusCode, 201, r.body);
    return r.json().data;
  };
  const provider = await post('/api/v1/model-providers?scope=own', {
    providerKey: 'synthetic',
    name: 'synthetic',
    baseUrl: 'https://example.invalid/v1'
  });
  const first = await post('/api/v1/models?scope=own', {
    providerId: provider.id,
    modelId: 'synthetic/one',
    upstreamModelId: 'one',
    name: { zh: 'one' }
  });
  const second = await post('/api/v1/models?scope=own', {
    providerId: provider.id,
    modelId: 'synthetic/two',
    upstreamModelId: 'two',
    name: { zh: 'two' }
  });
  const original = JSON.parse(
    JSON.stringify((await pool.query('SELECT * FROM model_routes ORDER BY id')).rows)
  );
  const one = original.find((r) => r.model_catalog_id === first.id);
  await pool.query(
    `INSERT INTO model_routes(id,tenant_id,model_catalog_id,provider_id,upstream_model_id,protocol,route_kind,created_at,updated_at) VALUES($1,$2,$3,$4,'one','anthropic.messages','manual',now(),now())`,
    [newEntityId(), one.tenant_id, first.id, provider.id]
  );
  await writeFile(`${directory}/config.json`, JSON.stringify(config), { mode: 0o600 });
  await writeFile(
    `${directory}/plan.json`,
    JSON.stringify({
      passedModelIds: [first.id],
      routes: original.map((expected) => ({
        expected,
        reason: 'Synthetic failure',
        evidence: 'isolated fixture'
      }))
    }),
    { mode: 0o600 }
  );
  const invoke = (mode) =>
    execFileSync(
      process.execPath,
      [
        'scripts/maintenance/quarantine-model-protocols.mjs',
        `${directory}/config.json`,
        `${directory}/plan.json`,
        `${directory}/receipt.json`,
        mode
      ],
      { stdio: 'pipe' }
    );
  invoke('--preview');
  assert.equal(
    (await pool.query("SELECT count(*)::int n FROM model_routes WHERE status='disabled'")).rows[0]
      .n,
    0
  );
  invoke('--apply');
  assert.equal(
    (await pool.query("SELECT count(*)::int n FROM model_routes WHERE status='disabled'")).rows[0]
      .n,
    2
  );
  assert.equal(
    (await pool.query('SELECT status FROM models WHERE id=$1', [first.id])).rows[0].status,
    'enabled'
  );
  assert.equal(
    (await pool.query('SELECT status FROM models WHERE id=$1', [second.id])).rows[0].status,
    'disabled'
  );
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int n FROM identity_audit_log WHERE action='model.protocol.quarantine'"
      )
    ).rows[0].n,
    1
  );
  assert.throws(() => invoke('--apply'));
  const disabledRoute = JSON.parse(
    JSON.stringify((await pool.query('SELECT * FROM model_routes WHERE id=$1', [one.id])).rows[0])
  );
  const expectedModel = JSON.parse(
    JSON.stringify((await pool.query('SELECT * FROM models WHERE id=$1', [first.id])).rows[0])
  );
  const evidence = [];
  for (const nonStreaming of [false, true]) {
    const raw = JSON.stringify({
      image: 'synthetic',
      cleanup: true,
      ledgerReconciled: true,
      database: 'keeco_protocol_test_synthetic',
      nonStreaming,
      results: [{ sourceRouteId: one.id, passed: true, semanticPassed: true, rounds: [1, 2, 3] }]
    });
    const path = `${directory}/evidence-${nonStreaming}.json`;
    await writeFile(path, raw, { mode: 0o600 });
    evidence.push({ path, sha256: createHash('sha256').update(raw).digest('hex') });
  }
  const restorePlan = {
    image: 'synthetic',
    routes: [{ expected: disabledRoute, expectedModel, evidence }]
  };
  await writeFile(`${directory}/restore-plan.json`, JSON.stringify(restorePlan), { mode: 0o600 });
  const restore = (mode) =>
    execFileSync(
      process.execPath,
      [
        'scripts/maintenance/restore-model-protocols.mjs',
        `${directory}/config.json`,
        `${directory}/restore-plan.json`,
        `${directory}/restore-receipt.json`,
        mode
      ],
      { stdio: 'pipe' }
    );
  restore('--preview');
  assert.equal(
    (await pool.query('SELECT status FROM model_routes WHERE id=$1', [one.id])).rows[0].status,
    'disabled'
  );
  restorePlan.routes[0].evidence[0].sha256 = 'tampered';
  await writeFile(`${directory}/restore-plan.json`, JSON.stringify(restorePlan));
  assert.throws(() => restore('--apply'));
  restorePlan.routes[0].evidence[0].sha256 = createHash('sha256')
    .update(await readFile(evidence[0].path))
    .digest('hex');
  await writeFile(`${directory}/restore-plan.json`, JSON.stringify(restorePlan));
  restore('--apply');
  const restored = (await pool.query('SELECT * FROM model_routes WHERE id=$1', [one.id])).rows[0];
  assert.equal(restored.status, 'enabled');
  assert.equal(restored.protocol_capabilities[restored.protocol].tools, true);
  assert.equal(
    (await pool.query('SELECT status FROM models WHERE id=$1', [second.id])).rows[0].status,
    'disabled'
  );
  assert.throws(() => restore('--apply'));
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int n FROM identity_audit_log WHERE action='model.protocol.restore'"
      )
    ).rows[0].n,
    1
  );
  console.log(
    JSON.stringify({
      passed: true,
      previewRollback: true,
      stalePlanRejected: true,
      preservesWorkingProtocol: true,
      disablesUnroutableModel: true,
      audited: true,
      restorePreviewRollback: true,
      restoreEvidenceTamperRejected: true,
      restoreStaleRejected: true,
      restoreAudited: true
    })
  );
} finally {
  await app?.close();
  await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  await pool.end();
  await rm(directory, { recursive: true, force: true });
}
