import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 11 — two surfaces over the assembled stack:
//
//  1. oauth-auth: a REAL OAuth round trip against a locally spun mock IdP.
//     The platform feishu client is configured (host 'local') with auth/token
//     URLs pointing at the mock; the mock branches on the auth code so one
//     configuration exercises every outcome: authorize redirects with the
//     client_id/state parameters, the callback exchanges the code, finds the
//     seeded external-identity binding and MINTS A REAL SESSION — proven by
//     calling an authenticated endpoint with the returned cookie; unbound
//     identity → 403; token response without identity → 502; provider 5xx →
//     502. Unconfigured providers (dingtalk/wecom) answer the honest
//     provider_disabled 503 on authorize+callback and enabled:false on
//     config; email-otp and forgot-password answer their SMTP-unavailable
//     503 codes.
//  2. sandboxes: honest empty fleet list, per-id 404, and the three 503
//     fleet-unavailable codes.
//
// Exit 0 = every assertion held. Idempotent: unique binding per run, seeded
// rows and the minted session are cleaned up, the platform feishu client is
// disabled again at the end.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//   KEECO_P19_SEED_SQL="postgres://…/keeco" \
//     node scripts/acceptance/p19-live-batch11-oauth-sandboxes.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4312');
const email = flag('email', 'p19-batch8@keeco.local');
const password = process.env['KEECO_P19_PASSWORD'];
const seedUrl = process.env['KEECO_P19_SEED_SQL'];
if (!password) {
  console.error('KEECO_P19_PASSWORD is required (dev system admin password)');
  process.exit(2);
}
if (!seedUrl) {
  console.error('KEECO_P19_SEED_SQL is required (seed connection for the binding row)');
  process.exit(2);
}
const httpFetch = globalThis.fetch;
const runKey = randomUUID().slice(0, 8);
const boundOpenId = `batch11-open-${runKey}`;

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
    body: body !== undefined ? JSON.stringify(body) : undefined,
    redirect: 'manual'
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return {
    status: response.status,
    json,
    location: response.headers.get('location') ?? '',
    setCookie: response.headers.get('set-cookie') ?? ''
  };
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

// ================= local mock IdP =================
// One token endpoint; the authCode selects the outcome so a single platform
// configuration covers the full matrix.
const mock = createServer((req, res) => {
  let body = '';
  req.on('data', (chunk) => {
    body += chunk;
  });
  req.on('end', () => {
    const code = String(JSON.parse(body || '{}').code ?? '');
    if (code === 'fail') {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end('{"error":"server_error"}');
      return;
    }
    const openId =
      code === 'other' ? `batch11-unbound-${runKey}` : code === 'none' ? undefined : boundOpenId;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(openId === undefined ? { foo: 'bar' } : { open_id: openId }));
  });
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockPort = mock.address().port;
const mockTokenUrl = `http://127.0.0.1:${mockPort}/token`;
const mockAuthorizeUrl = `http://127.0.0.1:${mockPort}/authorize`;

// ================= configure the platform feishu client =================
const configured = await call(
  'POST',
  '/api/center/v1/settings/enterprise-auth/feishu/update',
  cookie,
  {
    enabled: true,
    clientId: `batch11_cli_${runKey}`,
    clientSecret: 'batch11-feishu-secret',
    authUrl: mockAuthorizeUrl,
    tokenUrl: mockTokenUrl
  }
);
if (configured.status !== 200 || configured.json['enabled'] !== true) {
  fail(`feishu platform config: ${configured.status}`);
}

// ================= seed the external identity binding =================
const client = new pg.Client({ connectionString: seedUrl });
await client.connect();
// KeeCo tables live in the isolated "keeco" schema (same unqualified-name
// access the server-side pool uses — see batch 3's engineering note).
await client.query(`SET search_path TO keeco`);
const users = await client.query(`SELECT id FROM identity_users WHERE email = $1 LIMIT 1`, [email]);
const boundUserId = users.rows[0]?.['id'];
if (!boundUserId) {
  fail('seed: acceptance user row not found');
  mock.close();
  process.exit(1);
}
const bindingId = `ext_batch11_${runKey}`;
await client.query(
  `INSERT INTO identity_external_identities
   (id, identity_user_id, legacy_user_id, provider, open_id, union_id, email_snapshot,
    display_name_snapshot, external_org_id, bound_at)
   VALUES ($1,$2,$3,'feishu',$4,'','batch11@keeco.local','Batch11 Binding','org_batch11', now())
   ON CONFLICT (provider, open_id) DO UPDATE SET identity_user_id = EXCLUDED.identity_user_id`,
  [bindingId, boundUserId, boundUserId, boundOpenId]
);

// ================= oauth-auth surface =================
// feishu config answers enabled once the client is configured.
const feishuConfig = await call('GET', '/api/center/v1/auth/feishu/config');
if (feishuConfig.status !== 200 || feishuConfig.json['enabled'] !== true) {
  fail(`feishu config: ${feishuConfig.status} ${JSON.stringify(feishuConfig.json)}`);
}

// authorize redirects to the configured auth URL with client_id + state.
const authorize = await call('GET', '/api/center/v1/auth/feishu/authorize?state=batch11-state');
if (
  authorize.status !== 302 ||
  !authorize.location.startsWith(mockAuthorizeUrl) ||
  !authorize.location.includes(`client_id=batch11_cli_${runKey}`) ||
  !authorize.location.includes('state=batch11-state')
) {
  fail(`feishu authorize: ${authorize.status} ${authorize.location}`);
}

// callback: full happy path — exchange, binding, REAL session mint.
const happy = await call('POST', '/api/center/v1/auth/feishu/callback', null, {
  authCode: 'ok',
  rememberMe: true
});
if (
  happy.status !== 200 ||
  happy.json['tenantId'] !== 'local' ||
  happy.json['activeSurface'] !== 'app' ||
  !happy.setCookie.startsWith('keeco_session=')
) {
  fail(`feishu callback happy: ${happy.status} ${JSON.stringify(happy.json)}`);
}
const mintedCookie = happy.setCookie.split(';')[0];
// The minted session must pass the real session guard on a protected route.
const mintedProbe = await call('GET', '/api/v1/users', mintedCookie);
if (mintedProbe.status !== 200 || !Array.isArray(mintedProbe.json['data'])) {
  fail(`minted session rejected by guard: ${mintedProbe.status}`);
}

// unbound external identity → 403
const unbound = await call('POST', '/api/center/v1/auth/feishu/callback', null, {
  authCode: 'other'
});
if (unbound.status !== 403 || unbound.json?.['error']?.['code'] !== 'external_identity_unbound') {
  fail(`feishu callback unbound: ${unbound.status}`);
}

// token response without an identity → 502
const noIdentity = await call('POST', '/api/center/v1/auth/feishu/callback', null, {
  authCode: 'none'
});
if (
  noIdentity.status !== 502 ||
  noIdentity.json?.['error']?.['code'] !== 'feishu_identity_missing'
) {
  fail(`feishu callback no identity: ${noIdentity.status}`);
}

// provider 5xx during exchange → 502
const exchangeFailed = await call('POST', '/api/center/v1/auth/feishu/callback', null, {
  authCode: 'fail'
});
if (
  exchangeFailed.status !== 502 ||
  exchangeFailed.json?.['error']?.['code'] !== 'feishu_exchange_failed'
) {
  fail(`feishu callback exchange failed: ${exchangeFailed.status}`);
}

// missing authCode → 400
const missingCode = await call('POST', '/api/center/v1/auth/feishu/callback', null, {});
if (missingCode.status !== 400) fail(`feishu callback missing code: ${missingCode.status}`);

// unconfigured providers: honest disabled shapes.
const dingtalkConfig = await call('GET', '/api/center/v1/auth/dingtalk/config');
if (dingtalkConfig.status !== 200 || dingtalkConfig.json['enabled'] !== false) {
  fail(`dingtalk config: ${dingtalkConfig.status}`);
}
const dingtalkAuthorize = await call('GET', '/api/center/v1/auth/dingtalk/authorize');
if (
  dingtalkAuthorize.status !== 503 ||
  dingtalkAuthorize.json?.['error']?.['code'] !== 'dingtalk_disabled'
) {
  fail(`dingtalk authorize: ${dingtalkAuthorize.status}`);
}
const dingtalkCallback = await call('POST', '/api/center/v1/auth/dingtalk/callback', null, {
  authCode: 'ok'
});
if (
  dingtalkCallback.status !== 503 ||
  dingtalkCallback.json?.['error']?.['code'] !== 'dingtalk_disabled'
) {
  fail(`dingtalk callback: ${dingtalkCallback.status}`);
}
const wecomAuthorize = await call('GET', '/api/center/v1/auth/wecom/authorize');
if (
  wecomAuthorize.status !== 503 ||
  wecomAuthorize.json?.['error']?.['code'] !== 'wecom_disabled'
) {
  fail(`wecom authorize: ${wecomAuthorize.status}`);
}
const wecomCallback = await call('POST', '/api/center/v1/auth/wecom/callback', null, {
  authCode: 'ok'
});
if (wecomCallback.status !== 503 || wecomCallback.json?.['error']?.['code'] !== 'wecom_disabled') {
  fail(`wecom callback: ${wecomCallback.status}`);
}

// email-otp + forgot-password: honest SMTP unavailability.
const otpSend = await call('POST', '/api/center/v1/auth/email-otp/send', null, {
  email: 'someone@keeco.local'
});
if (otpSend.status !== 503 || otpSend.json?.['error']?.['code'] !== 'email_otp_unavailable') {
  fail(`email-otp send: ${otpSend.status}`);
}
const otpVerify = await call('POST', '/api/center/v1/auth/email-otp/verify', null, {
  email: 'someone@keeco.local',
  code: '000000'
});
if (otpVerify.status !== 503 || otpVerify.json?.['error']?.['code'] !== 'email_otp_unavailable') {
  fail(`email-otp verify: ${otpVerify.status}`);
}
const forgot = await call('POST', '/api/center/v1/auth/forgot-password', null, {
  email: 'someone@keeco.local'
});
if (forgot.status !== 503 || forgot.json?.['error']?.['code'] !== 'password_reset_unavailable') {
  fail(`forgot-password: ${forgot.status}`);
}

// ================= sandboxes =================
const fleet = await call('GET', '/api/center/v1/sandboxes', cookie);
if (
  fleet.status !== 200 ||
  !Array.isArray(fleet.json['sandboxes']) ||
  fleet.json['sandboxes'].length !== 0 ||
  fleet.json['nextCursor'] !== null
) {
  fail(`sandboxes fleet: ${fleet.status}`);
}
const sandboxDetail = await call(
  'GET',
  `/api/center/v1/sandboxes/detail?sandboxId=sbx_${runKey}`,
  cookie
);
if (
  sandboxDetail.status !== 404 ||
  sandboxDetail.json?.['error']?.['code'] !== 'sandbox_not_found'
) {
  fail(`sandboxes detail: ${sandboxDetail.status}`);
}
for (const [path, name] of [
  ['/api/center/v1/sandboxes/diagnose', 'diagnose'],
  ['/api/center/v1/sandboxes/fleet/dry-run', 'dry-run'],
  ['/api/center/v1/sandboxes/repair/preview', 'repair']
]) {
  const action = await call('POST', path, cookie, { sandboxId: `sbx_${runKey}` });
  if (action.status !== 503 || action.json?.['error']?.['code'] !== 'sandbox_fleet_unavailable') {
    fail(`sandboxes ${name}: ${action.status}`);
  }
}

// ================= cleanup =================
await client.query(`DELETE FROM identity_external_identities WHERE id = $1`, [bindingId]);
await client.query(`DELETE FROM identity_sessions WHERE user_agent = 'oauth-callback'`);
await client.end();
await call('POST', '/api/center/v1/settings/enterprise-auth/feishu/update', cookie, {
  enabled: false
});
mock.close();

if (failures > 0) {
  console.error(`P19 batch 11: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  `P19 batch 11: oauth-auth (mock IdP round trip + real session mint) + sandboxes against ${url} (run ${runKey})`
);
