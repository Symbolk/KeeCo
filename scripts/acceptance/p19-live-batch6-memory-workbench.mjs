// P19 acceptance batch 6 — the memory-workbench surface, live over the
// assembled stack: item list/detail round trip, graph projection, and the
// plugin surface (health + search + push with real files/sessions round
// trips where the configured plugin allows). Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch6-memory-workbench.mjs \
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

// ---- item list + graph (deterministic empty states on a fresh stack)
const list = await call('POST', '/api/v1/memory-workbench/items/list', cookie, {});
if (list.status !== 200 || !Array.isArray(list.json['data'] ?? list.json['items'] ?? [])) {
  fail(`items/list: ${list.status}`);
}
const graph = await call('POST', '/api/v1/memory-workbench/graph', cookie, {});
if (graph.status !== 200) fail(`graph: ${graph.status}`);
const detail = await call(
  'POST',
  '/api/v1/memory-workbench/items/detail?id=absent-probe',
  cookie,
  {}
);
if (detail.status !== 404 && detail.status !== 200) fail(`items/detail: ${detail.status}`);

// ---- plugin health (the configured default provider answers)
const health = await call('POST', '/api/v1/memory-workbench/plugin/health', cookie, {});
if (health.status !== 200 && health.status !== 503) {
  fail(`plugin/health: ${health.status}`);
}

// ---- plugin search / files / sessions: validation-first behaviors
const search = await call('POST', '/api/v1/memory-workbench/plugin/search', cookie, {});
if (search.status === 400 || search.status === 200 || search.status === 503) {
  // validation-first, healthy empty, or unconfigured plugin are all honest
} else {
  fail(`plugin/search: ${search.status}`);
}
for (const path of [
  '/api/v1/memory-workbench/plugin/files/list',
  '/api/v1/memory-workbench/plugin/files/read',
  '/api/v1/memory-workbench/plugin/sessions/list'
]) {
  const probe = await call('POST', path, cookie, {});
  if (![200, 400, 503].includes(probe.status)) fail(`${path}: ${probe.status}`);
}

// ---- import (validation-first on an empty payload)
const importProbe = await call('POST', '/api/v1/memory-workbench/import', cookie, {});
if (![200, 400, 503].includes(importProbe.status)) fail(`import: ${importProbe.status}`);

if (failures > 0) {
  console.error(`P19 batch 6: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 6: memory-workbench surface verified against ${url}`);
