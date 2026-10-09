import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 2 — Plugin Market live verification. Logs in with
// the development system administrator against the assembled stack and
// asserts every endpoint of the ported surface answers its deterministic
// specified behavior: the real local state machines (registry defaults,
// policy CAS round-trip, empty catalog/offer lists, default policy,
// contracts index, installable/remote lists) AND the honest boundary codes
// that are the specified behavior for this profile (legacy not-configured
// 503s, unconfigured community branches, exact-ref 404s). Exit 0 = every
// assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch2-plugin-market.mjs \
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

async function call(method, path, cookie, body, headers = {}) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers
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

const login = await call('POST', '/api/v1/auth/login', null, { email, password });
if (login.status !== 200 || !login.json) {
  fail(`login: ${login.status}`);
  process.exit(1);
}

// Two-step login activation for the app surface.
const cookieHeader = login.status === 200 ? null : null;
void cookieHeader;
const sessionCookie = await (async () => {
  const response = await httpFetch(`${url}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  return response.headers.get('set-cookie')?.split(';')[0] ?? '';
})();
if (sessionCookie === '') {
  fail('login: no session cookie');
  process.exit(1);
}
const cookie = sessionCookie;

// ---- registry + policy CAS round-trip (real local state machine)
const sources = await call('GET', '/api/v1/plugin-market/sources', cookie);
if (sources.status !== 200) fail(`sources: ${sources.status}`);
else if (!Array.isArray(sources.json['items'])) fail('sources: items not an array');
else if (sources.json['items'][0]?.['sourceId'] !== 'community')
  fail('sources: no community default');

// Idempotent CAS round-trip: start from the CURRENT revision whatever it is.
const currentRevision =
  sources.status === 200 ? Number(sources.json['items']?.[0]?.['revision'] ?? 0) : 0;
const policyPut = await call('POST', '/api/v1/plugin-market/sources/policy', cookie, {
  sourceId: 'community',
  enabled: false,
  expectedRevision: currentRevision
});
if (policyPut.status !== 200 || policyPut.json['revision'] !== currentRevision + 1) {
  fail(`sources/policy: ${policyPut.status}`);
}
const policyReplay = await call('POST', '/api/v1/plugin-market/sources/policy', cookie, {
  sourceId: 'community',
  enabled: true,
  expectedRevision: currentRevision
});
if (
  policyReplay.status !== 409 ||
  policyReplay.json?.['code'] !== 'plugin_source_policy_conflict'
) {
  fail(`sources/policy replay: ${policyReplay.status}`);
}
const policyRestore = await call('POST', '/api/v1/plugin-market/sources/policy', cookie, {
  sourceId: 'community',
  enabled: true,
  expectedRevision: currentRevision + 1
});
if (policyRestore.status !== 200 || policyRestore.json['enabled'] !== true) {
  fail(`sources/policy restore: ${policyRestore.status}`);
}

// ---- catalog group (empty-but-real states)
const catalog = await call('GET', '/api/v1/plugin-market/catalog', cookie);
if (catalog.status !== 200 || !Array.isArray(catalog.json['items']))
  fail(`catalog: ${catalog.status}`);
const entry = await call(
  'GET',
  '/api/v1/plugin-market/catalog/entry?sourceNamespace=enterprise&packageKey=absent',
  cookie
);
if (entry.status !== 200 || entry.json['found'] !== false) fail(`catalog/entry: ${entry.status}`);
const installPreview = await call('POST', '/api/v1/plugin-market/install-previews', cookie, {
  sourceNamespace: 'enterprise',
  packageKey: 'absent',
  releaseDigest: `sha256:${'0'.repeat(64)}`
});
if (installPreview.status !== 404 || installPreview.json?.['code'] !== 'plugin_market_not_found') {
  fail(`install-previews: ${installPreview.status}`);
}

// ---- offers / policies / selections engine (deterministic empty states)
const offers = await call('GET', '/api/v1/plugin-market/offers', cookie);
if (offers.status !== 200 || !Array.isArray(offers.json['items'])) fail(`offers: ${offers.status}`);
const zeroDigest = `sha256:${'0'.repeat(64)}`;
const offerDetail = await call(
  'GET',
  `/api/v1/plugin-market/offers/detail?offerId=x&revisionId=r&digest=${zeroDigest}`,
  cookie
);
if (offerDetail.status !== 404 || offerDetail.json?.['code'] !== 'plugin_market_not_found') {
  fail(`offers/detail: ${offerDetail.status}`);
}
const policy = await call(
  'GET',
  '/api/v1/plugin-market/policies/detail?subjectKind=agent&subjectId=acceptance-none',
  cookie
);
if (policy.status !== 200 || !Array.isArray(policy.json['slots']))
  fail(`policies/detail: ${policy.status}`);
const selection = await call(
  'GET',
  '/api/v1/plugin-market/selections/detail?subjectKind=agent&subjectId=acceptance-none',
  cookie
);
if (selection.status !== 404) fail(`selections/detail: ${selection.status}`);

// ---- community / hub / contracts (specified unconfigured branches)
const search = await call('GET', '/api/v1/plugin-market/community/search?q=x', cookie);
if (search.status !== 200 || search.json['sourceStatus'] !== 'unconfigured') {
  fail(`community/search: ${search.status}`);
}
const hub = await call(
  'GET',
  `/api/v1/plugin-market/hub-intents?sourceId=community&releaseId=r&digest=${zeroDigest}`,
  cookie
);
if (hub.status !== 200 || hub.json['sourceStatus'] !== 'unconfigured')
  fail(`hub-intents: ${hub.status}`);
const contracts = await call('GET', '/api/v1/plugin-market/contracts', cookie);
if (contracts.status !== 200 || !Array.isArray(contracts.json['documents'])) {
  fail(`contracts: ${contracts.status}`);
}
const contract = await call(
  'GET',
  '/api/v1/plugin-market/contracts/detail?id=harness.model.v1',
  cookie
);
if (contract.status !== 200 || !contract.json['document'])
  fail(`contracts/detail: ${contract.status}`);

// ---- lifecycle: real lists + the legacy not-configured codes
const installable = await call('GET', '/api/v1/plugin-market/installable', cookie);
if (installable.status !== 200 || !Array.isArray(installable.json['data'])) {
  fail(`installable: ${installable.status}`);
}
const remote = await call('GET', '/api/v1/plugin-market/remote-deployments', cookie);
if (remote.status !== 200 || !Array.isArray(remote.json['items']))
  fail(`remote-deployments: ${remote.status}`);
const packages = await call('GET', '/api/v1/plugin-market/packages', cookie);
if (packages.status !== 503 || packages.json?.['code'] !== 'plugin_runtime_not_configured') {
  fail(`packages: ${packages.status}`);
}
const packageDetail = await call(
  'GET',
  '/api/v1/plugin-market/packages/detail?installationHandle=x',
  cookie
);
if (
  packageDetail.status !== 503 ||
  packageDetail.json?.['code'] !== 'plugin_runtime_not_configured'
) {
  fail(`packages/detail: ${packageDetail.status}`);
}
const activation = await call('POST', '/api/v1/plugin-market/activations', cookie, {
  installationHandle: 'x'
});
if (activation.status !== 503 || activation.json?.['code'] !== 'plugin_activation_not_configured') {
  fail(`activations: ${activation.status}`);
}
const revocation = await call('POST', '/api/v1/plugin-market/activations/revocations', cookie, {
  leaseHandle: 'x',
  expectedRecordDigest: zeroDigest,
  reason: 'acceptance'
});
if (revocation.status !== 503) fail(`activations/revocations: ${revocation.status}`);
const activationOp = await call(
  'GET',
  '/api/v1/plugin-market/activations/operations/detail?operationHandle=x',
  cookie
);
if (activationOp.status !== 503) fail(`activations/operations/detail: ${activationOp.status}`);
const retirement = await call('POST', '/api/v1/plugin-market/installations/retirements', cookie, {
  installationHandle: 'x',
  expectedControlDigest: zeroDigest
});
if (retirement.status !== 503) fail(`installations/retirements: ${retirement.status}`);
const install = await call('POST', '/api/v1/plugin-market/installations', cookie, {
  releaseHandle: 'x',
  scope: { kind: 'tenant' }
});
if (install.status !== 503 || install.json?.['code'] !== 'plugin_installation_not_configured') {
  fail(`installations: ${install.status}`);
}
const opDetail = await call(
  'GET',
  '/api/v1/plugin-market/installations/operations/detail?operationHandle=op-x',
  cookie
);
if (opDetail.status !== 404) fail(`operations/detail(op-): ${opDetail.status}`);
const configuration = await call('GET', '/api/v1/plugin-market/configurations?pluginKey=p', cookie);
if (
  configuration.status !== 503 ||
  configuration.json?.['code'] !== 'plugin_configuration_unavailable'
) {
  fail(`configurations: ${configuration.status}`);
}
const selfConfiguration = await call(
  'GET',
  '/api/self/v1/plugin/configurations?pluginKey=p',
  cookie
);
if (selfConfiguration.status !== 503) fail(`self configurations: ${selfConfiguration.status}`);
const bundle = await call(
  'POST',
  '/api/v1/plugin-market/bundle-imports?admit=false',
  cookie,
  undefined,
  {
    'content-type': 'text/plain',
    'idempotency-key': 'acceptance-bundle'
  }
);
if (bundle.status !== 400 || bundle.json?.['code'] !== 'plugin_bundle_invalid') {
  fail(`bundle-imports: ${bundle.status}`);
}

// ---- remaining deterministic branches (throw-only handlers + plan mode)
const retry = await call('POST', '/api/v1/plugin-market/installations/operations/retry', cookie, {
  operationHandle: 'x',
  expectedRecordDigest: zeroDigest
});
if (retry.status !== 503) fail(`operations/retry: ${retry.status}`);
const cancel = await call('POST', '/api/v1/plugin-market/installations/operations/cancel', cookie, {
  operationHandle: 'x',
  expectedRecordDigest: zeroDigest
});
if (cancel.status !== 503) fail(`operations/cancel: ${cancel.status}`);
const events = await call(
  'GET',
  '/api/v1/plugin-market/installations/operations/events?operationHandle=x&after=0',
  cookie
);
if (events.status !== 503) fail(`operations/events: ${events.status}`);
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
const planInstall = await call(
  'POST',
  '/api/v1/plugin-market/installations',
  cookie,
  {
    planRef: 'plan-absent',
    planDigest: zeroDigest
  },
  { 'idempotency-key': 'acceptance-plan' }
);
if (planInstall.status !== 404 || planInstall.json?.['code'] !== 'plugin_market_not_found') {
  fail(`installations(plan): ${planInstall.status}`);
}

if (failures > 0) {
  console.error(`P19 batch 2: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 2: plugin-market surface verified against ${url}`);
