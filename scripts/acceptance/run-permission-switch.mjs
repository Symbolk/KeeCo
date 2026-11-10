// Real HTTP permission changes and execution, exclusively in a disposable TEST schema.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentRunService,
  PgRunStore,
  EchoModelAdapter,
  LocalTrustedTarget
} from '@keeco/agent-runtime';
import { executionCompositionScope } from '@keeco/plugins';
import { buildApp } from '../../apps/api/dist/app.js';
const loaded = await loadConfig('.local/test-database.yaml');
assert.ok(loaded.database, 'Dedicated TEST database is required');
const schema = `permission_release_${randomBytes(8).toString('hex')}`;
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-permission-release-'));
const pool = createPool({ ...loaded.database, schema }, () => {});
let app;
try {
  await migrate(pool, resolve('migrations'), schema);
  const config = configSchema.parse({
    database: { ...loaded.database, schema },
    identity: { cookieName: `test_${schema}` },
    artifacts: { directory },
    secrets: { masterKey: randomBytes(32).toString('base64') },
    logging: { level: 'silent' }
  });
  ({ app } = await buildApp(config));
  const email = 'permission@example.test',
    password = 'Isolated-permission-123';
  const registered = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    payload: { email, password, displayName: 'Permission acceptance' }
  });
  assert.equal(registered.statusCode, 201, registered.body);
  const login = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    payload: { email, password }
  });
  assert.equal(login.statusCode, 200, login.body);
  const values = login.headers['set-cookie'];
  const headers = {
    cookie: (Array.isArray(values) ? values : [values])
      .filter(Boolean)
      .map((v) => v.split(';')[0])
      .join('; ')
  };
  const user = (await pool.query('SELECT id,tenant_id FROM identity_users WHERE email=$1', [email]))
    .rows[0];
  const principal = {
    tenantId: user.tenant_id,
    workspaceId: config.runtime.workspaceId,
    subject: { kind: 'user', id: user.id },
    source: 'http-session',
    delegatedBy: null
  };
  const store = new PgRunStore(pool, {
    scope: executionCompositionScope(principal.tenantId, principal.workspaceId),
    localPublicationId: null,
    scopeFor: executionCompositionScope
  });
  let effects = 0;
  const service = new AgentRunService({
    store,
    scope: principal,
    authority: 'isolated-permission',
    workerId: 'isolated-permission',
    targets: [
      new LocalTrustedTarget(new EchoModelAdapter(), [
        {
          id: 'acceptance.write',
          version: '1.0.0',
          sideEffect: 'idempotent',
          async run(input) {
            effects++;
            return { text: input.text };
          }
        }
      ])
    ]
  });
  const submitted = await service.submit(
    {
      idempotencyKey: 'isolated-permission',
      prompt: '[use-tool] write exact value',
      tools: ['acceptance.write'],
      approvalMode: 'on_demand'
    },
    { principal }
  );
  assert.equal(submitted.outcome, 'created');
  const runId = submitted.run.id;
  await service.drain();
  assert.equal(effects, 0);
  assert.equal(
    (await store.listCalls(runId)).find((c) => c.kind === 'tool').approval.status,
    'pending'
  );
  const url = `/api/v1/runs/${runId}/approval-mode`;
  assert.equal((await app.inject({ url })).statusCode, 401);
  assert.deepEqual((await app.inject({ url, headers })).json(), { mode: 'on_demand', revision: 0 });
  const request = {
    method: 'POST',
    url,
    headers,
    payload: { mode: 'full_access', expectedRevision: 0 }
  };
  const changed = await app.inject(request);
  assert.equal(changed.statusCode, 200, changed.body);
  assert.deepEqual(changed.json(), { mode: 'full_access', revision: 1 });
  assert.equal((await app.inject(request)).statusCode, 200);
  assert.equal((await new PgRunStore(pool).getRun(runId)).approvalPolicy.mode, 'full_access');
  await service.drain();
  assert.equal(effects, 1);
  assert.equal((await store.getRun(runId)).status, 'succeeded');
  assert.equal((await store.getRun(runId)).input.approvalMode, 'on_demand');
  console.log(
    JSON.stringify({
      passed: true,
      authenticatedHttp: true,
      pendingReleased: true,
      persisted: true,
      effects: 1,
      submittedInputPreserved: true
    })
  );
} finally {
  await app?.close();
  try {
    await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
  } finally {
    await pool.end();
    rmSync(directory, { recursive: true, force: true });
  }
  console.log(JSON.stringify({ cleaned: true, schema, attachmentsRemoved: true }));
}
