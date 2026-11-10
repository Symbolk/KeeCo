import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 19 — the tenant-surface mirrors (ops, observability,
// sandboxes) plus the center observability trio over the assembled stack:
// ops mirrors answer honest tenant-scope pages (service-monitor probes the
// real database), observability summaries/actions/channels answer the
// documented shapes on both scopes, and the sandbox mirror pair answers the
// honest 404/503 (no fleet adapter composed). Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch19-mirrors.mjs \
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

// ---- ops mirrors (tenant scope)
const instances = await call('GET', '/api/v1/ops/instances-runtime', cookie);
if (instances.status !== 200 || instances.json?.['scope'] !== 'tenant') {
  fail(`ops mirror instances-runtime: ${instances.status}`);
}
const capacity = await call('GET', '/api/v1/ops/capacity-scheduling', cookie);
if (capacity.status !== 200 || typeof capacity.json?.['capacity']?.['totalSlots'] !== 'number') {
  fail(`ops mirror capacity-scheduling: ${capacity.status}`);
}
const alerts = await call('GET', '/api/v1/ops/observability-alerts', cookie);
if (alerts.status !== 200 || typeof alerts.json?.['summary']?.['totalAlerts'] !== 'number') {
  fail(`ops mirror observability-alerts: ${alerts.status}`);
}
const events = await call('GET', '/api/v1/ops/runtime-events', cookie);
if (events.status !== 200 || !Array.isArray(events.json?.['events'])) {
  fail(`ops mirror runtime-events: ${events.status}`);
}
const monitor = await call('GET', '/api/v1/ops/service-monitor', cookie);
const services = monitor.json?.['services'] ?? [];
if (
  monitor.status !== 200 ||
  !services.some((s) => s['id'] === 'database' && s['status'] === 'healthy')
) {
  fail(`ops mirror service-monitor: ${monitor.status}`);
}
for (const path of [
  '/api/v1/ops/capacity-scheduling/actions',
  '/api/v1/ops/runtime-events/actions'
]) {
  const res = await call('POST', path, cookie, { action: `batch19-${runKey}` });
  if (res.status !== 200 || res.json?.['status'] !== 'accepted') {
    fail(`${path}: ${res.status}`);
  }
}

// ---- observability: tenant mirror + center surface
for (const path of ['/api/v1/observability/summary', '/api/center/v1/observability/summary']) {
  const res = await call('GET', path, cookie);
  if (res.status !== 200 || typeof res.json?.['totalAlerts'] !== 'number') {
    fail(`${path}: ${res.status}`);
  }
}
for (const path of [
  '/api/v1/observability/alerts/actions',
  '/api/v1/observability/notification-channels/upsert',
  '/api/center/v1/observability/alerts/actions',
  '/api/center/v1/observability/notification-channels/upsert'
]) {
  const res = await call('POST', path, cookie, { id: `batch19-${runKey}` });
  if (res.status !== 200 || res.json?.['status'] !== 'accepted') {
    fail(`${path}: ${res.status}`);
  }
}

// ---- sandbox mirrors: honest empty list + bounded 404/503 (no fleet)
const sandboxes = await call('GET', '/api/v1/sandboxes', cookie);
if (sandboxes.status !== 200 || !Array.isArray(sandboxes.json?.['sandboxes'])) {
  fail(`sandboxes list: ${sandboxes.status}`);
}
const sandboxDetail = await call('GET', `/api/v1/sandboxes/detail?id=sb_batch19_${runKey}`, cookie);
if (
  sandboxDetail.status !== 404 ||
  sandboxDetail.json?.['error']?.['code'] !== 'sandbox_not_found'
) {
  fail(`sandboxes/detail honest boundary: ${sandboxDetail.status}`);
}
for (const path of [
  '/api/v1/sandboxes/diagnose',
  '/api/v1/sandboxes/fleet/dry-run',
  '/api/v1/sandboxes/repair/preview'
]) {
  const res = await call('POST', path, cookie, { id: `sb_batch19_${runKey}` });
  if (res.status !== 503 || res.json?.['error']?.['code'] !== 'sandbox_fleet_unavailable') {
    fail(`${path} honest boundary: ${res.status}`);
  }
}

if (failures > 0) {
  console.error(`P19 batch 19: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  `P19 batch 19: ops/observability/sandbox mirrors verified against ${url} (run ${runKey})`
);
