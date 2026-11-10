import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 22 — the enterprise-auth live network actions over
// the assembled stack, plus the batch-10 caliber re-verification of the
// five sibling settings branches (this round's literal refactor of the
// loop-registered actions shifts their locators, which by design
// stale-outs their acceptance). Test / sync-dry-run / rotate-certificate
// are live network operations against the configured SSO provider; until
// the provider adapters are composed they answer the honest boundary
// exactly: an authenticated tenant.manage actor with a valid provider gets
// 503 sso_provider_unavailable (never a fabricated success), an invalid or
// missing provider is rejected 400 invalid_provider (validation before the
// adapter boundary, same convention as update/disable), and no session is
// 401 authentication_required. The sibling re-verification exercises the
// tenant settings list/update (SecretsBox sealing — the response carries
// only a masked preview, never the plaintext), the disable round trip
// (unknown provider 404), and the host-scoped platform Feishu OAuth read /
// no-op write-back (captured values replayed so shared state cannot
// drift). Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch22-enterprise-auth.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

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

// Unauthenticated: the session guard / permission gate answers 401 first.
for (const path of [
  '/api/v1/settings/enterprise-auth/test?provider=saml',
  '/api/v1/settings/enterprise-auth/sync-dry-run?provider=oidc',
  '/api/v1/settings/enterprise-auth/rotate-certificate?provider=ldap'
]) {
  const res = await call('POST', path, '');
  if (res.status !== 401) fail(`unauth ${path}: ${res.status}`);
}

// ---- batch-10 caliber re-verification of the five sibling settings
// branches (this round's literal refactor shifts their locators, which by
// design stale-outs their acceptance; assertions mirror the batch-10
// admin-settings run against the same dev stack)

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

const list = await call('GET', '/api/v1/settings/enterprise-auth', cookie);
if (list.status !== 200 || !Array.isArray(list.json?.['data'])) {
  fail(`settings list: ${list.status}`);
}

const update = await call('POST', '/api/v1/settings/enterprise-auth/update?provider=saml', cookie, {
  enabled: true,
  clientId: 'batch22-client',
  clientSecret: 'topsecret-batch22-value'
});
if (update.status !== 200 || update.json?.['clientId'] !== 'batch22-client') {
  fail(`update: ${update.status} ${JSON.stringify(update.json).slice(0, 160)}`);
}
if (
  update.json?.['hasClientSecret'] !== true ||
  typeof update.json?.['clientSecretPreview'] !== 'string' ||
  update.json['clientSecretPreview'].includes('topsecret')
) {
  fail(`update secret masking: ${JSON.stringify(update.json).slice(0, 200)}`);
}
const readBack = await call('GET', '/api/v1/settings/enterprise-auth', cookie);
const samlRow = (readBack.json?.['data'] ?? []).find((row) => row['provider'] === 'saml');
if (!samlRow || samlRow['clientId'] !== 'batch22-client' || samlRow['enabled'] !== true) {
  fail(`update read-back: ${JSON.stringify(samlRow).slice(0, 200)}`);
}

const disable = await call(
  'POST',
  '/api/v1/settings/enterprise-auth/disable?provider=saml',
  cookie
);
if (disable.status !== 200 || disable.json?.['enabled'] !== false) {
  fail(`disable: ${disable.status} ${JSON.stringify(disable.json).slice(0, 160)}`);
}
const configuredProviders = new Set((readBack.json?.['data'] ?? []).map((row) => row['provider']));
const absentProvider = ['oidc', 'wecom', 'dingtalk', 'ldap', 'feishu', 'saml'].find(
  (provider) => !configuredProviders.has(provider)
);
if (!absentProvider) {
  fail('no unconfigured provider left for the disable-404 assertion');
} else {
  const disableAbsent = await call(
    'POST',
    `/api/v1/settings/enterprise-auth/disable?provider=${absentProvider}`,
    cookie
  );
  if (disableAbsent.status !== 404 || disableAbsent.json?.['error']?.['code'] !== 'not_found') {
    fail(`disable absent provider: ${disableAbsent.status}`);
  }
}

const feishuBefore = await call('GET', '/api/center/v1/settings/enterprise-auth/feishu', cookie);
if (feishuBefore.status !== 200 || feishuBefore.json?.['provider'] !== 'feishu') {
  fail(`feishu read: ${feishuBefore.status}`);
}
const feishuRestore = await call(
  'POST',
  '/api/center/v1/settings/enterprise-auth/feishu/update',
  cookie,
  {
    enabled: feishuBefore.json?.['enabled'] === true,
    clientId: String(feishuBefore.json?.['clientId'] ?? ''),
    messagingEnabled: feishuBefore.json?.['messagingEnabled'] === true
  }
);
if (
  feishuRestore.status !== 200 ||
  feishuRestore.json?.['clientId'] !== feishuBefore.json?.['clientId']
) {
  fail(`feishu no-op write-back: ${feishuRestore.status}`);
}
const feishuAfter = await call('GET', '/api/center/v1/settings/enterprise-auth/feishu', cookie);
if (
  feishuAfter.json?.['enabled'] !== feishuBefore.json?.['enabled'] ||
  feishuAfter.json?.['hasClientSecret'] !== feishuBefore.json?.['hasClientSecret']
) {
  fail('feishu state drifted across the no-op write-back');
}

// Valid provider on each live action: the honest adapter boundary.
for (const [path, provider] of [
  ['/api/v1/settings/enterprise-auth/test', 'saml'],
  ['/api/v1/settings/enterprise-auth/test', 'oidc'],
  ['/api/v1/settings/enterprise-auth/sync-dry-run', 'feishu'],
  ['/api/v1/settings/enterprise-auth/sync-dry-run', 'dingtalk'],
  ['/api/v1/settings/enterprise-auth/rotate-certificate', 'wecom'],
  ['/api/v1/settings/enterprise-auth/rotate-certificate', 'ldap']
]) {
  const res = await call('POST', `${path}?provider=${provider}`, cookie);
  if (res.status !== 503 || res.json?.['error']?.['code'] !== 'sso_provider_unavailable') {
    fail(`${path}?provider=${provider}: ${res.status} ${JSON.stringify(res.json).slice(0, 160)}`);
  }
}

// Invalid / missing provider: validation before the adapter boundary.
for (const [path, query] of [
  ['/api/v1/settings/enterprise-auth/test', 'provider=unknown'],
  ['/api/v1/settings/enterprise-auth/test', ''],
  ['/api/v1/settings/enterprise-auth/sync-dry-run', 'provider='],
  ['/api/v1/settings/enterprise-auth/sync-dry-run', 'provider=SAML'],
  ['/api/v1/settings/enterprise-auth/rotate-certificate', 'provider=o idc']
]) {
  const suffix = query === '' ? '' : `?${query}`;
  const res = await call('POST', `${path}${suffix}`, cookie);
  if (res.status !== 400 || res.json?.['error']?.['code'] !== 'invalid_provider') {
    fail(`${path}?${query}: ${res.status} ${JSON.stringify(res.json).slice(0, 160)}`);
  }
}

if (failures > 0) {
  console.error(`P19 batch 22: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 22: enterprise-auth live actions verified against ${url}`);
