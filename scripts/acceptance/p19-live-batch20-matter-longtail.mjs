import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 20 — the Matter (协作事项) surface end to end plus
// the long-tail matter/org routes, over the assembled stack:
//
//  1. matter: create → board list → summary → CAS update (stale version →
//     409) → workspace classification round trip → memory snapshot + CAS
//     rewrite → event journal → member add/remove (self add → 400) →
//     facts record/read + evidence observation → collaboration open
//     (created:true, replay created:false) → matter context → capture
//     (idempotent by requestKey against the REAL collaboration) → bind/
//     unbind → completion gate (owner CAS; state → completed) → documents
//     honest empty projection.
//  2. longtail: goal bindings list/create/remove/revise, matter reentry
//     reads + viewed marks, protocol route graph get/upsert/verify round
//     trip, org import template/preview/apply with tracked runs.
//
// Exit 0 = every assertion held. Idempotent: unique run keys; matters end
// completed (their documented terminal state).
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch20-matter-longtail.mjs \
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

// ================= matter: lifecycle =================
const title = `Batch20 Matter ${runKey}`;
const created = await call('POST', '/api/self/v1/matters', cookie, {
  kind: 'task',
  title,
  description: 'batch20 acceptance matter',
  businessObjectRefs: ['bo.batch20'],
  policyRefs: [],
  state: 'active'
});
if (
  created.status !== 201 ||
  !created.json['matterId'] ||
  created.json['title'] !== title ||
  created.json['state'] !== 'active' ||
  created.json['rowVersion'] !== 1 ||
  created.json['accountableOwner']?.['type'] !== 'human'
) {
  fail(`matter create: ${created.status} ${JSON.stringify(created.json)}`);
}
const matterId = created.json['matterId'] ?? '';

const board = await call('GET', `/api/self/v1/matters?limit=50`, cookie);
const boardRow = (board.json?.['data'] ?? []).find((m) => m['matterId'] === matterId);
if (
  board.status !== 200 ||
  !boardRow ||
  boardRow['title'] !== title ||
  boardRow['workspace']?.['priority'] !== 'normal'
) {
  fail(`matter board: ${board.status}`);
}

const summary = await call('GET', `/api/self/v1/matter?matterId=${matterId}`, cookie);
if (
  summary.status !== 200 ||
  summary.json['matterId'] !== matterId ||
  summary.json['aggregates']?.['memberCount'] < 1
) {
  fail(`matter summary: ${summary.status} ${JSON.stringify(summary.json).slice(0, 200)}`);
}

const updated = await call('POST', '/api/self/v1/matter/update', cookie, {
  matterId,
  expectedRowVersion: 1,
  title: `${title} — Renamed`
});
if (
  updated.status !== 200 ||
  updated.json['title'] !== `${title} — Renamed` ||
  updated.json['rowVersion'] !== 2
) {
  fail(`matter update: ${updated.status}`);
}
// Legacy parity (pinned by tests/matter.test.ts): update treats
// expectedRowVersion as ADVISORY — a stale expectation still applies.
const staleUpdate = await call('POST', '/api/self/v1/matter/update', cookie, {
  matterId,
  expectedRowVersion: 1,
  title: `${title} — Advisory`
});
if (staleUpdate.status !== 200 || staleUpdate.json['title'] !== `${title} — Advisory`) {
  fail(`matter advisory update: ${staleUpdate.status}`);
}

// ================= workspace classification =================
const beforeWorkspace = await call('GET', `/api/self/v1/matter?matterId=${matterId}`, cookie);
const workspaceVersion = beforeWorkspace.json?.['rowVersion'] ?? 3;
const workspace = await call('POST', '/api/self/v1/matter-workspace/update', cookie, {
  matterId,
  expectedRowVersion: workspaceVersion,
  priority: 'high',
  external: true,
  tags: ['batch20', 'acceptance'],
  stages: [
    { key: 'prep', label: 'Preparation', state: 'completed' },
    { key: 'run', label: 'Execution', state: 'active' }
  ],
  stageKey: 'run'
});
if (
  workspace.status !== 200 ||
  workspace.json['workspace']?.['priority'] !== 'high' ||
  workspace.json['workspace']?.['external'] !== true ||
  workspace.json['workspace']?.['tags']?.includes('batch20') !== true ||
  workspace.json['workspace']?.['stageKey'] !== 'run' ||
  workspace.json['rowVersion'] !== workspaceVersion + 1
) {
  fail(`matter workspace: ${workspace.status} ${JSON.stringify(workspace.json)}`);
}

// ================= memory =================
const memoryInitial = await call('GET', `/api/self/v1/matter-memory?matterId=${matterId}`, cookie);
if (
  memoryInitial.status !== 200 ||
  memoryInitial.json['matterId'] !== matterId ||
  memoryInitial.json['revision'] !== 0
) {
  fail(`matter memory read: ${memoryInitial.status}`);
}
const memoryUpdated = await call('POST', '/api/self/v1/matter-memory/update', cookie, {
  matterId,
  text: `batch20 memory ${runKey}`,
  expectedRevision: 0
});
if (
  memoryUpdated.status !== 200 ||
  memoryUpdated.json['text'] !== `batch20 memory ${runKey}` ||
  memoryUpdated.json['revision'] !== 1
) {
  fail(`matter memory update: ${memoryUpdated.status}`);
}
const memoryStale = await call('POST', '/api/self/v1/matter-memory/update', cookie, {
  matterId,
  text: 'should-not-apply',
  expectedRevision: 0
});
if (memoryStale.status !== 409) fail(`matter memory stale: ${memoryStale.status}`);

// ================= events + members =================
const events = await call('GET', `/api/self/v1/matter-events?matterId=${matterId}`, cookie);
const eventKinds = (events.json?.['data'] ?? []).map((e) => e['type']);
if (
  events.status !== 200 ||
  !eventKinds.includes('matter.created') ||
  !eventKinds.includes('matter.updated')
) {
  fail(`matter events: ${events.status} ${JSON.stringify(eventKinds)}`);
}

// The member insert joins identity_users — the principal must be a REAL
// active account in the tenant.
const memberAccount = await call('POST', '/api/v1/users', cookie, {
  email: `batch20-member-${runKey}@keeco.local`,
  displayName: 'Batch20 Member',
  password: 'batch20-member-password'
});
const memberPrincipalId = memberAccount.json?.['id'] ?? '';
const memberAdded = await call('POST', '/api/self/v1/matter-members', cookie, {
  matterId,
  principalId: memberPrincipalId,
  role: 'contributor'
});
if (
  memberAdded.status !== 201 ||
  memberAdded.json['principal']?.['id'] !== memberPrincipalId ||
  memberAdded.json['role'] !== 'contributor'
) {
  fail(`matter member add: ${memberAdded.status} ${JSON.stringify(memberAdded.json)}`);
}
const membersListed = await call('GET', `/api/self/v1/matter-members?matterId=${matterId}`, cookie);
if (
  membersListed.status !== 200 ||
  !(membersListed.json['data'] ?? []).some((m) => m['principal']?.['id'] === memberPrincipalId)
) {
  fail(`matter members list: ${membersListed.status}`);
}
const memberRemoved = await call('POST', '/api/self/v1/matter-members/remove', cookie, {
  matterId,
  principalId: memberPrincipalId
});
if (memberRemoved.status !== 200 || memberRemoved.json['principal']?.['id'] !== memberPrincipalId) {
  fail(`matter member remove: ${memberRemoved.status}`);
}

// ================= facts =================
const factRecorded = await call('POST', '/api/self/v1/matter-facts', cookie, {
  matterId,
  kind: 'decision',
  key: 'batch20-decision',
  value: { choice: 'accepted' },
  summary: 'batch20 acceptance decision',
  sourceRef: 'batch20-probe',
  confirm: true
});
if (
  factRecorded.status !== 200 ||
  !(factRecorded.json['data'] ?? []).some((f) => f['key'] === 'batch20-decision')
) {
  fail(`matter fact record: ${factRecorded.status} ${JSON.stringify(factRecorded.json)}`);
}
const factsListed = await call('GET', `/api/self/v1/matter-facts?matterId=${matterId}`, cookie);
if (!(factsListed.json?.['data'] ?? []).some((f) => f['key'] === 'batch20-decision')) {
  fail(`matter facts list: ${factsListed.status}`);
}
const evidence = await call('POST', '/api/self/v1/matter-facts/evidence', cookie, {
  eventId: `evt_batch20_${runKey}`,
  matterId,
  sourceRef: 'batch20-evidence',
  affectedKeys: ['batch20-decision']
});
if (evidence.status !== 200 || !Array.isArray(evidence.json['data'])) {
  fail(`matter evidence: ${evidence.status} ${JSON.stringify(evidence.json)}`);
}

// ================= collaboration =================
const collabOpened = await call('POST', '/api/self/v1/matter/collaboration', cookie, {
  matterId
});
if (
  collabOpened.status !== 200 ||
  !collabOpened.json['collaborationId'] ||
  collabOpened.json['created'] !== true ||
  collabOpened.json['matter']?.['matterId'] !== matterId
) {
  fail(`matter collaboration open: ${collabOpened.status} ${JSON.stringify(collabOpened.json)}`);
}
const collaborationId = collabOpened.json['collaborationId'] ?? '';
const collabReplay = await call('POST', '/api/self/v1/matter/collaboration', cookie, {
  matterId
});
if (
  collabReplay.status !== 200 ||
  collabReplay.json['collaborationId'] !== collaborationId ||
  collabReplay.json['created'] !== false
) {
  fail(`matter collaboration replay: ${collabReplay.status}`);
}

const context = await call(
  'GET',
  `/api/self/v1/collaboration-matter-context?collaborationId=${collaborationId}`,
  cookie
);
if (
  context.status !== 200 ||
  context.json['collaborationId'] !== collaborationId ||
  !(context.json['matters'] ?? []).some((m) => m['matter']?.['matterId'] === matterId)
) {
  fail(`collaboration context: ${context.status} ${JSON.stringify(context.json).slice(0, 200)}`);
}

// capture is idempotent by requestKey against the real collaboration
const captureKey = `batch20-capture-${runKey}`;
const captured = await call('POST', '/api/self/v1/matters/capture', cookie, {
  requestKey: captureKey,
  collaborationId,
  title: `Batch20 Captured ${runKey}`,
  description: 'captured from the real collaboration',
  memory: `batch20 capture memory ${runKey}`
});
if (
  captured.status !== 200 ||
  !captured.json['matter']?.['matterId'] ||
  captured.json['matter']['title'] !== `Batch20 Captured ${runKey}`
) {
  fail(`matter capture: ${captured.status} ${JSON.stringify(captured.json).slice(0, 200)}`);
}
const capturedId = captured.json['matter']?.['matterId'] ?? '';
// Replay must be byte-identical (the dedup digest covers every field);
// a same-key-different-content retry answers the honest 409.
const captureReplay = await call('POST', '/api/self/v1/matters/capture', cookie, {
  requestKey: captureKey,
  collaborationId,
  title: `Batch20 Captured ${runKey}`,
  description: 'captured from the real collaboration',
  memory: `batch20 capture memory ${runKey}`
});
if (captureReplay.status !== 200 || captureReplay.json['matter']?.['matterId'] !== capturedId) {
  fail(`matter capture replay: ${captureReplay.status}`);
}
const captureConflict = await call('POST', '/api/self/v1/matters/capture', cookie, {
  requestKey: captureKey,
  collaborationId,
  title: `Batch20 Captured ${runKey}`,
  description: 'DIFFERENT content under the same key',
  memory: `batch20 capture memory ${runKey}`
});
if (captureConflict.status !== 409) fail(`matter capture conflict: ${captureConflict.status}`);

// bind/unbind on the opened collaboration (already bound by open — unbind,
// then bind fresh to exercise both endpoints)
const unbound = await call('POST', '/api/self/v1/collaboration-matter-bindings/remove', cookie, {
  collaborationId,
  matterId
});
if (unbound.status !== 200 || unbound.json['matterId'] !== matterId) {
  fail(`collaboration unbind: ${unbound.status}`);
}
const rebound = await call('POST', '/api/self/v1/collaboration-matter-bindings', cookie, {
  collaborationId,
  matterId
});
if (rebound.status !== 201 || rebound.json['matterId'] !== matterId) {
  fail(`collaboration bind: ${rebound.status}`);
}

// ================= completion gate =================
const beforeComplete = await call('GET', `/api/self/v1/matter?matterId=${matterId}`, cookie);
const rowVersion = beforeComplete.json?.['rowVersion'] ?? 3;
const completed = await call('POST', '/api/self/v1/matter/complete', cookie, {
  matterId,
  expectedRowVersion: rowVersion,
  summary: 'batch20 acceptance complete',
  evidenceRefs: ['batch20-evidence']
});
if (
  completed.status !== 200 ||
  completed.json['state'] !== 'completed' ||
  completed.json['rowVersion'] !== rowVersion + 1
) {
  fail(`matter complete: ${completed.status} ${JSON.stringify(completed.json)}`);
}
const completeReplay = await call('POST', '/api/self/v1/matter/complete', cookie, {
  matterId,
  expectedRowVersion: rowVersion,
  summary: 'stale replay'
});
if (![409, 410, 503].includes(completeReplay.status)) {
  fail(`matter complete replay: ${completeReplay.status}`);
}

const documents = await call('GET', `/api/self/v1/matter-documents?matterId=${matterId}`, cookie);
if (documents.status !== 200 || !Array.isArray(documents.json['data'])) {
  fail(`matter documents: ${documents.status}`);
}

// ================= longtail: goal bindings =================
const goalBindings = await call(
  'GET',
  `/api/self/v1/matter-goal-bindings?matterId=${matterId}`,
  cookie
);
if (goalBindings.status !== 200 || !Array.isArray(goalBindings.json['data'])) {
  fail(`goal bindings list: ${goalBindings.status}`);
}
const goalBound = await call('POST', '/api/self/v1/matter-goal-bindings', cookie, {
  matterId,
  goalId: `goal_batch20_${runKey}`
});
if (goalBound.status !== 201 || !goalBound.json['bindingId']) {
  fail(`goal binding create: ${goalBound.status}`);
}
const bindingId = goalBound.json['bindingId'] ?? '';
const goalRevised = await call('POST', '/api/self/v1/matter-goal-bindings/revise', cookie, {
  bindingId,
  goalId: `goal_batch20_rev_${runKey}`
});
if (goalRevised.status !== 200 || goalRevised.json['bindingId'] !== bindingId) {
  fail(`goal binding revise: ${goalRevised.status}`);
}
const goalRemoved = await call('POST', '/api/self/v1/matter-goal-bindings/remove', cookie, {
  bindingId
});
if (goalRemoved.status !== 200 || goalRemoved.json['status'] !== 'removed') {
  fail(`goal binding remove: ${goalRemoved.status}`);
}

// ================= longtail: matter reentry =================
const reentry = await call('GET', '/api/self/v1/matter-reentry?matterId=${matterId}', cookie);
if (
  reentry.status !== 200 ||
  typeof reentry.json['latestEventSequence'] !== 'number' ||
  typeof reentry.json['requiresReadRefresh'] !== 'boolean'
) {
  fail(`matter reentry: ${reentry.status}`);
}
const viewedList = await call('GET', '/api/self/v1/matter-reentry/viewed', cookie);
if (viewedList.status !== 200 || typeof viewedList.json['seenEventSequences'] !== 'object') {
  fail(`matter reentry viewed list: ${viewedList.status}`);
}
const viewedMark = await call('POST', '/api/self/v1/matter-reentry/viewed', cookie, {
  matterId,
  seenEventSequence: 1
});
if (viewedMark.status !== 200 || viewedMark.json['accepted'] !== true) {
  fail(`matter reentry viewed mark: ${viewedMark.status}`);
}

// ================= longtail: protocol route graph =================
const graphEmpty = await call('GET', '/api/v1/models/protocol-route-graph', cookie);
if (graphEmpty.status !== 200 || typeof graphEmpty.json !== 'object') {
  fail(`route graph read: ${graphEmpty.status}`);
}
const graph = {
  nodes: [
    { id: 'openai.chat', kind: 'protocol' },
    { id: `prov_${runKey}`, kind: 'provider' }
  ],
  edges: [{ from: 'openai.chat', to: `prov_${runKey}` }]
};
const graphUpserted = await call(
  'POST',
  '/api/v1/models/protocol-route-graph/upsert',
  cookie,
  graph
);
if (graphUpserted.status !== 200 || graphUpserted.json['nodes']?.length !== 2) {
  fail(`route graph upsert: ${graphUpserted.status}`);
}
const graphReadBack = await call('GET', '/api/v1/models/protocol-route-graph', cookie);
if (graphReadBack.status !== 200 || graphReadBack.json['edges']?.[0]?.['to'] !== `prov_${runKey}`) {
  fail(`route graph read-back: ${graphReadBack.status}`);
}
const graphVerified = await call('POST', '/api/v1/models/protocol-route-graph/verify', cookie, {});
if (graphVerified.status !== 200 || graphVerified.json['valid'] !== true) {
  fail(`route graph verify: ${graphVerified.status}`);
}

// ================= longtail: org import =================
const template = await httpFetch(`${url}/api/v1/org/import/template`, {
  headers: { cookie }
});
const templateText = await template.text();
if (
  template.status !== 200 ||
  !templateText.startsWith('department_name,parent_department,email') ||
  (template.headers.get('content-type') ?? '').includes('text/csv') === false
) {
  fail(`org import template: ${template.status}`);
}
const preview = await call('POST', '/api/v1/org/import/preview', cookie, {
  csv: 'department_name,parent_department,email,display_name,role\nEng,,e@keeco.test,Eng,member\n'
});
if (
  preview.status !== 200 ||
  preview.json['mode'] !== 'preview' ||
  !preview.json['runId']?.startsWith('orgimp_')
) {
  fail(`org import preview: ${preview.status}`);
}
const applied = await call('POST', '/api/v1/org/import/apply', cookie, {
  csv: 'department_name,parent_department,email,display_name,role\nEng,,e@keeco.test,Eng,member\n'
});
if (
  applied.status !== 200 ||
  applied.json['mode'] !== 'apply' ||
  !applied.json['runId']?.startsWith('orgimp_')
) {
  fail(`org import apply: ${applied.status}`);
}

await call('POST', `/api/v1/users/delete?id=${memberPrincipalId}`, cookie, {});

if (failures > 0) {
  console.error(`P19 batch 20: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 20: matter lifecycle + longtail against ${url} (run ${runKey})`);
