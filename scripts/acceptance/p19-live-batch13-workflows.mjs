import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 13 — the workflows authoring/production surface over
// the assembled stack: create with idempotent replay, detail, rename (meta
// CAS), draft CAS round trip (stale 409), editor-document CAS round trip,
// revisions read, the candidate → validation → admission → runtime revision
// → release → release revocation → admission revocation chain, the debug
// snapshot → compile pair with replay, the authorization-mode write, the
// self-scope list mirror, and the external import envelope (minimal valid
// coze envelope — the honest outcome is imported or needs_resolution).
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch13-workflows.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4312');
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

// ---- authorization mode (operator write, ephemeral view)
const authMode = await call('POST', '/api/v1/workflows/authorization-mode', cookie, {
  mode: 'observe'
});
if (authMode.status !== 200) fail(`authorization-mode: ${authMode.status}`);

// ---- create + idempotent replay
const createBody = { name: `batch13-workflow-${runKey}`, idempotencyKey: `batch13-${runKey}` };
const created = await call('POST', '/api/v1/workflows', cookie, createBody);
if (created.status !== 201 || !created.json['id']) fail(`create: ${created.status}`);
const workflowId = created.json['id'];
const replay = await call('POST', '/api/v1/workflows', cookie, createBody);
if (replay.status !== 200 || replay.json['id'] !== workflowId) {
  fail(`create idempotent replay: ${replay.status}`);
}

// ---- self-scope list mirror (residual surface; honest page)
const selfList = await call('GET', '/api/self/v1/workflows', cookie);
if (selfList.status !== 200) fail(`self workflows list: ${selfList.status}`);

// ---- detail + rename (metadata CAS)
const detail = await call('GET', `/api/v1/workflows/detail?workflowId=${workflowId}`, cookie);
if (detail.status !== 200 || detail.json['id'] !== workflowId) fail(`detail: ${detail.status}`);
const renamed = await call('POST', `/api/v1/workflows/rename?workflowId=${workflowId}`, cookie, {
  expectedVersion: detail.json['version'],
  name: `batch13-workflow-${runKey}-renamed`
});
if (renamed.status !== 200 || renamed.json['name'] !== `batch13-workflow-${runKey}-renamed`) {
  fail(`rename: ${renamed.status}`);
}

// ---- draft CAS round trip
const draft = await call('GET', `/api/v1/workflows/draft?workflowId=${workflowId}`, cookie);
if (draft.status !== 200 || typeof draft.json['version'] !== 'number') {
  fail(`draft: ${draft.status}`);
}
const draftV1 = draft.json['version'];
const saved = await call('POST', `/api/v1/workflows/draft/save?workflowId=${workflowId}`, cookie, {
  expectedVersion: draftV1,
  spec: draft.json['spec']
});
if (saved.status !== 200 || saved.json['version'] !== draftV1 + 1) {
  fail(`draft save: ${saved.status}`);
}
const staleSave = await call(
  'POST',
  `/api/v1/workflows/draft/save?workflowId=${workflowId}`,
  cookie,
  { expectedVersion: draftV1, spec: draft.json['spec'] }
);
if (staleSave.status !== 409) fail(`draft save stale CAS: ${staleSave.status}`);

// ---- editor document CAS round trip
const editor = await call(
  'GET',
  `/api/v1/workflows/editor-document?workflowId=${workflowId}`,
  cookie
);
if (editor.status !== 200 || typeof editor.json['viewVersion'] !== 'number') {
  fail(`editor document: ${editor.status}`);
}
const editorSave = await call(
  'POST',
  `/api/v1/workflows/editor-document/save?workflowId=${workflowId}`,
  cookie,
  { expectedVersion: editor.json['viewVersion'], document: editor.json['document'] }
);
if (
  editorSave.status !== 200 ||
  editorSave.json['viewVersion'] !== editor.json['viewVersion'] + 1
) {
  fail(`editor document save: ${editorSave.status}`);
}

// ---- revisions read side (pre-candidate: honest list, may be empty)
const revisions = await call('GET', `/api/v1/workflows/revisions?workflowId=${workflowId}`, cookie);
if (revisions.status !== 200 || !Array.isArray(revisions.json)) {
  fail(`revisions: ${revisions.status}`);
}

// ---- candidate → validation → admission
const candidate = await call(
  'POST',
  `/api/v1/workflows/candidates?workflowId=${workflowId}`,
  cookie
);
if (candidate.status !== 201 || !candidate.json['candidate']?.['id']) {
  fail(`candidate: ${candidate.status} ${JSON.stringify(candidate.json)}`);
}
const candidateId = candidate.json?.['candidate']?.['id'] ?? 'missing';
const candidateReplay = await call(
  'POST',
  `/api/v1/workflows/candidates?workflowId=${workflowId}`,
  cookie
);
if (candidateReplay.status !== 200 || candidateReplay.json['created'] !== false) {
  fail(`candidate replay: ${candidateReplay.status}`);
}

// The admission controller approves iff every required suite has passed
// evidence (the platform pins a built-in 'spec-canonical' suite); record a
// passed row for each suite the candidate actually requires.
const requiredSuites = candidate.json?.['candidate']?.['requiredSuites'] ?? [];
for (const suite of requiredSuites) {
  const validation = await call(
    'POST',
    `/api/v1/workflows/candidates/validations?workflowId=${workflowId}&candidateId=${candidateId}`,
    cookie,
    { suite, result: 'passed', reasonCodes: ['batch13-acceptance'] }
  );
  if (validation.status !== 200 || !Array.isArray(validation.json)) {
    fail(`candidate validation (${suite}): ${validation.status}`);
  }
}

const admission = await call(
  'POST',
  `/api/v1/workflows/candidates/admission-decisions?workflowId=${workflowId}&candidateId=${candidateId}`,
  cookie
);
if (admission.status !== 201 || !admission.json['decision']?.['id']) {
  fail(`admission decision: ${admission.status} ${JSON.stringify(admission.json)}`);
}
const decisionId = admission.json?.['decision']?.['id'] ?? 'missing';
const revisionId = admission.json?.['revision']?.['id'] ?? null;
if (!revisionId) {
  // releases only accept admission-minted revisions (agent_approval_required
  // otherwise) — no revision means the admission chain itself failed
  fail(`admission did not mint a revision: ${JSON.stringify(admission.json)}`);
}

// ---- release + runtime revision detail + release revocation
const release = await call('POST', `/api/v1/workflows/releases?workflowId=${workflowId}`, cookie, {
  revisionId,
  channel: 'stable',
  environmentId: `batch13-env-${runKey}`,
  releaseNotes: `batch13 ${runKey}`
});
if (release.status !== 201 || !release.json['release']?.['id']) {
  fail(`release: ${release.status} ${JSON.stringify(release.json)}`);
}
const releaseId = release.json?.['release']?.['id'] ?? 'missing';
const runtimeRevisionId = release.json['runtimeRevision']?.['id'] ?? null;
if (!runtimeRevisionId) fail('release did not mint a runtime revision');

const releases = await call('GET', `/api/v1/workflows/releases?workflowId=${workflowId}`, cookie);
if (releases.status !== 200 || !(releases.json ?? []).some((item) => item['id'] === releaseId)) {
  fail(`releases list: ${releases.status}`);
}

const runtimeDetail = await call(
  'GET',
  `/api/v1/workflows/runtime-revisions/detail?workflowRuntimeRevisionId=${runtimeRevisionId}`,
  cookie
);
if (runtimeDetail.status !== 200 || runtimeDetail.json['id'] !== runtimeRevisionId) {
  fail(`runtime revision detail: ${runtimeDetail.status}`);
}

const releaseRevocation = await call(
  'POST',
  `/api/v1/workflows/releases/revocations?workflowId=${workflowId}&releaseId=${releaseId}`,
  cookie,
  { reasonCode: 'batch13-acceptance' }
);
if (
  releaseRevocation.status !== 200 ||
  releaseRevocation.json['reasonCode'] !== 'batch13-acceptance'
) {
  fail(`release revocation: ${releaseRevocation.status}`);
}

const admissionRevocation = await call(
  'POST',
  `/api/v1/workflows/candidates/admission-decisions/revocations?workflowId=${workflowId}&candidateId=${candidateId}&decisionId=${decisionId}`,
  cookie,
  { reasonCodes: ['batch13-acceptance'] }
);
if (admissionRevocation.status !== 200 || !admissionRevocation.json['id']) {
  fail(`admission revocation: ${admissionRevocation.status}`);
}

// ---- debug snapshot + compile (with replays)
const snapshot = await call(
  'POST',
  `/api/v1/workflows/debug-snapshots?workflowId=${workflowId}`,
  cookie
);
if (snapshot.status !== 201 || !snapshot.json['id']) {
  fail(`debug snapshot: ${snapshot.status} ${JSON.stringify(snapshot.json)}`);
}
const snapshotId = snapshot.json['id'];
const snapshotReplay = await call(
  'POST',
  `/api/v1/workflows/debug-snapshots?workflowId=${workflowId}`,
  cookie
);
if (snapshotReplay.status !== 200 || snapshotReplay.json['id'] !== snapshotId) {
  fail(`debug snapshot replay: ${snapshotReplay.status}`);
}

const compiled = await call(
  'POST',
  `/api/v1/workflows/debug-snapshots/runtime-revisions?workflowId=${workflowId}&workflowAuthoringSnapshotId=${snapshotId}`,
  cookie,
  {}
);
if (compiled.status !== 201 || !compiled.json['id']) {
  fail(`debug compile: ${compiled.status} ${JSON.stringify(compiled.json)}`);
}
const compiledReplay = await call(
  'POST',
  `/api/v1/workflows/debug-snapshots/runtime-revisions?workflowId=${workflowId}&workflowAuthoringSnapshotId=${snapshotId}`,
  cookie,
  {}
);
if (compiledReplay.status !== 200 || compiledReplay.json?.['id'] !== compiled.json?.['id']) {
  fail(`debug compile replay: ${compiledReplay.status}`);
}

// ---- external import (minimal valid coze envelope; imported or honest
// needs_resolution are both the documented wire outcomes)
const imported = await call('POST', '/api/v1/workflows/imports', cookie, {
  name: `batch13-import-${runKey}`,
  source: {
    kind: 'coze',
    version: 'coze.canvas/v1',
    coze: {
      export: '{}',
      scaffold: {
        metadata: { key: `batch13-import-${runKey}`, name: `batch13 import ${runKey}` },
        executionRequirements: {
          maxWallTimeSeconds: 60,
          maxNodeRuns: 10,
          networkPolicy: 'denied'
        },
        evaluationPolicy: { requiredSuites: [] },
        observabilityPolicy: { traceLevel: 'none', logRetentionDays: 7 },
        dependencyRequirements: [],
        graph: { schemas: [], limits: { maxNodeRuns: 10, maxWallTimeSeconds: 60 } }
      }
    }
  }
});
if (
  (imported.status !== 200 && imported.status !== 201) ||
  !['imported', 'needs_resolution'].includes(imported.json?.['status'])
) {
  fail(`imports: ${imported.status} ${JSON.stringify(imported.json)}`);
}

if (failures > 0) {
  console.error(`P19 batch 13: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 13: workflows surface verified against ${url} (run ${runKey})`);
