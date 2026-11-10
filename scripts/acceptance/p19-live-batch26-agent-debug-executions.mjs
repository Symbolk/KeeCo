import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 26 — the agent/workflow debug compile + execution
// admission surface, used end to end over the assembled stack: mint a debug
// snapshot (replay idempotent), compile a debug runtime revision (real
// digests, execution mode + memory projections, TTL), admit a debug
// execution as a real tracked row (runtime authority 'debug', observable
// through the runtime execution detail), fail bounded on expired revision /
// inadmissible trigger / missing payload, and record operator-attested
// candidate validations (structural suite really executed by default).
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch26-agent-debug-executions.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local

import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4313');
const email = flag('email', 'p19-batch8@keeco.local');
const password = process.env['KEECO_P19_PASSWORD'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev system admin password)');
  process.exit(2);
}
const httpFetch = globalThis.fetch;
const runKey = randomUUID().slice(0, 8);

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

async function call(method, path, cookie, body) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return { status: response.status, json };
}

const login = await httpFetch(`${url}/api/v1/auth/login`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email, password })
});
const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
if (login.status !== 200 || cookie === '') {
  fail(`login: ${login.status}`);
  process.exit(1);
}

// ==================== agent debug surface ====================

const created = await call('POST', '/api/v1/agents', cookie, {
  name: `batch26-agent-${runKey}`
});
if (created.status !== 201 || !created.json['id']) fail(`agent create: ${created.status}`);
const agentId = created.json['id'];

// Bind a memory plugin operation so the compile projection is observable.
const draft = await call('GET', `/api/v1/agents/draft?agentId=${agentId}`, cookie);
if (draft.status !== 200) fail(`agent draft: ${draft.status}`);
const specWithMemory = {
  ...draft.json['spec'],
  pluginBindings: [
    {
      id: 'mem-1',
      pluginDependencyId: `sha256:${'d'.repeat(64)}`,
      operations: ['append_message', 'recall_context']
    }
  ]
};
const draftUpdated = await call('POST', `/api/v1/agents/draft/update?agentId=${agentId}`, cookie, {
  expectedVersion: draft.json['version'],
  spec: specWithMemory
});
if (draftUpdated.status !== 200) fail(`agent draft update: ${draftUpdated.status}`);

// ---- debug snapshot mint + replay
const snapshot = await call('POST', `/api/v1/agents/debug-snapshots?agentId=${agentId}`, cookie);
if (snapshot.status !== 201 || !/^asnap_/.test(snapshot.json['id'] ?? '')) {
  fail(`debug snapshot mint: ${snapshot.status} ${JSON.stringify(snapshot.json)}`);
}
const snapshotId = snapshot.json['id'];
if (snapshot.json['authorityDigest'] !== snapshot.json['behaviorDigest']) {
  fail('debug snapshot authorityDigest must equal behaviorDigest for unbound snapshots');
}
const snapshotReplay = await call(
  'POST',
  `/api/v1/agents/debug-snapshots?agentId=${agentId}`,
  cookie
);
if (snapshotReplay.status !== 200 || snapshotReplay.json['id'] !== snapshotId) {
  fail(`debug snapshot replay: ${snapshotReplay.status}`);
}

// ---- compile + replay
const compiled = await call(
  'POST',
  `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agentId}&agentAuthoringSnapshotId=${snapshotId}`,
  cookie,
  { ttlSeconds: 3600 }
);
if (compiled.status !== 201 || !/^adbg_/.test(compiled.json['id'] ?? '')) {
  fail(`debug compile: ${compiled.status} ${JSON.stringify(compiled.json)}`);
}
const revision = compiled.json;
if (!/^sha256:[0-9a-f]{64}$/.test(revision['revisionDigest'] ?? '')) {
  fail('debug revision digest must be a real sha256 digest');
}
if (revision['executionMode'] !== 'sandbox') fail(`executionMode: ${revision['executionMode']}`);
if (revision['memoryConfigured'] !== true) fail('memoryConfigured must project the memory binding');
if (
  JSON.stringify(revision['triggers']) !==
  JSON.stringify([{ triggerId: 'agent-debug-manual', kind: 'manual' }])
) {
  fail(`triggers: ${JSON.stringify(revision['triggers'])}`);
}
const ttlMs = new Date(revision['expiresAt']).getTime() - Date.now();
if (ttlMs <= 3_500_000 || ttlMs > 3_600_000) fail(`ttlSeconds honored: ${ttlMs}ms`);
const compileReplay = await call(
  'POST',
  `/api/v1/agents/debug-snapshots/runtime-revisions?agentId=${agentId}&agentAuthoringSnapshotId=${snapshotId}`,
  cookie,
  { ttlSeconds: 3600 }
);
if (compileReplay.status !== 200 || compileReplay.json['id'] !== revision['id']) {
  fail(`debug compile replay: ${compileReplay.status}`);
}

// ---- execution admission: a real tracked row with runtime authority 'debug'
const admitted = await call(
  'POST',
  `/api/v1/agents/debug-runtime-revisions/executions?agentId=${agentId}&agentDebugRuntimeRevisionId=${revision['id']}`,
  cookie,
  { payload: { message: `batch26-${runKey}` } }
);
if (admitted.status !== 201 || admitted.json['created'] !== true) {
  fail(`debug execution admission: ${admitted.status} ${JSON.stringify(admitted.json)}`);
}
const admission = admitted.json;
if (admission['agentDebugRuntimeRevisionId'] !== revision['id']) fail('admission revision id');
if (admission['runtimeRevisionDigest'] !== revision['revisionDigest']) {
  fail('admission runtimeRevisionDigest must echo the compiled revision digest');
}
if (!/^sha256:[0-9a-f]{64}$/.test(admission['agentPlanDigest'] ?? ''))
  fail('admission plan digest');

const observed = await call(
  'GET',
  `/api/runtime/v1/agent-executions/detail?executionID=${admission['executionId']}`,
  cookie
);
if (observed.status !== 200) fail(`execution detail: ${observed.status}`);
if (observed.json['runtimeAuthority'] !== 'debug') {
  fail(`execution runtimeAuthority must be debug: ${observed.json['runtimeAuthority']}`);
}
if (observed.json['runtimeRevisionDigest'] !== revision['revisionDigest']) {
  fail('execution row must carry the debug revision digest');
}
if (observed.json['status'] !== 'pending') {
  fail(
    `debug execution must stay pending until a runtime adapter picks it up: ${observed.json['status']}`
  );
}

// ---- fail-bounded admissions
const unknownRevision = await call(
  'POST',
  `/api/v1/agents/debug-runtime-revisions/executions?agentId=${agentId}&agentDebugRuntimeRevisionId=adbg_missing`,
  cookie,
  { payload: {} }
);
if (unknownRevision.status !== 404) fail(`unknown revision: ${unknownRevision.status}`);
const badTrigger = await call(
  'POST',
  `/api/v1/agents/debug-runtime-revisions/executions?agentId=${agentId}&agentDebugRuntimeRevisionId=${revision['id']}`,
  cookie,
  { triggerId: 'nope', payload: {} }
);
if (badTrigger.status !== 422) fail(`inadmissible trigger: ${badTrigger.status}`);
const noPayload = await call(
  'POST',
  `/api/v1/agents/debug-runtime-revisions/executions?agentId=${agentId}&agentDebugRuntimeRevisionId=${revision['id']}`,
  cookie,
  {}
);
if (noPayload.status !== 400) fail(`missing payload: ${noPayload.status}`);

// ---- candidate validations (structural default + operator attestation)
const candidate = await call('POST', `/api/v1/agents/candidates?agentId=${agentId}`, cookie, {
  requiredSuites: ['suite-smoke']
});
if (candidate.status !== 201) fail(`candidate create: ${candidate.status}`);
const candidateId = candidate.json['id'];

const structural = await call(
  'POST',
  `/api/v1/agents/candidates/validations?agentId=${agentId}&candidateId=${candidateId}`,
  cookie,
  {}
);
if (structural.status !== 200) fail(`structural validation: ${structural.status}`);
const structuralList = structural.json;
if (!Array.isArray(structuralList) || structuralList.length !== 1) {
  fail(`structural validation list: ${JSON.stringify(structuralList)}`);
}
if (structuralList[0]['suite'] !== 'spec-canonical' || structuralList[0]['result'] !== 'passed') {
  fail(`structural validation evidence: ${JSON.stringify(structuralList[0])}`);
}

const attestedBody = {
  suite: 'suite-smoke',
  result: 'failed',
  reasonCodes: ['smoke.timeout'],
  findings: [{ code: 'smoke.timeout', path: '/probe', expected: 'ok', actual: 'timeout' }]
};
const attested = await call(
  'POST',
  `/api/v1/agents/candidates/validations?agentId=${agentId}&candidateId=${candidateId}`,
  cookie,
  attestedBody
);
if (attested.status !== 200) fail(`attested validation: ${attested.status}`);
if (!Array.isArray(attested.json) || attested.json.length !== 2) {
  fail(`attested validation list: ${JSON.stringify(attested.json)}`);
}
const attestedReplay = await call(
  'POST',
  `/api/v1/agents/candidates/validations?agentId=${agentId}&candidateId=${candidateId}`,
  cookie,
  attestedBody
);
if (attestedReplay.status !== 200 || attestedReplay.json.length !== 2) {
  fail(`attested validation replay: ${attestedReplay.status}`);
}
const evidenceRead = await call(
  'GET',
  `/api/v1/agents/candidates/evidence?agentId=${agentId}&candidateId=${candidateId}`,
  cookie
);
if (evidenceRead.status !== 200 || evidenceRead.json.length !== 2) {
  fail(`evidence readback: ${evidenceRead.status}`);
}

// ==================== workflow debug execution admission ====================

const workflow = await call('POST', '/api/v1/workflows', cookie, {
  name: `batch26-workflow-${runKey}`
});
if (workflow.status !== 201 || !workflow.json['id']) fail(`workflow create: ${workflow.status}`);
const workflowId = workflow.json['id'];

const wfSnapshot = await call(
  'POST',
  `/api/v1/workflows/debug-snapshots?workflowId=${workflowId}`,
  cookie
);
if (wfSnapshot.status !== 201 || !wfSnapshot.json['id']) {
  fail(`workflow debug snapshot: ${wfSnapshot.status} ${JSON.stringify(wfSnapshot.json)}`);
}
const wfCompiled = await call(
  'POST',
  `/api/v1/workflows/debug-snapshots/runtime-revisions?workflowId=${workflowId}&workflowAuthoringSnapshotId=${wfSnapshot.json['id']}`,
  cookie,
  {}
);
if (wfCompiled.status !== 201 || !/^wdbg_/.test(wfCompiled.json['id'] ?? '')) {
  fail(`workflow debug compile: ${wfCompiled.status} ${JSON.stringify(wfCompiled.json)}`);
}
const wfAdmitted = await call(
  'POST',
  `/api/v1/workflows/debug-runtime-revisions/executions?workflowId=${workflowId}&workflowDebugRuntimeRevisionId=${wfCompiled.json['id']}`,
  cookie,
  { payload: { message: `batch26-wf-${runKey}` } }
);
if (wfAdmitted.status !== 201 || wfAdmitted.json['created'] !== true) {
  fail(`workflow debug admission: ${wfAdmitted.status} ${JSON.stringify(wfAdmitted.json)}`);
}
if (wfAdmitted.json['workflowDebugRuntimeRevisionId'] !== wfCompiled.json['id']) {
  fail('workflow admission revision id');
}
const wfObserved = await call(
  'GET',
  `/api/runtime/v1/executions/detail?executionID=${wfAdmitted.json['executionId']}`,
  cookie
);
if (wfObserved.status !== 200) fail(`workflow execution detail: ${wfObserved.status}`);
if (wfObserved.json['runtimeAuthority'] !== 'debug') {
  fail(`workflow execution runtimeAuthority must be debug: ${wfObserved.json['runtimeAuthority']}`);
}
if (wfObserved.json['status'] !== 'pending') {
  fail(`workflow debug execution must stay pending: ${wfObserved.json['status']}`);
}

if (failures > 0) {
  console.error(`batch26 acceptance FAILED (${failures} failures)`);
  process.exit(1);
}
console.log('batch26 acceptance OK');
