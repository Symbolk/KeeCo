// T-prime P1 acceptance: TWO real personal-local hosts complete the PRODUCTION
// outbound enrollment loop — no test-seeded credential row anywhere.
//
//   1. source asks target for a one-shot pairing invitation (real HTTP);
//   2. source calls its own production enrollment route
//      (POST /api/v1/connectors/devices/enrollments), which generates the
//      device key, consumes the invitation AT the target and records the
//      sealed credential — the script never writes the row;
//   3. the sealed row is asserted at rest: the stored cell is not the usable
//      credential, and the plaintext key appears in no file of either host;
//   4. both hosts close and reopen; the enrollment, the account and the
//      parent run survive;
//   5. delegation over the SAME `cloud:<tenantId>` scope goes out with the real
//      Bearer, is authorized at the target, runs there and settles in the
//      source's durable ledger;
//   6. rotation, a locked keyring and revocation each assert their own honest
//      outcome.
//
// Exit codes: 0 = every phase passed; 1 = a phase failed. A phase that cannot
// run because a prerequisite is missing fails with its reason — this script
// never reports BLOCKED and never exits 0 while a phase is unproven. (The
// rotation phase used to be BLOCKED on the target-side auth leg; A01 landed
// the credential-proof rotate route on 2026-10-18, so it is a hard assertion
// here now.)
//
// Nothing here reads ~/.keeco, the shared PostgreSQL schema, the daily
// services, or real credentials: two disposable SQLite owners under a fresh
// temp root, two in-memory test vaults, one loopback model fixture.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'node:http';
import { configSchema } from '@keeco/config';
import { newEntityId } from '@keeco/ids';
import { ProviderCredentialResolver } from '@keeco/model-gateway';
import { startPersonalLocal } from '../../apps/api/dist/local-entry.js';

const root = await mkdtemp(join(tmpdir(), 'keeco-outbound-admission-'));
const artifacts = resolve('.local/edge-cloud-acceptance/personal-local-outbound-admission');
await mkdir(artifacts, { recursive: true });
const report = {
  isolated: true,
  provider: 'loopback protocol fixture (no cloud/model service)',
  checks: [],
  cleaned: false
};
const pass = (name) => {
  report.checks.push({ name, status: 'passed' });
  console.log(`PASS ${name}`);
};
const hosts = [];
const seen = [];

// --- loopback model fixture (same shape the other personal-local scripts use)
const provider = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(req.headers.authorization, 'Bearer isolated-test-key');
  seen.push({ model: body.model, messages: body.messages });
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const choice of [
    {
      index: 0,
      delta: { role: 'assistant', content: '出站登记验收完成，结果来自隔离的模型协议服务。' },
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
  const server = createServer();
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const port = server.address().port;
  await new Promise((done) => server.close(done));
  return port;
};

const request = async (host, path, data, options = {}) => {
  const res = await fetch(`${host.origin}${path}`, {
    method: data === undefined ? 'GET' : 'POST',
    headers: {
      origin: host.origin,
      cookie: host.cookie ?? '',
      'content-type': 'application/json',
      ...options.headers
    },
    ...(data === undefined ? {} : { body: JSON.stringify(data) })
  });
  const body = await res.json().catch(() => null);
  if (options.allowStatus) return { status: res.status, body };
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

// `cloudOrigin` is pure infrastructure YAML (an origin only — no path, query or
// credentials). A01, 2026-10-18: without it a cloud scope is HONESTLY UNROUTED
// (`config` contract: durable order stays in the outbox, reconcile retries once
// an origin exists), so a revoked-enrollment run would answer
// `pending_admission` instead of the typed credential refusal. Phase 7 needs
// those two variables separated: routing must still exist, the credential must
// be the missing thing. The enrolled baseUrl still wins over cloudOrigin, so
// the first six phases route exactly as before.
const makeHost = async (name, options = {}) => {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const key = randomBytes(32);
  const host = {
    name,
    origin,
    key,
    mode: 'available',
    vault: {
      id: name,
      state: async () => host.mode,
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
        ...(options.cloudOrigin === undefined ? {} : { cloudOrigin: options.cloudOrigin })
      },
      artifacts: { directory: join(root, `${name}-attachments`) },
      logging: { level: 'warn' }
    })
  };
  hosts.push(host);
  await boot(host);
  return host;
};

const rows = async (host, sql, params = []) =>
  (await host.runtime.runtime.context.sqliteDatabase.query(sql, params)).rows;

const outboundRow = async (host, scope) =>
  (
    await rows(
      host,
      'SELECT device_key,key_key_id,generation,base_url,target_tenant_id FROM identity_outbound_target_credentials WHERE target_scope=?',
      [scope]
    )
  )[0] ?? null;

const devicePort = (host) => host.runtime.runtime.context.connections.managementPort('devices');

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

const scanFiles = async (directory) => {
  const files = [];
  const walk = async (current) => {
    const entries = await readdir(current, { withFileTypes: true }).catch(() => null);
    if (entries === null) return;
    for (const entry of entries) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) await walk(path);
      else files.push({ path, bytes: await readFile(path).catch(() => null) });
    }
  };
  await walk(directory);
  return files.filter((file) => file.bytes !== null);
};
const appearsIn = (files, text) =>
  files.filter((file) => file.bytes.includes(Buffer.from(text, 'utf8'))).map((file) => file.path);

try {
  // Target first: the source's infrastructure origin is the target it will
  // route to once the enrolled row is revoked (phase 7).
  const target = await makeHost('target'),
    source = await makeHost('source', { cloudOrigin: target.origin });
  await seedModel(source);
  await seedModel(target);
  pass('two_local_sqlite_hosts_with_distinct_accounts_and_vaults');

  // A parent run on the source: delegation names it, exactly like the product.
  const draft = await request(source, '/api/v1/session-drafts', {}, { status: 201 });
  const input = await request(
    source,
    '/api/v1/session-inputs',
    { submissionToken: draft.submissionToken, kind: 'advance', text: '请回复本地执行结果。' },
    { status: 202 }
  );
  const sessionId = input.sessionId ?? input.session?.id;
  assert.ok(sessionId);
  const runId = await until(
    'session run binding',
    async () => (await request(source, `/api/v1/sessions/${sessionId}`)).session.mainRunId
  );
  await settled(source, runId);
  pass('source_parent_run_exists_before_delegation');

  // --- 1. PRODUCTION enrollment: the invitation burns at the target, the key
  // is generated inside the route, and the row is written by the route.
  const invitation = await request(target, '/api/v1/connectors/devices/pairing/invitations', {
    purpose: 'device-connect'
  });
  const scope = `cloud:${target.me.tenantId}`;
  const enrollment = await request(source, '/api/v1/connectors/devices/enrollments', {
    targetScope: scope,
    targetBaseUrl: target.origin,
    code: invitation.code
  });
  assert.equal(enrollment.state, 'enrolled');
  assert.equal(enrollment.targetScope, scope);
  assert.equal(enrollment.tenantId, target.me.tenantId);
  assert.equal(enrollment.baseUrl, `${target.origin}/`);
  assert.equal(enrollment.generation, 1);
  pass('production_enrollment_route_consumes_invitation_and_records_row');

  // --- 2. Sealed at rest: the stored cell is not the usable credential, and
  // the plaintext is whatever the store hands back through its sealed read.
  const stored = await outboundRow(source, scope);
  assert.ok(stored, 'the enrollment route wrote no row');
  assert.ok(String(stored.key_key_id ?? '').length > 0, 'row has no keyring binding');
  assert.equal(String(stored.target_tenant_id), target.me.tenantId);
  assert.equal(String(stored.base_url), `${target.origin}/`);
  const lookup = await devicePort(source).outboundCredentialOf(scope);
  assert.equal(lookup?.kind, 'ok');
  const deviceKey = lookup.deviceKey;
  assert.ok(deviceKey.length > 20);
  assert.notEqual(String(stored.device_key), deviceKey);
  // The target hashes presented keys, so the cell above is inert at the wire…
  const sealedProbe = await request(target, '/api/v1/connectors/devices/credentials/status', {
    deviceKey: String(stored.device_key)
  });
  assert.equal(sealedProbe, null);
  // …while the real key is what the target paired.
  const liveProbe = await request(target, '/api/v1/connectors/devices/credentials/status', {
    deviceKey
  });
  assert.equal(liveProbe?.state, 'eligible');
  assert.equal(liveProbe.accountId, target.me.accountId);
  pass('stored_cell_is_sealed_not_the_usable_credential');

  // --- 3. Both hosts close and reopen; nothing may be lost or duplicated.
  const accountId = source.me.accountId;
  await source.runtime.close();
  source.runtime = null;
  await target.runtime.close();
  target.runtime = null;
  await boot(source);
  await boot(target);
  assert.equal(source.me.accountId, accountId);
  const afterRestart = await outboundRow(source, scope);
  assert.ok(afterRestart, 'enrollment row did not survive the restart');
  const resumedLookup = await devicePort(source).outboundCredentialOf(scope);
  assert.equal(resumedLookup?.kind, 'ok');
  assert.equal(resumedLookup.deviceKey, deviceKey);
  pass('both_hosts_restart_and_the_sealed_enrollment_still_reads');

  // --- 4. Real HTTP Bearer delegation over the enrolled cloud scope.
  const targetRunsBefore = Number(
    (await rows(target, 'SELECT COUNT(*) AS n FROM agent_runs'))[0]?.n
  );
  const initiator = (await source.runtime.delegationInitiator()).initiator;
  const delegationId = newEntityId();
  const taskPrompt = '请在另一台本地设备上回复执行结果。';
  const delegated = await initiator.delegate(
    { tenantId: source.me.tenantId },
    sessionId,
    {
      delegationId,
      parentRunId: runId,
      kind: 'task',
      taskPrompt,
      resultSchema: { type: 'string' },
      context: { taskPrompt, inputs: {} },
      recoveryCapability: null,
      depth: 1,
      resourceKeys: [],
      waitFor: [],
      createdByType: 'human',
      createdById: source.me.id,
      authorityCeiling: null,
      now: new Date()
    },
    scope,
    { hardDeadline: Date.now() + 120000, budgetReference: null }
  );
  assert.equal(delegated.status, 'dispatched', JSON.stringify(delegated));
  const remoteRunId = delegated.receipt.runId;
  assert.ok(
    Number((await rows(target, 'SELECT COUNT(*) AS n FROM agent_runs'))[0]?.n) > targetRunsBefore
  );
  await settled(target, remoteRunId);
  await target.runtime.delegationTarget.service.recover(target.me.tenantId, 100);
  await initiator.reconcile({ tenantId: source.me.tenantId }, sessionId, 100);
  const result = await target.runtime.delegationTarget.service.readResult(
    target.me.tenantId,
    delegated.orderKey
  );
  assert.match(String(result), /出站登记验收完成/);
  const delegationRow =
    await source.runtime.runtime.context.personalLocalSessions.delegations.getDelegation(
      { tenantId: source.me.tenantId },
      sessionId,
      delegationId
    );
  assert.equal(delegationRow.state, 'settled');
  assert.equal(delegationRow.result, result);
  pass('enrolled_cloud_scope_delegates_with_real_bearer_and_settles_same_ledger');

  // --- 5. Rotation. The production rotate route presents the stored device
  // key as its Bearer proof; the target's credential twin accepts a non-`acs_`
  // Bearer (A01, 2026-10-18). A 200 that advances the generation is the
  // REQUIRED answer now; a 401 is a real regression, never a blocked phase.
  const rotation = await request(
    source,
    '/api/v1/connectors/devices/enrollments/rotate',
    { targetScope: scope },
    { allowStatus: true }
  );
  assert.equal(
    rotation.status,
    200,
    `rotation answered ${rotation.status}: ${JSON.stringify(rotation.body)}`
  );
  assert.equal(rotation.body?.state, 'rotated');
  assert.equal(rotation.body.generation, 2);
  const rotatedRow = await outboundRow(source, scope);
  assert.equal(Number(rotatedRow.generation), 2);
  assert.notEqual(String(rotatedRow.device_key), String(stored.device_key));
  const retiredProbe = await request(target, '/api/v1/connectors/devices/credentials/status', {
    deviceKey
  });
  assert.equal(retiredProbe, null);
  pass('rotation_via_production_route_advances_generation_and_retires_the_old_key');

  // --- 6. A locked keyring fails closed. The composition unseals at boot
  // (local-entry.ts:1043 `await secrets.box()`), so a locked provider may
  // either refuse to start at all or start and refuse every secret-bearing
  // call; BOTH are fail-closed and neither may record anything. The facts-only
  // read face still answers, and unlocking recovers without a re-enrollment.
  source.mode = 'locked';
  await source.runtime.close();
  source.runtime = null;
  const lockedScope = `cloud:locked-${randomBytes(4).toString('hex')}`;
  let lockedBootRefused = false;
  try {
    await boot(source);
  } catch (error) {
    lockedBootRefused = true;
    // A rejected start is the strongest fail-closed answer: no half-capable
    // service is listening. The partial runtime, if any, owns no use here.
    source.runtime = null;
    console.log(`locked keyring: composition refused to start (${error?.code ?? error})`);
  }
  if (lockedBootRefused) {
    const reachable = await fetch(`${source.origin}/api/v1/me`).then(
      () => true,
      () => false
    );
    assert.equal(reachable, false, 'a refused start still answers HTTP');
  } else {
    const lockedRotate = await request(
      source,
      '/api/v1/connectors/devices/enrollments/rotate',
      { targetScope: scope },
      { allowStatus: true }
    );
    assert.equal(lockedRotate.status, 409);
    assert.equal(lockedRotate.body?.error?.code, 'OUTBOUND_SECRETS_UNAVAILABLE');
    const lockedInvitation = await request(
      target,
      '/api/v1/connectors/devices/pairing/invitations',
      { purpose: 'device-connect' }
    );
    const lockedEnroll = await request(
      source,
      '/api/v1/connectors/devices/enrollments',
      {
        targetScope: lockedScope,
        targetBaseUrl: target.origin,
        code: lockedInvitation.code
      },
      { allowStatus: true }
    );
    assert.equal(lockedEnroll.status, 409);
    assert.equal(lockedEnroll.body?.error?.code, 'OUTBOUND_SECRETS_UNAVAILABLE');
    assert.equal(lockedEnroll.body?.error?.remoteConsumed, true);
    assert.equal(lockedEnroll.body?.error?.enrolled, false);
    assert.equal(await outboundRow(source, lockedScope), null);
  }
  source.mode = 'available';
  await source.runtime?.close();
  source.runtime = null;
  await boot(source);
  const recovered = await devicePort(source).outboundCredentialOf(scope);
  assert.equal(recovered?.kind, 'ok');
  pass('locked_keyring_fails_closed_and_unlock_recovers_without_re_enrollment');

  // --- 7. Revocation: gone locally, idempotent, and the next delegation never
  // reaches the target.
  const runsBeforeRevokedDelegation = Number(
    (await rows(target, 'SELECT COUNT(*) AS n FROM agent_runs'))[0]?.n
  );
  const inboxBeforeRevokedDelegation = Number(
    (await rows(target, 'SELECT COUNT(*) AS n FROM delegation_inbox_orders'))[0]?.n
  );
  const revoked = await request(source, '/api/v1/connectors/devices/enrollments/revoke', {
    targetScope: scope
  });
  assert.equal(revoked.state, 'revoked');
  assert.equal(await outboundRow(source, scope), null);
  const revokedAgain = await request(source, '/api/v1/connectors/devices/enrollments/revoke', {
    targetScope: scope
  });
  assert.equal(revokedAgain.state, 'revoked');
  const resumedInitiator = (await source.runtime.delegationInitiator()).initiator;
  const refusedDelegationId = newEntityId();
  // A01 (2026-10-18): the initiator is durable-first — the delegation row is
  // inserted as 'pending' BEFORE the transport asks for a credential, so the
  // revoked enrollment surfaces as a typed local throw, not a settled 'failed'
  // record. Assert the honest shape: typed refusal, zero wire, pending row.
  let refusal = null;
  try {
    await resumedInitiator.delegate(
      { tenantId: source.me.tenantId },
      sessionId,
      {
        delegationId: refusedDelegationId,
        parentRunId: runId,
        kind: 'task',
        taskPrompt,
        resultSchema: { type: 'string' },
        context: { taskPrompt, inputs: {} },
        recoveryCapability: null,
        depth: 1,
        resourceKeys: [],
        waitFor: [],
        createdByType: 'human',
        createdById: source.me.id,
        authorityCeiling: null,
        now: new Date()
      },
      scope,
      { hardDeadline: Date.now() + 120000, budgetReference: null }
    );
  } catch (error) {
    refusal = error;
  }
  assert.ok(refusal, 'a revoked enrollment still returned a delegation receipt');
  assert.equal(refusal.code, 'delegation_credential_unavailable', String(refusal?.message));
  const durableRow = (
    await rows(source, 'SELECT state FROM session_delegations WHERE id=?', [refusedDelegationId])
  )[0];
  assert.equal(
    durableRow?.state,
    'pending',
    'the durable-first delegation row must stay pending, not be rewritten to failed'
  );
  await new Promise((done) => setTimeout(done, 300));
  assert.equal(
    Number((await rows(target, 'SELECT COUNT(*) AS n FROM agent_runs'))[0]?.n),
    runsBeforeRevokedDelegation,
    'a revoked enrollment still produced a remote run'
  );
  assert.equal(
    Number((await rows(target, 'SELECT COUNT(*) AS n FROM delegation_inbox_orders'))[0]?.n),
    inboxBeforeRevokedDelegation,
    'a revoked enrollment still reached the target inbox (wire was burned)'
  );
  pass('revocation_is_durable_idempotent_and_blocks_the_next_delegation');

  // --- 8. No plaintext credential (nor either host master key) anywhere under
  // the disposable root. Read after the final close so no in-flight writer
  // hides a cell.
  await source.runtime.close();
  source.runtime = null;
  await target.runtime.close();
  target.runtime = null;
  const allFiles = await scanFiles(root);
  assert.deepEqual(appearsIn(allFiles, deviceKey), [], 'the plaintext key is on disk');
  const rawLeaks = (raw) =>
    allFiles.filter((file) => file.bytes.includes(raw)).map((file) => file.path);
  assert.deepEqual(rawLeaks(source.key), [], 'source master key material is on disk');
  assert.deepEqual(rawLeaks(target.key), [], 'target master key material is on disk');
  pass('no_credential_or_master_key_plaintext_under_the_isolated_root');
} catch (error) {
  report.error = error.stack;
  console.error(error);
} finally {
  for (const host of hosts) await host.runtime?.close().catch((error) => console.error(error));
  await new Promise((done) => provider.close(done));
  await rm(root, { recursive: true, force: true });
  report.cleaned = true;
  report.modelRequests = seen.length;
  await writeFile(join(artifacts, 'report.json'), JSON.stringify(report, null, 2));
  if (report.error) process.exitCode = 1;
}
