// Two real personal-local hosts, SQLite owners, HTTP, browser and model protocol.
// Every business record, attachment and credential lives under a disposable root.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, rm, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { SyncReplica } from '@keeco/plugins/edge';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-execution-app-'));
const artifacts = resolve('.local/local-execution-acceptance');
await mkdir(artifacts, { recursive: true });
const report = {
  isolated: true,
  provider: 'loopback protocol fixture (no cloud/model service)',
  checks: [],
  pageErrors: [],
  cleaned: false
};
const check = (name) => {
  report.checks.push(name);
  console.log(`PASS ${name}`);
};
const hosts = [];
let browser;
const seen = [];
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(req.headers.authorization, 'Bearer isolated-test-key');
  seen.push({ model: body.model, stream: body.stream, messages: body.messages });
  if (!body.stream) {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          { message: { role: 'assistant', content: '隔离会话链路' }, finish_reason: 'stop' }
        ],
        usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 }
      })
    );
    return;
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const choice of [
    {
      index: 0,
      delta: { role: 'assistant', content: '本地执行已完成，结果来自隔离的模型协议服务。' },
      finish_reason: null
    },
    { index: 0, delta: {}, finish_reason: 'stop' }
  ])
    res.write(
      `data: ${JSON.stringify({ id: 'protocol-fixture', object: 'chat.completion.chunk', model: 'local-wire', choices: [choice] })}\n\n`
    );
  res.end('data: [DONE]\n\n');
});
await new Promise((done) => provider.listen(0, '127.0.0.1', done));
const providerOrigin = `http://127.0.0.1:${provider.address().port}`;
const freePort = async () => {
  const s = createServer();
  await new Promise((done) => s.listen(0, '127.0.0.1', done));
  const port = s.address().port;
  await new Promise((done) => s.close(done));
  return port;
};
const request = async (host, path, data, options = {}) => {
  const res = await fetch(`${host.origin}${path}`, {
    method: options.method ?? (data === undefined ? 'GET' : 'POST'),
    headers: {
      origin: host.origin,
      cookie: host.cookie ?? '',
      'content-type': 'application/json',
      ...options.headers
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) })
  });
  const body = await res.json();
  assert.equal(res.status, options.status ?? 200, `${path}: ${JSON.stringify(body)}`);
  return body;
};
const boot = async (host) => {
  host.runtime = await startPersonalLocal(host.config, {
    admissionRuns: true,
    hostKey: host.vault,
    staticRoot: resolve('dist/client')
  });
  const res = await fetch(`${host.origin}/api/v1/auth/local-default`, {
    method: 'POST',
    headers: {
      origin: host.origin,
      'content-type': 'application/json',
      'x-keeco-local-bootstrap': '1',
      'x-keeco-local-proof': host.runtime.issueLocalBootstrapProof()
    },
    body: '{}'
  });
  assert.equal(res.status, 200, await res.clone().text());
  host.cookie = res.headers.get('set-cookie').split(';')[0];
  host.me = await request(host, '/api/v1/me');
};
const makeHost = async (name) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const host = {
    name,
    origin,
    vault: {
      id: name,
      state: async () => 'available',
      current: async () => ({ keyId: name, key }),
      historical: async () => null,
      close: async () => {}
    },
    config: configSchema.parse({
      server: { port },
      identity: {
        mode: 'local-default',
        localOrigin: origin,
        cookieName: `acceptance_${name}_${randomBytes(6).toString('hex')}`
      },
      personal: {
        dataRoot: join(root, name),
        externalAgents: {
          codex: null,
          claudeCode: null,
          opencode: null,
          zcode: null,
          workbuddy: null
        }
      },
      artifacts: { directory: join(root, `${name}-attachments`) },
      dev: { ui: { upstream: 'http://127.0.0.1:5173' } },
      logging: { level: 'warn' }
    })
  };
  hosts.push(host);
  await boot(host);
  return host;
};
const seedModel = async (host) => {
  const catalog = host.runtime.runtime.context.personalLocalModelCatalog.catalog;
  const providerId = newEntityId(),
    modelId = newEntityId(),
    tenantId = host.me.tenantId;
  await catalog.createProvider({
    id: providerId,
    tenantId,
    providerKey: 'local-wire',
    name: '隔离联调模型',
    baseUrl: providerOrigin,
    credentialRef: new ProviderCredentialResolver(await host.runtime.secrets.box()).seal(
      'isolated-test-key'
    ),
    rpmLimit: null,
    tpmLimit: null,
    spendLimitMicros: null,
    status: 'active',
    ownerUserId: null
  });
  await catalog.createModel({
    id: modelId,
    tenantId,
    providerId,
    ownerUserId: null,
    modelId: 'local-wire',
    legacyModelIds: [],
    upstreamModelId: 'local-wire',
    upstreamModelName: null,
    baseModelName: null,
    name: { zh: '隔离联调模型' },
    modelVendor: null,
    modelTypes: ['chat'],
    modelFeatures: [],
    protocolCapabilities: null,
    webSearchEnabled: false,
    contextLength: null,
    maxOutputTokens: null,
    modelSource: null,
    pricing: null,
    status: 'enabled'
  });
  await catalog.createManualRoute({
    tenantId,
    modelCatalogId: modelId,
    providerId,
    upstreamModelId: 'local-wire',
    priority: 100,
    weight: 100,
    complianceTags: [],
    protocolCapabilities: null,
    protocol: 'openai.chat',
    status: 'enabled'
  });
};
const until = async (name, fn, timeout = 20000) => {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error(`Timed out: ${name}; ${JSON.stringify(last)}`);
};
const settled = async (host, runId) =>
  until(`run ${runId}`, async () => {
    const run = await host.runtime.runs.store.getRun(runId);
    if (run?.status === 'failed') throw new Error(`Run failed: ${JSON.stringify(run)}`);
    return run?.status === 'succeeded' ? run : null;
  });
try {
  const source = await makeHost('source'),
    target = await makeHost('target');
  await seedModel(source);
  await seedModel(target);
  check('two_local_sqlite_hosts_with_distinct_accounts_and_vaults');
  const draft = await request(source, '/api/v1/session-drafts', {}, { status: 201 });
  const input = await request(
    source,
    '/api/v1/session-inputs',
    { submissionToken: draft.submissionToken, kind: 'advance', text: '请回复本地执行结果。' },
    { status: 202 }
  );
  console.log('session admission', JSON.stringify(input));
  const sessionId = input.sessionId ?? input.session?.id;
  assert.ok(sessionId);
  const runId = await until(
    'session run binding',
    async () => (await request(source, `/api/v1/sessions/${sessionId}`)).session.mainRunId
  );
  const run = await settled(source, runId);
  assert.match(String(run.output), /本地执行已完成/);
  assert.ok(seen.length > 0);
  check('http_session_admission_to_harness_to_model_to_durable_result');
  await until(
    'automatic title persists',
    async () =>
      (await request(source, `/api/v1/sessions/${sessionId}`)).session.title === '隔离会话链路'
  );
  check('automatic_title_uses_the_shared_sqlite_model_lane');

  const invitation = await request(target, '/api/v1/connectors/devices/pairing/invitations', {
    purpose: 'device-connect'
  });
  const deviceKey = randomBytes(32).toString('hex');
  const enrollment = await request(target, '/api/v1/connectors/devices/pairing/consume', {
    code: invitation.code,
    deviceKey,
    metadata: { ip: '127.0.0.1', userAgent: 'isolated-source' }
  });
  const scope = `device:${enrollment.deviceId}`;
  const deviceStore = source.runtime.runtime.context.connections.managementPort('devices');
  await deviceStore.recordOutboundCredential({
    targetScope: scope,
    deviceKey,
    generation: enrollment.generation,
    baseUrl: target.origin,
    targetTenantId: target.me.tenantId
  });
  const initiator = (await source.runtime.delegationInitiator()).initiator;
  const delegationId = newEntityId();
  const task = {
    delegationId,
    parentRunId: runId,
    kind: 'task',
    taskPrompt: '请在另一台本地设备上回复执行结果。',
    resultSchema: { type: 'string' },
    context: { taskPrompt: '请在另一台本地设备上回复执行结果。', inputs: {} },
    recoveryCapability: null,
    depth: 1,
    resourceKeys: [],
    waitFor: [],
    createdByType: 'human',
    createdById: source.me.id,
    authorityCeiling: null,
    now: new Date()
  };
  const extras = { hardDeadline: Date.now() + 120000, budgetReference: null };
  const delegated = await initiator.delegate(
    { tenantId: source.me.tenantId },
    sessionId,
    task,
    scope,
    extras
  );
  console.log('delegation admission', JSON.stringify(delegated));
  assert.equal(delegated.status, 'dispatched');
  const remoteRunId = delegated.receipt.runId;
  await settled(target, remoteRunId);
  await target.runtime.delegationTarget.service.recover(target.me.tenantId, 100);
  await initiator.reconcile({ tenantId: source.me.tenantId }, sessionId, 100);
  const result = await target.runtime.delegationTarget.service.readResult(
    target.me.tenantId,
    delegated.orderKey
  );
  console.log('remote result', JSON.stringify(result));
  assert.match(String(result), /本地执行已完成/);
  const delegationRow =
    await source.runtime.runtime.context.personalLocalSessions.delegations.getDelegation(
      { tenantId: source.me.tenantId },
      sessionId,
      delegationId
    );
  assert.equal(delegationRow.state, 'settled');
  assert.equal(delegationRow.result, result);
  check('paired_device_delegation_executes_and_returns_result_over_real_http');

  const upload = async (name) => {
    const res = await fetch(`${source.origin}/api/v1/artifacts`, {
      method: 'POST',
      headers: {
        origin: source.origin,
        cookie: source.cookie,
        'content-type': 'application/octet-stream',
        'x-artifact-name': name,
        'x-artifact-media-type': 'text/plain'
      },
      body: `${name} 本地联调附件`
    });
    assert.ok(res.ok, await res.clone().text());
    return res.json();
  };
  await upload('snapshot.txt');
  const syncScope = {
    tenantId: source.me.tenantId,
    principal: { type: 'user', id: source.me.id },
    resourceKind: 'artifact',
    resourceId: ''
  };
  const snapshot = await request(source, '/api/v1/sync/snapshot/page', {
    scope: syncScope,
    cursor: null
  });
  assert.equal(snapshot.items.length, 1);
  assert.equal(snapshot.complete, true);
  const checkpointId = newEntityId();
  const baseline = { scope: syncScope, checkpointId, cursor: snapshot.nextCursor };
  assert.equal(
    (await request(source, '/api/v1/sync/snapshot/commit-baseline', baseline)).result,
    'committed'
  );
  assert.equal(
    (await request(source, '/api/v1/sync/snapshot/commit-baseline', baseline)).result,
    'stale'
  );
  await upload('incremental.txt');
  const delta = await request(source, '/api/v1/sync/incremental/page', {
    scope: syncScope,
    checkpointId
  });
  assert.equal(delta.changes.length, 1);
  assert.equal(
    (
      await request(source, '/api/v1/sync/incremental/commit', {
        scope: syncScope,
        checkpointId,
        expected: delta.fromCursor,
        next: delta.nextCursor
      })
    ).result,
    'committed'
  );
  assert.equal(
    (await request(source, '/api/v1/sync/incremental/page', { scope: syncScope, checkpointId }))
      .changes.length,
    0
  );
  await request(
    source,
    '/api/v1/sync/snapshot/page',
    { scope: { ...syncScope, principal: { type: 'user', id: target.me.id } }, cursor: null },
    { status: 403 }
  );
  check('http_snapshot_incremental_ack_replay_and_principal_isolation');
  const replicaFile = join(root, 'replica-cache.json');
  const replicaItems = new Map();
  const replica = new SyncReplica({
    scope: syncScope,
    checkpointId: newEntityId(),
    transport: { post: (path, data) => request(source, path, data) },
    apply: async (batch) => {
      if (batch.kind === 'snapshot')
        for (const item of batch.items) replicaItems.set(item.id, item);
      else
        for (const change of batch.changes) {
          if (change.kind === 'delete') replicaItems.delete(change.resourceId);
          else replicaItems.set(change.resourceId, change.item);
        }
      await writeFile(replicaFile, JSON.stringify([...replicaItems.values()]));
    }
  });
  assert.equal((await replica.pull()).mode, 'baseline');
  assert.equal(JSON.parse(await readFile(replicaFile, 'utf8')).length, 2);
  await upload('replica-delta.txt');
  assert.equal((await replica.pull()).appliedChanges, 1);
  assert.equal(JSON.parse(await readFile(replicaFile, 'utf8')).length, 3);
  check('real_sync_replica_applies_http_baseline_and_delta_before_ack');
  // Advance the first consumer independently; each checkpoint owns its own cursor.
  const delta2 = await request(source, '/api/v1/sync/incremental/page', {
    scope: syncScope,
    checkpointId
  });
  await request(source, '/api/v1/sync/incremental/commit', {
    scope: syncScope,
    checkpointId,
    expected: delta2.fromCursor,
    next: delta2.nextCursor
  });
  const intent = {
    scope: { ...syncScope, resourceId: snapshot.items[0].id },
    resourceId: snapshot.items[0].id,
    requestKey: 'isolated-offline-edit',
    operation: 'upsert',
    payload: { name: '离线待同步' }
  };
  const queued = await request(source, '/api/v1/sync/intents', intent);
  assert.equal((await request(source, '/api/v1/sync/intents', intent)).intent.id, queued.intent.id);
  assert.equal(
    (
      await request(source, '/api/v1/sync/intents/reconnect', {
        scope: intent.scope,
        requestKey: intent.requestKey
      })
    ).decision,
    'open'
  );

  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  page.on('pageerror', (e) => report.pageErrors.push(e.message));
  await page.goto(`${source.origin}/session/${sessionId}`, { waitUntil: 'domcontentloaded' });
  await page
    .getByText('本地执行已完成，结果来自隔离的模型协议服务。', { exact: false })
    .first()
    .waitFor({ timeout: 15000 });
  await page.screenshot({ path: join(artifacts, 'local-session.png'), fullPage: true });
  assert.deepEqual(report.pageErrors, []);
  check('browser_loads_local_application_without_runtime_errors');
  const draftBox = page.getByRole('textbox').first();
  await draftBox.fill('折叠后仍保留的草稿');
  const currentUrl = page.url();
  await page.locator('.workspace-rail-brand').click();
  assert.equal(await page.getByRole('navigation', { name: '会话历史' }).isVisible(), false);
  await page.locator('.workspace-rail-brand').click();
  assert.equal(await page.getByRole('navigation', { name: '会话历史' }).isVisible(), true);
  assert.equal(page.url(), currentUrl);
  assert.equal(await draftBox.inputValue(), '折叠后仍保留的草稿');
  check('logo_toggles_history_without_changing_session_or_draft');
  const currentSession = (await request(source, `/api/v1/sessions/${sessionId}`)).session;
  await request(
    source,
    `/api/v1/sessions/${sessionId}`,
    { title: '人工确定的隔离会话', expectedRevision: currentSession.revision },
    { method: 'PATCH' }
  );
  await page
    .getByRole('navigation', { name: '会话历史' })
    .getByText('人工确定的隔离会话', { exact: true })
    .waitFor();
  assert.equal(await draftBox.inputValue(), '折叠后仍保留的草稿');
  check('renamed_title_refreshes_history_without_losing_draft');
  const sent = page
    .waitForResponse(
      (response) =>
        response.url().endsWith('/api/v1/session-inputs') && response.request().method() === 'POST'
    )
    .catch(() => null);
  await page.getByRole('textbox').first().fill('请结合上一条结果继续回复。');
  await page.getByRole('button', { name: '发送', exact: true }).click();
  const submitted = await sent;
  assert.ok(submitted, 'browser session input response was not received');
  assert.equal(submitted.status(), 202);
  const continuedId = await until('browser continuation binding', async () => {
    const id = (await request(source, `/api/v1/sessions/${sessionId}`)).session.mainRunId;
    return id && id !== runId ? id : null;
  });
  await settled(source, continuedId);
  assert.ok(JSON.stringify(seen.at(-1).messages).includes('本地执行已完成'));
  await page
    .getByRole('button', { name: '停止', exact: true })
    .waitFor({ state: 'hidden', timeout: 15000 });
  await page
    .getByText('本地执行已完成，结果来自隔离的模型协议服务。', { exact: true })
    .last()
    .waitFor({ timeout: 15000 });
  await page.screenshot({ path: join(artifacts, 'local-continuation.png'), fullPage: true });
  check('browser_submits_second_turn_with_prior_reply_in_model_context');
  assert.equal((await request(source, '/api/self/v1/models/default')).available, true);
  const beforeRestart = seen.length,
    accountId = source.me.accountId;
  await source.runtime.close();
  source.runtime = null;
  await boot(source);
  assert.equal(source.me.accountId, accountId);
  assert.equal(
    (
      await request(source, '/api/v1/sync/intents/reconnect', {
        scope: intent.scope,
        requestKey: intent.requestKey
      })
    ).decision,
    'open'
  );
  const acknowledged = await request(source, '/api/v1/sync/intents/settle', {
    scope: intent.scope,
    requestKey: intent.requestKey,
    outcome: { status: 'applied' }
  });
  assert.equal(acknowledged.intent.settled.status, 'applied');
  assert.equal(
    (
      await request(source, '/api/v1/sync/intents/reconnect', {
        scope: intent.scope,
        requestKey: intent.requestKey
      })
    ).decision,
    'settled'
  );
  check('offline_intent_survives_restart_and_reconnect_returns_durable_receipt');
  assert.equal((await source.runtime.runs.store.getRun(runId)).status, 'succeeded');
  assert.equal(
    (await request(source, '/api/v1/sync/incremental/page', { scope: syncScope, checkpointId }))
      .changes.length,
    0
  );
  assert.equal(seen.length, beforeRestart);
  const resumed = (await source.runtime.delegationInitiator()).initiator;
  await resumed.reconcile({ tenantId: source.me.tenantId }, sessionId, 100);
  assert.equal(seen.length, beforeRestart);
  assert.equal(
    (await request(source, `/api/v1/sessions/${sessionId}`)).session.title,
    '人工确定的隔离会话'
  );
  check(
    'restart_preserves_account_result_sync_cursor_and_outbound_enrollment_without_duplicate_execution'
  );
} catch (error) {
  report.error = error.stack;
  process.exitCode = 1;
  console.error(error);
  for (const host of hosts) {
    if (!host.runtime) continue;
    const db = host.runtime.runtime.context.sqliteDatabase;
    for (const table of ['sessions', 'session_inputs', 'agent_runs']) {
      try {
        console.error(
          host.name,
          table,
          JSON.stringify((await db.query(`SELECT id FROM ${table} LIMIT 3`)).rows)
        );
      } catch {
        // Best-effort diagnostics: a table may legitimately not exist yet on
        // this host, and the probe must never mask the real failure.
      }
    }
  }
} finally {
  await browser?.close();
  for (const host of hosts) await host.runtime?.close().catch((e) => console.error(e));
  await new Promise((done) => provider.close(done));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  report.modelRequests = seen.length;
  await writeFile(join(artifacts, 'report.json'), JSON.stringify(report, null, 2));
}
