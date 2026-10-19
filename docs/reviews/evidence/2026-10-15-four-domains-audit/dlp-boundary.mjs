// Real API, model gateway, execution ledger and GenUI owners in disposable TEST data.
// The local deterministic provider emits protocol calls; no external model or shared data.
import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { loadConfig, configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { buildApp } from '../../../../apps/api/dist/app.js';

mkdirSync('.local/four-domains-audit', { recursive: true });
const browser = false; // Audit reproducer deliberately has no browser/manual-wait mode.
const schema = 'fdaudit_dlp_' + randomBytes(8).toString('hex');
const directory = mkdtempSync(resolve(tmpdir(), 'keeco-genui-loop-'));
const token = randomBytes(32).toString('base64url');
const email = 'genui-loop@example.test',
  password = 'Genui-loop-isolated-123';
const report = { deterministicProvider: true, schema, checks: {}, modelRequests: 0 };
let pool, app, closing, cookie, modelId;
const steps = new Map();
const model = createServer((request, response) => {
  void (async () => {
    assert.equal(request.headers.authorization, 'Bearer ' + token);
    assert.equal(request.url, '/v1/chat/completions');
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    assert.ok(++report.modelRequests <= 100, 'deterministic model call budget exceeded');
    const tool = null;
    if (JSON.stringify(body.messages).includes('KEECO_AUDIT_SYNTHETIC_MARKER')) {
      report.checks.markerReachedProvider = true;
      if (body.tools?.length) report.checks.markerReachedTaskProvider = true;
    }
    const message = { role: 'assistant', content: '已收到合成审计样本。' };
    const usage = { prompt_tokens: 80, completion_tokens: 40, total_tokens: 120 };
    response.writeHead(200, {
      'content-type': body.stream ? 'text/event-stream' : 'application/json'
    });
    if (body.stream) {
      for (const [delta, finish, metering] of [
        [message, null, undefined],
        [{}, tool ? 'tool_calls' : 'stop', usage]
      ])
        response.write(
          'data: ' +
            JSON.stringify({
              id: 'genui-test-response',
              model: 'genui-loop',
              choices: [{ index: 0, delta, finish_reason: finish }],
              ...(metering ? { usage: metering } : {})
            }) +
            '\n\n'
        );
      response.end('data: [DONE]\n\n');
    } else
      response.end(
        JSON.stringify({
          id: 'genui-test-response',
          model: 'genui-loop',
          choices: [{ index: 0, message, finish_reason: tool ? 'tool_calls' : 'stop' }],
          usage
        })
      );
  })().catch((error) => {
    console.error(error.message);
    if (response.headersSent) response.destroy();
    else {
      response.writeHead(500);
      response.end(JSON.stringify({ error: { message: error.message } }));
    }
  });
});

async function close() {
  if (closing) return closing;
  closing = (async () => {
    try {
      try {
        if (pool) {
          report.calls = (
            await pool.query(
              'SELECT capability_id,status,approval FROM agent_calls ORDER BY created_at'
            )
          ).rows.map((row) => ({
            capability: row.capability_id,
            status: row.status,
            approval: row.approval?.status
          }));
          report.surfaces = (
            await pool.query('SELECT renderer_key,data_revision FROM session_surfaces')
          ).rows;
          report.runs = (await pool.query('SELECT status FROM agent_runs')).rows;
        }
      } finally {
        await app?.close();
      }
    } finally {
      try {
        if (pool) await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool?.end();
        model.closeAllConnections();
        if (model.listening) await new Promise((done) => model.close(done));
        rmSync(directory, { recursive: true, force: true });
        report.cleaned = true;
        writeFileSync(
          browser
            ? '.local/genui-loop-browser.json'
            : '.local/four-domains-audit/dlp-boundary-result.json',
          JSON.stringify(report, null, 2) + '\n'
        );
        console.log(JSON.stringify({ cleaned: true, schema, checks: report.checks }));
      }
    }
  })();
  return closing;
}
for (const signal of ['SIGINT', 'SIGTERM'])
  process.once(signal, () => void close().then(() => process.exit(0)));
process.once('uncaughtException', (error) => {
  console.error(error);
  void close().finally(() => process.exit(1));
});
async function request(method, url, payload, expected = 200) {
  const response = await app.inject({
    method,
    url,
    headers: cookie ? { cookie } : {},
    ...(payload === undefined ? {} : { payload })
  });
  if (expected === null) return response;
  assert.ok(
    response.statusCode >= 200 && response.statusCode < 300,
    `${url}: ${response.statusCode} ${response.body}`
  );
  return response.json();
}
async function until(check, name) {
  for (let i = 0; i < 160; i++) {
    const value = await check();
    if (value) return value;
    await delay(250);
  }
  throw Error(
    'Timed out: ' +
      name +
      ' ' +
      JSON.stringify((await pool.query('SELECT status,failure FROM agent_runs')).rows)
  );
}
async function submit(text, sessionId) {
  const draft = await request('POST', '/api/v1/session-drafts', {});
  return request('POST', '/api/v1/session-inputs', {
    ...(sessionId ? { sessionId } : {}),
    submissionToken: draft.submissionToken,
    kind: 'advance',
    text,
    modelId
  });
}
async function settled(sessionId) {
  return until(async () => {
    const rows = (
      await pool.query('SELECT status FROM agent_runs WHERE session_id=$1', [sessionId])
    ).rows;
    return (
      rows.length &&
      rows.every((row) => ['succeeded', 'failed', 'cancelled'].includes(row.status)) &&
      rows
    );
  }, 'terminal run');
}
async function card(sessionId, protocol) {
  return until(async () => {
    const row = (
      await pool.query(
        'SELECT surface_id FROM session_surfaces WHERE session_id=$1 AND renderer_key=$2',
        [sessionId, 'genui:' + protocol]
      )
    ).rows[0];
    return row && (await request('GET', '/api/v1/genui/surfaces/' + row.surface_id)).surface;
  }, 'published card');
}
async function pending(sessionId) {
  return until(
    async () =>
      (
        await pool.query(
          "SELECT c.id,c.run_id,c.capability_id,c.approval FROM agent_calls c JOIN agent_runs r ON r.id=c.run_id WHERE r.session_id=$1 AND c.approval->>'status'='pending'",
          [sessionId]
        )
      ).rows[0],
    'pending permission'
  );
}
try {
  const loaded = await loadConfig('.local/test-database.yaml');
  assert.ok(loaded.database, 'Dedicated TEST database required');
  const daily = await loadConfig('config/local.yaml');
  const dbIdentity = (config) => {
    const url = new URL(config.connectionString);
    return [url.hostname, url.port || '5432', url.pathname].join('|');
  };
  assert.ok(
    daily.database && dbIdentity(loaded.database) !== dbIdentity(daily.database),
    'Refusing a TEST database that matches the daily database'
  );
  pool = createPool({ ...loaded.database, schema }, () => {});
  await migrate(pool, resolve('migrations'), schema);
  await new Promise((done) => model.listen(0, '127.0.0.1', done));
  app = (
    await buildApp(
      configSchema.parse({
        database: { ...loaded.database, schema },
        artifacts: { directory },
        identity: { cookieName: 'keeco_' + schema },
        secrets: { masterKey: randomBytes(32).toString('base64') },
        dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
        logging: { level: 'silent' }
      })
    )
  ).app;
  const registration = await request('POST', '/api/v1/auth/register', { email, password }, null);
  assert.equal(registration.statusCode, 201, registration.body);
  const rawCookie = registration.headers['set-cookie'];
  cookie = (Array.isArray(rawCookie) ? rawCookie : [rawCookie])
    .map((value) => value.split(';')[0])
    .join('; ');
  const provider = (
    await request('POST', '/api/v1/model-providers?scope=own', {
      providerKey: 'genui-loop',
      name: 'GenUI 隔离验收',
      baseUrl: `http://127.0.0.1:${model.address().port}/v1`,
      apiKey: token
    })
  ).data;
  const modelRecord = (
    await request('POST', '/api/v1/models?scope=own', {
      providerId: provider.id,
      modelId: 'genui-loop',
      upstreamModelId: 'genui-loop',
      displayName: 'GenUI 隔离模型',
      protocol: 'openai.chat'
    })
  ).data;
  modelId = modelRecord.id;
  await app.listen({ host: '127.0.0.1', port: browser ? 4324 : 0 });
  console.log(
    JSON.stringify({
      ready: true,
      url: `http://127.0.0.1:${app.server.address().port}/market/genui`,
      schema,
      directory,
      modelId
    })
  );
  const marker = 'KEECO_AUDIT_SYNTHETIC_MARKER';
  const tenantId = (await pool.query('SELECT tenant_id FROM models WHERE id=$1', [modelId])).rows[0]
    .tenant_id;
  await pool.query(
    'INSERT INTO gateway_security_policies(tenant_id,policy,updated_by) VALUES($1,$2,(SELECT id FROM identity_users WHERE email=$3 LIMIT 1))',
    [
      tenantId,
      JSON.stringify({
        dlpEnabled: true,
        dlpRules: [{ name: 'audit-marker', kind: 'contains', pattern: marker }]
      }),
      email
    ]
  );
  const before = report.modelRequests;
  const direct = await request(
    'POST',
    '/api/self/v1/gateway/chat/completions',
    { model: modelId, messages: [{ role: 'user', content: marker }], stream: false },
    null
  );
  report.checks.gatewayStatus = direct.statusCode;
  report.checks.gatewayError = direct.json().error?.code;
  report.checks.gatewaySentRequests = report.modelRequests - before;
  assert.equal(direct.statusCode, 403, direct.body);
  assert.equal(report.modelRequests, before);
  const accepted = await submit('请简短回答：' + marker);
  report.checks.sessionAccepted = !!accepted.sessionId;
  const statuses = await settled(accepted.sessionId);
  report.checks.sessionRunStatuses = statuses.map((r) => r.status);
  report.checks.dlpBoundaryGapReproduced = report.checks.markerReachedTaskProvider === true;
  await close();
} catch (error) {
  console.error(error);
  report.error = error.message;
  await close();
  process.exitCode = 1;
}
