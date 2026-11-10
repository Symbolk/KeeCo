import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 28 — the last nine pending-migration endpoints,
// closing the migration ledger's pending set:
//
//  1. collaboration read projections (activities / resources /
//     resource-history / usage): the activity-trace, resource and
//     token/cost ledger planes are not composed in this profile, so those
//     projections read back empty (a true statement — nothing recorded)
//     with the exact frontend wire shapes; usage still counts REAL outer
//     runs from the collaboration store.
//  2. matter reads: matter-impact and matter-message-assignments answer
//     empty lists (no impact engine / assignment store composed); the
//     matter update contract speaks POST only — GET is an explicit 405,
//     and a real create → CAS update round trip proves the POST path
//     still serves after the literal GET boundary landed.
//  3. self-gateway gemini generateContent template: one URL segment after
//     /models/ carries model + action — GET 405, POST an honest 503
//     (protocol adapters not composed).
//  4. sandbox service workspace launch target: every URL variant answers
//     an honest 503 (sandbox fleet adapter not composed).
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch28-collaboration-matter-sandbox.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local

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
const runKey = Date.now().toString(36);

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

// ==================== collaboration read projections ====================

const collabId = `col_batch28_${runKey}`;
const activities = await call(
  'GET',
  `/api/self/v1/collaboration-activities?collaborationId=${collabId}&runId=run_1&limit=50`,
  cookie
);
if (activities.status !== 200) fail(`activities: ${activities.status}`);
if (
  !Array.isArray(activities.json?.['activities']) ||
  activities.json?.['hasMore'] !== false ||
  typeof activities.json?.['nextBefore'] !== 'number'
)
  fail(`activities envelope: ${JSON.stringify(activities.json)}`);

const resources = await call(
  'GET',
  `/api/self/v1/collaboration-resources?collaborationId=${collabId}&kind=artifact&offset=0&limit=100`,
  cookie
);
if (resources.status !== 200) fail(`resources: ${resources.status}`);
if (
  !Array.isArray(resources.json?.['data']) ||
  resources.json?.['hasMore'] !== false ||
  resources.json?.['total'] !== 0
)
  fail(`resources envelope: ${JSON.stringify(resources.json)}`);

const history = await call(
  'GET',
  `/api/self/v1/collaboration-resource-history?collaborationId=${collabId}&resourceId=res_1`,
  cookie
);
if (history.status !== 200 || !Array.isArray(history.json?.['data']))
  fail(`resource-history: ${history.status} ${JSON.stringify(history.json)}`);

const usage = await call(
  'GET',
  `/api/self/v1/collaboration-usage?collaborationId=${collabId}`,
  cookie
);
if (usage.status !== 200) fail(`usage: ${usage.status}`);
if (
  usage.json?.['collaborationId'] !== collabId ||
  usage.json?.['tokens'] !== 0 ||
  usage.json?.['costMicros'] !== 0 ||
  !Number.isInteger(usage.json?.['runsCount'])
)
  fail(`usage envelope: ${JSON.stringify(usage.json)}`);

const anonUsage = await call(
  'GET',
  `/api/self/v1/collaboration-usage?collaborationId=${collabId}`,
  null
);
if (anonUsage.status !== 401) fail(`usage anonymous: ${anonUsage.status}`);

// ==================== matter reads + update contract ====================

const impact = await call(
  'GET',
  `/api/self/v1/matter-impact?matterId=matter_x&affectedKey=k1`,
  cookie
);
if (impact.status !== 200 || !Array.isArray(impact.json?.['data']))
  fail(`matter-impact: ${impact.status} ${JSON.stringify(impact.json)}`);

const assignments = await call(
  'GET',
  `/api/self/v1/matter-message-assignments?collaborationId=${collabId}`,
  cookie
);
if (assignments.status !== 200 || !Array.isArray(assignments.json?.['data']))
  fail(`matter-message-assignments: ${assignments.status} ${JSON.stringify(assignments.json)}`);

// GET on the update contract is a method mismatch, not a missing route.
const getUpdate = await call('GET', '/api/self/v1/matter/update', cookie);
if (getUpdate.status !== 405)
  fail(`matter/update GET: ${getUpdate.status} ${JSON.stringify(getUpdate.json)}`);
if (getUpdate.json?.['error']?.['code'] !== 'method_not_allowed')
  fail(`matter/update GET envelope: ${JSON.stringify(getUpdate.json)}`);

// Real POST round trip: create a matter, then CAS-update it.
const matterName = `batch28-matter-${runKey}`;
const created = await call('POST', '/api/self/v1/matters', cookie, {
  name: matterName,
  kind: 'task',
  title: matterName
});
if (created.status !== 201 && created.status !== 200)
  fail(`matter create: ${created.status} ${JSON.stringify(created.json)}`);
const matterId = created.json?.['matterId'] ?? created.json?.['id'];
const rowVersion = created.json?.['rowVersion'];
if (!matterId) fail(`matter create envelope: ${JSON.stringify(created.json)}`);
if (matterId) {
  const updated = await call('POST', '/api/self/v1/matter/update', cookie, {
    matterId,
    expectedRowVersion: typeof rowVersion === 'number' ? rowVersion : 0,
    title: `${matterName}-updated`
  });
  if (updated.status !== 200)
    fail(`matter update POST: ${updated.status} ${JSON.stringify(updated.json)}`);
}

// ==================== self-gateway gemini template ====================

const geminiGet = await call(
  'GET',
  `/api/self/v1/gateway/models/gemini-pro:generateContent`,
  cookie
);
if (geminiGet.status !== 405 || geminiGet.json?.['error']?.['code'] !== 'method_not_allowed')
  fail(`gateway gemini GET: ${geminiGet.status} ${JSON.stringify(geminiGet.json)}`);

const geminiPost = await call(
  'POST',
  `/api/self/v1/gateway/models/gemini-pro:generateContent`,
  cookie,
  { contents: [] }
);
if (
  geminiPost.status !== 503 ||
  geminiPost.json?.['error']?.['code'] !== 'gateway_protocol_unavailable'
)
  fail(`gateway gemini POST: ${geminiPost.status} ${JSON.stringify(geminiPost.json)}`);

const geminiAnon = await call(
  'GET',
  `/api/self/v1/gateway/models/gemini-pro:generateContent`,
  null
);
if (geminiAnon.status !== 401) fail(`gateway gemini anonymous: ${geminiAnon.status}`);

// ==================== sandbox service workspace launch target ====================

const sandboxBase = `/api/self/v1/workspace/sandboxes/sbx_1/services/office`;
for (const variant of [
  `${sandboxBase}/?tid=tenant-1`,
  `${sandboxBase}/scope-value?tid=tenant-1`,
  `${sandboxBase}`
]) {
  const reached = await call('GET', variant, cookie);
  if (reached.status !== 503 || reached.json?.['error']?.['code'] !== 'sandbox_service_unavailable')
    fail(`sandbox services (${variant}): ${reached.status} ${JSON.stringify(reached.json)}`);
}
const sandboxAnon = await call('GET', `${sandboxBase}/`, null);
if (sandboxAnon.status !== 401) fail(`sandbox services anonymous: ${sandboxAnon.status}`);

if (failures > 0) {
  console.error(`batch28 acceptance: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch28 acceptance: collaboration/matter/gateway-template/sandbox surfaces held (exit 0)'
);
