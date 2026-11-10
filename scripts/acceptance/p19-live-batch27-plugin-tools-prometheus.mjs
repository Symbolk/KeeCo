import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 27 — the plugin tool invocation route and the
// Prometheus query proxy surface, over the assembled stack.
//
// Plugin tools: POST /api/self/v1/plugins/{installation}/tools/{tool} serves
// its legacy wire contract (flat {code} envelope, Idempotency-Key forwarding
// position). The per-tool dispatch port is unwired in this profile (only the
// Office wiring exists behind a Document port that is not composed here), so
// a valid authed call answers the honest bounded 503 plugin_tool_unavailable
// — never a fabricated result. Path validation, body validation and the
// unauthenticated boundary are all asserted live.
//
// Prometheus: the admin ops hooks poll /prometheus/api/v1/query{,_range}
// expecting a proxied Prometheus envelope. No Prometheus sidecar adapter is
// composed in this profile, so both routes answer an honest 503 with a
// Prometheus-shaped error body after session auth.
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch27-plugin-tools-prometheus.mjs \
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

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

async function call(method, path, cookie, body, extraHeaders) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...(extraHeaders ?? {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return { status: response.status, json, cacheControl: response.headers.get('cache-control') };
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

// ==================== plugin tool invocation ====================

// Unauthenticated: rejected before the handler (401 either envelope).
const anonymous = await call(
  'POST',
  '/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/transact',
  null,
  { input: {} }
);
if (anonymous.status !== 401) fail(`plugin tool anonymous: ${anonymous.status}`);

// Valid shape, authed: this stack composes the Document+Office planes, so
// the first-party Office installation dispatches for real — the `capabilities`
// read answers 200 with the actual handler envelope (pptx available). No
// result is fabricated anywhere in this chain.
const capabilities = await call(
  'POST',
  '/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/capabilities',
  cookie,
  { input: {} }
);
if (capabilities.status !== 200)
  fail(`office capabilities: ${capabilities.status} ${JSON.stringify(capabilities.json)}`);
if (capabilities.json?.['result']?.['handler'] !== 'keeco.office.v1')
  fail(`office capabilities envelope: ${JSON.stringify(capabilities.json)}`);
if (capabilities.cacheControl !== 'no-store')
  fail(`plugin tool cache-control: ${capabilities.cacheControl}`);

// Unknown installation stays 404 — the invoker port never invents results
// for other plugins. Unknown tool on the Office installation: also 404.
const unknownInstallation = await call(
  'POST',
  '/api/self/v1/plugins/inst-1/tools/transact',
  cookie,
  { input: {} }
);
if (
  unknownInstallation.status !== 404 ||
  unknownInstallation.json?.['code'] !== 'plugin_tool_not_found'
)
  fail(
    `plugin tool unknown installation: ${unknownInstallation.status} ${JSON.stringify(unknownInstallation.json)}`
  );
const unknownTool = await call(
  'POST',
  '/api/self/v1/plugins/deployment%3Akeeco.office.office/tools/not-a-tool',
  cookie,
  { input: {} }
);
if (unknownTool.status !== 404 || unknownTool.json?.['code'] !== 'plugin_tool_not_found')
  fail(`plugin tool unknown tool: ${unknownTool.status} ${JSON.stringify(unknownTool.json)}`);

// Invalid path values → 404 plugin_tool_not_found (legacy decode).
for (const installation of ['my%20tool', 'inst%20', 'a%2Fb']) {
  const notFound = await call(
    'POST',
    `/api/self/v1/plugins/${installation}/tools/transact`,
    cookie,
    { input: {} }
  );
  if (notFound.status !== 404 || notFound.json?.['code'] !== 'plugin_tool_not_found')
    fail(
      `plugin tool not-found (${installation}): ${notFound.status} ${JSON.stringify(notFound.json)}`
    );
}
// Oversized path param → fail-closed 414 at the router bound.
const oversized = await call(
  'POST',
  `/api/self/v1/plugins/${'x'.repeat(300)}/tools/transact`,
  cookie,
  { input: {} }
);
if (oversized.status !== 414) fail(`plugin tool oversized param: ${oversized.status}`);

// Malformed bodies → 400 invalid_request (strict {input} envelope).
for (const body of [
  {},
  { input: null },
  { input: [1] },
  { input: 'text' },
  { input: {}, extra: 1 }
]) {
  const invalid = await call('POST', '/api/self/v1/plugins/inst-1/tools/transact', cookie, body);
  if (invalid.status !== 400 || invalid.json?.['code'] !== 'invalid_request')
    fail(
      `plugin tool invalid body ${JSON.stringify(body)}: ${invalid.status} ${JSON.stringify(invalid.json)}`
    );
}

// ==================== prometheus query proxy ====================

for (const [label, path] of [
  ['instant', '/prometheus/api/v1/query?query=up'],
  [
    'range',
    `/prometheus/api/v1/query_range?query=up&start=${Date.now() - 60000}&end=${Date.now()}&step=15`
  ]
]) {
  const anon = await call('GET', path, null);
  if (anon.status !== 401) fail(`prometheus ${label} anonymous: ${anon.status}`);

  const proxied = await call('GET', path, cookie);
  if (proxied.status !== 503)
    fail(`prometheus ${label} bounded 503: ${proxied.status} ${JSON.stringify(proxied.json)}`);
  if (
    proxied.json?.['status'] !== 'error' ||
    proxied.json?.['errorType'] !== 'unavailable' ||
    typeof proxied.json?.['error'] !== 'string'
  )
    fail(`prometheus ${label} envelope: ${JSON.stringify(proxied.json)}`);
}

if (failures > 0) {
  console.error(`batch27 acceptance: ${failures} failure(s)`);
  process.exit(1);
}
console.log('batch27 acceptance: plugin tools + prometheus boundaries held (exit 0)');
