import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 8 — the agents authoring/lifecycle surface, used end
// to end over the assembled stack: create an agent, round-trip the draft and
// the editor document with CAS versions, exercise the runtime-package draft
// (upsert/validation/compilation; the three image endpoints fail bounded 503
// without an inspector adapter — the honest boundary), drive the candidate →
// admission → configuration/plugin resolution → revision → release →
// revocation chain, bind and unbind a workflow, and run a native construction
// with idempotent replay (output stays the documented 503 boundary).
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch8-agents.mjs \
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

// ---- setup: a workflow for the bind pair (setup only; workflows domain is
// not claimed by this batch)
const workflow = await call('POST', '/api/v1/workflows', cookie, {
  name: `batch8-workflow-${runKey}`
});
if (workflow.status !== 201 || !workflow.json['id']) fail(`workflow setup: ${workflow.status}`);
const workflowId = workflow.json['id'];

// ---- create + detail
const created = await call('POST', '/api/v1/agents', cookie, {
  name: `batch8-agent-${runKey}`
});
if (created.status !== 201 || !created.json['id']) fail(`create: ${created.status}`);
const agentId = created.json['id'];

const detail = await call('GET', `/api/v1/agents/detail?agentId=${agentId}`, cookie);
if (detail.status !== 200 || detail.json['id'] !== agentId) fail(`detail: ${detail.status}`);

// ---- draft round trip (CAS)
const draft = await call('GET', `/api/v1/agents/draft?agentId=${agentId}`, cookie);
if (draft.status !== 200 || typeof draft.json['version'] !== 'number') {
  fail(`draft: ${draft.status}`);
}
const draftV1 = draft.json['version'];
// Point the draft at a known baseline sandbox package so the runtime-package
// surface resolves (legacy rule: metadata.key must exist in the baseline
// catalog); this also makes the CAS update a real mutation, not an echo.
const specV2 = {
  ...draft.json['spec'],
  metadata: { ...draft.json['spec']['metadata'], key: 'tl-claw' }
};
const updated = await call('POST', `/api/v1/agents/draft/update?agentId=${agentId}`, cookie, {
  expectedVersion: draftV1,
  spec: specV2
});
if (updated.status !== 200 || updated.json['version'] !== draftV1 + 1) {
  fail(`draft update: ${updated.status}`);
}
const stale = await call('POST', `/api/v1/agents/draft/update?agentId=${agentId}`, cookie, {
  expectedVersion: draftV1,
  spec: draft.json['spec']
});
if (stale.status !== 409) fail(`draft update stale CAS: ${stale.status}`);

// ---- editor document round trip (CAS)
const editor = await call('GET', `/api/v1/agents/draft/editor-document?agentId=${agentId}`, cookie);
if (editor.status !== 200 || typeof editor.json['viewVersion'] !== 'number') {
  fail(`editor document: ${editor.status}`);
}
const editorUpdate = await call(
  'POST',
  `/api/v1/agents/draft/editor-document/update?agentId=${agentId}`,
  cookie,
  { expectedVersion: editor.json['viewVersion'], document: editor.json['document'] }
);
if (
  editorUpdate.status !== 200 ||
  editorUpdate.json['viewVersion'] !== editor.json['viewVersion'] + 1
) {
  fail(`editor document update: ${editorUpdate.status}`);
}

// ---- runtime package draft
const packageDraft = await call(
  'GET',
  `/api/v1/agents/runtime-package-draft?agentId=${agentId}`,
  cookie
);
if (packageDraft.status !== 200 || !packageDraft.json['data']) {
  fail(`runtime-package-draft: ${packageDraft.status}`);
}
const pkgData = packageDraft.json['data'];
const pkgUpsert = await call(
  'POST',
  `/api/v1/agents/runtime-package-draft/upsert?agentId=${agentId}`,
  cookie,
  { expectedVersion: pkgData['version'], manifest: pkgData['manifest'] }
);
if (pkgUpsert.status !== 200 || !pkgUpsert.json['data']['digest']) {
  fail(`runtime-package-draft upsert: ${pkgUpsert.status}`);
}
const pkgValidation = await call(
  'POST',
  `/api/v1/agents/runtime-package-draft/validation?agentId=${agentId}`,
  cookie,
  { manifest: pkgData['manifest'] }
);
if (pkgValidation.status !== 200 || typeof pkgValidation.json['data']['valid'] !== 'boolean') {
  fail(`runtime-package-draft validation: ${pkgValidation.status}`);
}
const pkgCompilation = await call(
  'POST',
  `/api/v1/agents/runtime-package-draft/compilation?agentId=${agentId}`,
  cookie,
  { manifest: pkgData['manifest'] }
);
if (pkgCompilation.status !== 200 || !Array.isArray(pkgCompilation.json['data']['outputs'])) {
  fail(`runtime-package-draft compilation: ${pkgCompilation.status}`);
}

// ---- image endpoints: no inspector adapter in this profile — the honest
// bounded 503 is the verified behavior (batch-2 boundary convention)
for (const [path, body] of [
  ['image-inspection', { imageReference: 'registry.example.invalid/batch8:latest' }],
  [
    'image-files',
    { imageReference: 'registry.example.invalid/batch8:latest', query: 'etc', source: 'registry' }
  ],
  [
    'image-file-inventory',
    { imageReference: 'registry.example.invalid/batch8:latest', directory: '/', source: 'registry' }
  ]
]) {
  const res = await call(
    'POST',
    `/api/v1/agents/runtime-package-draft/${path}?agentId=${agentId}`,
    cookie,
    body
  );
  if (res.status !== 503 || res.json?.['error']?.['code'] !== 'runtime_package_image_unavailable') {
    fail(`${path} honest boundary: ${res.status}`);
  }
}

// ---- candidate → admission → decision → revision
const candidate = await call('POST', `/api/v1/agents/candidates?agentId=${agentId}`, cookie, {
  requiredSuites: ['batch8-smoke']
});
if (candidate.status !== 201 || !candidate.json['id']) fail(`candidate: ${candidate.status}`);
const candidateId = candidate.json['id'];

const admission = await call(
  'GET',
  `/api/v1/agents/candidates/admission?candidateId=${candidateId}`,
  cookie
);
if (admission.status !== 200 || admission.json['candidateId'] !== candidateId) {
  fail(`admission: ${admission.status}`);
}

const decision = await call(
  'POST',
  `/api/v1/agents/candidates/admission-decisions?candidateId=${candidateId}`,
  cookie,
  {
    outcome: 'approved',
    evidenceSetDigest: `sha256:${'e'.repeat(64)}`,
    waiverSetDigest: `sha256:${'f'.repeat(64)}`,
    policyRevision: 'batch8-policy-v1',
    reasonCodes: ['batch8-acceptance'],
    attestationKeyId: 'batch8-attestation-key',
    attestation: 'batch8-attestation'
  }
);
if (decision.status !== 201 || !decision.json['decision']) fail(`decision: ${decision.status}`);

let revisionId = decision.json?.['revision']?.['id'] ?? null;
if (!revisionId) {
  // admission did not mint a revision in this profile; pin from the draft
  const pin = await call('POST', '/api/v1/agents/revisions/pin', cookie, { agentId });
  if (pin.status !== 201 || !pin.json['id']) fail(`revision pin (setup): ${pin.status}`);
  revisionId = pin.json['id'];
}

// ---- configuration + plugin resolutions
// The model/dependency revision resolver ports have no adapter in this
// profile (documented in app.ts): POST configuration-resolution answers the
// legacy bounded 503, and the detail read 404s without a durable row — both
// are the verified honest-boundary behavior (batch-2 convention).
const configResolution = await call(
  'POST',
  `/api/v1/agents/candidates/configuration-resolution?agentId=${agentId}&candidateId=${candidateId}`,
  cookie,
  {}
);
if (
  configResolution.status !== 503 ||
  configResolution.json?.['error']?.['code'] !== 'candidate_configuration_resolvers_unavailable'
) {
  fail(`configuration-resolution honest boundary: ${configResolution.status}`);
}
const configDetail = await call(
  'POST',
  `/api/v1/agents/candidates/configuration-resolution/detail?agentId=${agentId}&candidateId=${candidateId}`,
  cookie
);
if (configDetail.status !== 404) {
  fail(`configuration-resolution detail honest boundary: ${configDetail.status}`);
}

const pluginResolutions = await call(
  'POST',
  `/api/v1/agents/candidates/plugin-resolutions?agentId=${agentId}&candidateId=${candidateId}`,
  cookie,
  { selections: [] }
);
if (pluginResolutions.status !== 201 || !Array.isArray(pluginResolutions.json)) {
  fail(`plugin-resolutions: ${pluginResolutions.status}`);
}

// ---- revisions read side
const revisions = await call('GET', `/api/v1/agents/revisions?agentId=${agentId}`, cookie);
if (
  revisions.status !== 200 ||
  !(revisions.json ?? []).some((revision) => revision['id'] === revisionId)
) {
  fail(`revisions: ${revisions.status}`);
}
const revisionDetail = await call(
  'GET',
  `/api/v1/agents/revisions/detail?revisionId=${revisionId}`,
  cookie
);
if (revisionDetail.status !== 200 || !revisionDetail.json['revisionDigest']) {
  fail(`revision detail: ${revisionDetail.status}`);
}

// ---- release + revocation
const release = await call('POST', `/api/v1/agents/releases?agentId=${agentId}`, cookie, {
  revisionId,
  channel: 'stable',
  releaseNotes: `batch8 ${runKey}`
});
if (release.status !== 201 || !release.json['id']) fail(`release: ${release.status}`);
const releaseId = release.json['id'];
const releases = await call('GET', `/api/v1/agents/releases?agentId=${agentId}`, cookie);
if (releases.status !== 200 || !(releases.json ?? []).some((item) => item['id'] === releaseId)) {
  fail(`releases: ${releases.status}`);
}
const revocation = await call(
  'POST',
  `/api/v1/agents/releases/revocations?releaseId=${releaseId}`,
  cookie,
  { reasonCode: 'batch8-acceptance' }
);
if (revocation.status !== 201 || revocation.json['reasonCode'] !== 'batch8-acceptance') {
  fail(`revocation: ${revocation.status}`);
}

// ---- bound workflow pair
const bound = await call(
  'POST',
  `/api/v1/agents/bound-workflow/upsert?agentId=${agentId}`,
  cookie,
  {
    workflowId
  }
);
if (bound.status !== 200 || bound.json['boundWorkflowId'] !== workflowId) {
  fail(`bound-workflow upsert: ${bound.status}`);
}
const unbound = await call(
  'POST',
  `/api/v1/agents/bound-workflow/delete?agentId=${agentId}`,
  cookie
);
if (unbound.status !== 200 || unbound.json['boundWorkflowId'] !== undefined) {
  fail(`bound-workflow delete: ${unbound.status}`);
}

// ---- construction run (native source) + idempotent replay
const draftNow = await call('GET', `/api/v1/agents/draft?agentId=${agentId}`, cookie);
const constructionBody = {
  expectedDraftVersion: draftNow.json['version'],
  idempotencyKey: `batch8-${runKey}`,
  source: { kind: 'native', version: 'native/v1', native: {} }
};
const construction = await call(
  'POST',
  `/api/v1/agents/construction-runs?agentId=${agentId}`,
  cookie,
  constructionBody
);
if (construction.status !== 202 || !construction.json['id']) {
  fail(`construction start: ${construction.status}`);
}
const constructionId = construction.json['id'];
const replay = await call(
  'POST',
  `/api/v1/agents/construction-runs?agentId=${agentId}`,
  cookie,
  constructionBody
);
if (replay.status !== 200 || replay.json['id'] !== constructionId) {
  fail(`construction idempotent replay: ${replay.status}`);
}
const constructions = await call(
  'POST',
  `/api/v1/agents/construction-runs/list?agentId=${agentId}&limit=20`,
  cookie
);
if (
  constructions.status !== 200 ||
  !(constructions.json ?? []).some((run) => run['id'] === constructionId)
) {
  fail(`construction list: ${constructions.status}`);
}
const constructionDetail = await call(
  'GET',
  `/api/v1/agents/construction-runs/detail?agentId=${agentId}&runId=${constructionId}`,
  cookie
);
if (constructionDetail.status !== 200 || constructionDetail.json['id'] !== constructionId) {
  fail(`construction detail: ${constructionDetail.status}`);
}
const constructionOutput = await call(
  'GET',
  `/api/v1/agents/construction-runs/output?agentId=${agentId}&runId=${constructionId}`,
  cookie
);
if (
  constructionOutput.status !== 503 ||
  constructionOutput.json?.['error']?.['code'] !== 'construction_output_unavailable'
) {
  fail(`construction output honest boundary: ${constructionOutput.status}`);
}

// ---- OCI studio snapshot (six-stage authority projection)
const snapshot = await call(
  'POST',
  `/api/v1/agents/oci-studio-snapshot?agentId=${agentId}`,
  cookie
);
if (snapshot.status !== 200) fail(`oci-studio-snapshot: ${snapshot.status}`);

if (failures > 0) {
  console.error(`P19 batch 8: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 8: agents surface verified against ${url} (run ${runKey})`);
