import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 9 — two surfaces over the assembled stack:
//
//  1. tenants (center): full lifecycle — create a tenant, list it, update
//     mutable fields, round-trip the governance config and the quota (read
//     materializes the default row, update persists real values), then
//     suspend. Negative shapes: missing id → 400, unknown id → 404.
//  2. ops (center): the five read projections (instances-runtime,
//     capacity-scheduling, observability-alerts, runtime-events,
//     service-monitor) answer honest pages from real platform state; the two
//     action endpoints write the ops audit trail, and the audit write is
//     proven by reading it back through instances-runtime.
//  3. plugin-market re-verification: the six endpoints that lost accepted
//     status when the configuration-discovery unblind commit re-digested the
//     module — same assertions as batch 2 (unknown operation handle answers
//     the honest 404; the deployments list answers a real page).
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch9-tenants-ops.mjs \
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

// ================= tenants =================
const tenantName = `batch9-tenant-${runKey}`;
const created = await call('POST', '/api/center/v1/tenants', cookie, { name: tenantName });
if (created.status !== 201 || !created.json['id'] || created.json['name'] !== tenantName) {
  fail(`tenants create: ${created.status}`);
}
const tenantId = created.json['id'];

const listed = await call('GET', '/api/center/v1/tenants', cookie);
if (
  listed.status !== 200 ||
  !Array.isArray(listed.json['data']) ||
  !listed.json['data'].some((tenant) => tenant['id'] === tenantId)
) {
  fail(`tenants list: ${listed.status}`);
}

const updated = await call('POST', `/api/center/v1/tenants/update?id=${tenantId}`, cookie, {
  name: `${tenantName}-renamed`,
  plan: 'enterprise',
  defaultLanguage: 'zh-CN'
});
if (
  updated.status !== 200 ||
  updated.json['name'] !== `${tenantName}-renamed` ||
  updated.json['plan'] !== 'enterprise'
) {
  fail(`tenants update: ${updated.status}`);
}
const updateMissing = await call('POST', '/api/center/v1/tenants/update', cookie, { name: 'x' });
if (updateMissing.status !== 400) fail(`tenants update missing id: ${updateMissing.status}`);
const updateAbsent = await call(
  'POST',
  '/api/center/v1/tenants/update?id=tnt_absent_batch9',
  cookie,
  { name: 'x' }
);
if (updateAbsent.status !== 404) fail(`tenants update unknown id: ${updateAbsent.status}`);

const governance = await call(
  'GET',
  `/api/center/v1/tenants/governance-config?id=${tenantId}`,
  cookie
);
if (governance.status !== 200 || governance.json['tenantId'] !== tenantId) {
  fail(`governance-config read: ${governance.status}`);
}
const governanceUpdate = await call(
  'POST',
  `/api/center/v1/tenants/governance-config/update?id=${tenantId}`,
  cookie,
  { region: 'batch9-region', dataRetentionDays: 90, auditRetentionDays: 180 }
);
if (
  governanceUpdate.status !== 200 ||
  governanceUpdate.json['region'] !== 'batch9-region' ||
  governanceUpdate.json['dataRetentionDays'] !== 90
) {
  fail(`governance-config update: ${governanceUpdate.status}`);
}
const governanceAfter = await call(
  'GET',
  `/api/center/v1/tenants/governance-config?id=${tenantId}`,
  cookie
);
if (governanceAfter.status !== 200 || governanceAfter.json['region'] !== 'batch9-region') {
  fail(`governance-config read-back: ${governanceAfter.status}`);
}

// First quota read materializes the default row; the update persists values.
const quota = await call('GET', `/api/center/v1/tenants/quota?id=${tenantId}`, cookie);
if (quota.status !== 200 || quota.json['tenantId'] !== tenantId) {
  fail(`quota read: ${quota.status}`);
}
const quotaUpdate = await call(
  'POST',
  `/api/center/v1/tenants/quota/update?id=${tenantId}`,
  cookie,
  { maxUsers: 77, maxInstances: 7, monthlyTokenLimit: 123456789 }
);
if (
  quotaUpdate.status !== 200 ||
  quotaUpdate.json['maxUsers'] !== 77 ||
  quotaUpdate.json['maxInstances'] !== 7 ||
  quotaUpdate.json['monthlyTokenLimit'] !== '123456789'
) {
  fail(`quota update: ${quotaUpdate.status} ${JSON.stringify(quotaUpdate.json)}`);
}
const quotaAfter = await call('GET', `/api/center/v1/tenants/quota?id=${tenantId}`, cookie);
if (quotaAfter.status !== 200 || quotaAfter.json['maxUsers'] !== 77) {
  fail(`quota read-back: ${quotaAfter.status}`);
}

const suspended = await call('POST', '/api/center/v1/tenants/suspend', cookie, { id: tenantId });
if (suspended.status !== 200 || suspended.json['status'] !== 'suspended') {
  fail(`tenants suspend: ${suspended.status}`);
}

// ================= ops =================
const instancesBefore = await call('GET', '/api/center/v1/ops/instances-runtime', cookie);
if (
  instancesBefore.status !== 200 ||
  !Array.isArray(instancesBefore.json['runtimeTabs']) ||
  !Array.isArray(instancesBefore.json['instances'])
) {
  fail(`ops instances-runtime: ${instancesBefore.status}`);
}

const capacity = await call('GET', '/api/center/v1/ops/capacity-scheduling', cookie);
if (
  capacity.status !== 200 ||
  typeof capacity.json['capacity']?.['totalSlots'] !== 'number' ||
  !Array.isArray(capacity.json['queue'])
) {
  fail(`ops capacity-scheduling: ${capacity.status}`);
}

const alerts = await call('GET', '/api/center/v1/ops/observability-alerts', cookie);
if (
  alerts.status !== 200 ||
  typeof alerts.json['summary']?.['totalAlerts'] !== 'number' ||
  !Array.isArray(alerts.json['alerts'])
) {
  fail(`ops observability-alerts: ${alerts.status}`);
}

const events = await call('GET', '/api/center/v1/ops/runtime-events', cookie);
if (events.status !== 200 || !Array.isArray(events.json['events'])) {
  fail(`ops runtime-events: ${events.status}`);
}

const monitor = await call('GET', '/api/center/v1/ops/service-monitor', cookie);
const services = monitor.json?.['services'] ?? [];
if (
  monitor.status !== 200 ||
  !services.some((service) => service['id'] === 'api' && service['status'] === 'healthy') ||
  !services.some((service) => service['id'] === 'database' && service['status'] === 'healthy')
) {
  fail(`ops service-monitor: ${monitor.status}`);
}

// Actions write the ops audit trail; read it back through instances-runtime.
const actionKey = `batch9-${runKey}`;
const capacityAction = await call(
  'POST',
  '/api/center/v1/ops/capacity-scheduling/actions',
  cookie,
  {
    action: 'batch9-capacity-probe',
    resourceId: actionKey,
    reason: 'p19 batch 9 acceptance'
  }
);
if (capacityAction.status !== 200 || capacityAction.json['status'] !== 'accepted') {
  fail(`ops capacity action: ${capacityAction.status}`);
}
const eventsAction = await call('POST', '/api/center/v1/ops/runtime-events/actions', cookie, {
  action: 'batch9-events-probe',
  resourceId: actionKey,
  reason: 'p19 batch 9 acceptance'
});
if (eventsAction.status !== 200 || eventsAction.json['status'] !== 'accepted') {
  fail(`ops events action: ${eventsAction.status}`);
}
const instancesAfter = await call('GET', '/api/center/v1/ops/instances-runtime', cookie);
const audit = instancesAfter.json?.['auditTrail'] ?? [];
if (
  instancesAfter.status !== 200 ||
  !audit.some(
    (entry) => entry['action'] === 'batch9-capacity-probe' && entry['resourceId'] === actionKey
  ) ||
  !audit.some(
    (entry) => entry['action'] === 'batch9-events-probe' && entry['resourceId'] === actionKey
  )
) {
  fail('ops audit trail read-back');
}

// ================= plugin-market re-verification =================
// Same assertions as batch 2: without a real remote deployment, an unknown
// operation handle answers the honest 404; the deployments list is a page.
const remote = await call('GET', '/api/v1/plugin-market/remote-deployments', cookie);
if (remote.status !== 200 || !Array.isArray(remote.json['items'])) {
  fail(`remote-deployments: ${remote.status}`);
}
const zeroDigest = `sha256:${'0'.repeat(64)}`;
const bindRemote = await call('POST', '/api/v1/plugin-market/remote-bindings', cookie, {
  operationHandle: 'op-x',
  endpoint: 'https://example.test'
});
if (bindRemote.status !== 404) fail(`remote-bindings: ${bindRemote.status}`);
const observe = await call('POST', '/api/v1/plugin-market/remote-deployments/observe', cookie, {
  operationHandle: 'op-x'
});
if (observe.status !== 404) fail(`remote-deployments/observe: ${observe.status}`);
const uninstall = await call('POST', '/api/v1/plugin-market/uninstalls', cookie, {
  operationHandle: 'op-x'
});
if (uninstall.status !== 404) fail(`uninstalls: ${uninstall.status}`);
const changePreview = await call('POST', '/api/v1/plugin-market/change-previews', cookie, {
  operationHandle: 'op-x',
  releaseDigest: zeroDigest
});
if (changePreview.status !== 404) fail(`change-previews: ${changePreview.status}`);
const rollbackPreview = await call('POST', '/api/v1/plugin-market/rollback-previews', cookie, {
  operationHandle: 'op-x'
});
if (rollbackPreview.status !== 404) fail(`rollback-previews: ${rollbackPreview.status}`);

if (failures > 0) {
  console.error(`P19 batch 9: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 9: tenants + ops + plugin-market re-verify against ${url} (run ${runKey})`);
