import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 5 — the newly revealed implemented surfaces, verified
// live over the assembled stack (local dev container, embedded knowledge
// engine): automation reads (200 honest-empty) + writes (501 by design),
// websearch admin reads and CAS upserts, agent-center self reads, usage
// statistics + request-traces (the parallel traces session's surface),
// collaboration defaults round trip, runtime modes. Exit 0 = every
// assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch5-revealed.mjs \
//       --url http://127.0.0.1:4312 --email market-root@keeco.local

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4312');
const email = flag('email', 'market-root@keeco.local');
const password = process.env['KEECO_P19_PASSWORD'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev system admin password)');
  process.exit(2);
}
const httpFetch = globalThis.fetch;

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

// ---- automation: honest reads + designed 501 writes
const tasks = await call('GET', '/api/v1/automation-tasks', cookie);
if (tasks.status !== 200 || !Array.isArray(tasks.json['data']))
  fail(`automation-tasks: ${tasks.status}`);
const runs = await call('GET', '/api/v1/automation-runs', cookie);
if (runs.status !== 200) fail(`automation-runs: ${runs.status}`);
const writeResult = await call('GET', '/api/v1/automation-tasks/write-result', cookie);
if (writeResult.status !== 200) fail(`write-result: ${writeResult.status}`);
for (const path of [
  '/api/v1/automation-tasks',
  '/api/v1/automation-tasks/delete',
  '/api/v1/automation-tasks/enablement',
  '/api/v1/automation-tasks/update'
]) {
  const refused = await call('POST', path, cookie, {});
  if (refused.status === 501)
    fail(`${path}: business migration incomplete (501); error-contract behavior is not acceptance`);
  else fail(`${path}: business write/readback assertions must be implemented before acceptance`);
}

// ---- websearch admin surface (now discovery-visible)
const policy = await call('GET', '/api/v1/websearch/policy', cookie);
if (policy.status !== 200 || policy.json['providerKind'] === undefined)
  fail(`websearch policy: ${policy.status}`);
const acl = await call('GET', '/api/v1/websearch/acl', cookie);
if (acl.status !== 200 || !Array.isArray(acl.json['internetBlacklist']))
  fail(`websearch acl: ${acl.status}`);
const overview = await call('GET', '/api/v1/websearch/overview', cookie);
if (overview.status !== 200) fail(`websearch overview: ${overview.status}`);
const policyUpsert = await call('POST', '/api/v1/websearch/policy/upsert', cookie, {
  internetBlacklist: [],
  internalWhitelist: [],
  providerKind: 'duckduckgo',
  providerEnabled: true,
  userRateLimitPerMinute: 30,
  tenantRateLimitPerMinute: 300,
  siemWebhookUrl: ''
});
if (policyUpsert.status !== 200) fail(`websearch policy/upsert: ${policyUpsert.status}`);
const aclUpsert = await call('POST', '/api/v1/websearch/acl/upsert', cookie, {
  internetBlacklist: [],
  internalWhitelist: ['acceptance.example']
});
if (aclUpsert.status !== 200) fail(`websearch acl/upsert: ${aclUpsert.status}`);
const aclRestored = await call('POST', '/api/v1/websearch/acl/upsert', cookie, {
  internetBlacklist: [],
  internalWhitelist: []
});
if (aclRestored.status !== 200) fail(`websearch acl restore: ${aclRestored.status}`);

// ---- agent-center self reads
for (const path of [
  '/api/self/v1/agent-center/agents',
  '/api/self/v1/agent-center/agents/discover',
  '/api/self/v1/agent-center/agents/mine',
  '/api/self/v1/agent-center/grants'
]) {
  const read = await call('GET', path, cookie);
  if (read.status !== 200) fail(`agent-center ${path}: ${read.status}`);
}

// ---- usage statistics + request traces
for (const path of [
  '/api/self/v1/usage/statistics',
  '/api/v1/usage/statistics',
  '/api/v1/usage/request-traces',
  '/api/v1/usage/request-traces/statistics'
]) {
  const read = await call('GET', path, cookie);
  if (read.status !== 200) fail(`usage ${path}: ${read.status}`);
}
for (const path of [
  '/api/self/v1/usage/request-traces/detail',
  '/api/v1/usage/request-traces/detail',
  '/api/v1/usage/request-traces/llm-context'
]) {
  const read = await call('GET', `${path}?id=absent-probe`, cookie);
  if (read.status === 404 || read.status === 200) continue; // both are honest outcomes
  if (read.status !== 400) fail(`usage ${path}: ${read.status}`);
}

// ---- collaboration defaults round trip
const defaults = await call('GET', '/api/self/v1/collaboration-defaults', cookie);
if (defaults.status !== 200) fail(`collaboration-defaults: ${defaults.status}`);
const defaultsUpdate = await call('POST', '/api/self/v1/collaboration-defaults/update', cookie, {});
if (defaultsUpdate.status !== 400)
  fail(`collaboration-defaults/update: ${defaultsUpdate.status} (400 validation-first)`);

// ---- runtime modes
const modes = await call('GET', '/api/runtime/v1/runtime-modes', cookie);
if (modes.status !== 200 || !Array.isArray(modes.json['data'] ?? modes.json['modes'] ?? [])) {
  fail(`runtime-modes: ${modes.status}`);
}

if (failures > 0) {
  console.error(`P19 batch 5: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 5: revealed surfaces verified against ${url}`);
