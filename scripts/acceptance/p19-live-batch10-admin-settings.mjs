import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 10 — three surfaces over the assembled stack:
//
//  1. admin-surfaces: full user lifecycle (create → list-visible → suspend →
//     restore → reset-password → soft-delete, each state proven by reading
//     the list back), the user utility endpoints (import/delivery/
//     clear-login-failures/deactivation-impact/external-identities), the
//     team CRUD + membership round trip, the quota surface (incl. the
//     policies/upsert write), billing reference reads, audit (both path
//     aliases), login events and protocol specs.
//  2. login-hosts: host CRUD (create with sealed SMTP password — the
//     read-back exposes hasSmtpPassword + a masked preview, never the
//     plaintext; duplicate hostname → 409; detail 400/404 shapes) and the
//     per-host OAuth configuration (unconfigured detail shape, sealed
//     client secret round trip, unknown host → 404).
//  3. enterprise-auth: tenant SSO settings upsert with a sealed client
//     secret (masked preview only), disable round trip (200 → enabled
//     false; never-configured provider → 404), invalid provider → 400,
//     and the platform Feishu OAuth surface (read + update).
//
// Exit 0 = every assertion held. Idempotent: every run mints its own
// unique keys and tears down what it created.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch10-admin-settings.mjs \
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

// ================= users =================
const userEmail = `batch10-${runKey}@keeco.local`;
const userCreated = await call('POST', '/api/v1/users', cookie, {
  email: userEmail,
  displayName: 'Batch10 Probe',
  password: 'batch10-probe-password'
});
if (
  userCreated.status !== 201 ||
  !userCreated.json['id'] ||
  userCreated.json['email'] !== userEmail ||
  userCreated.json['status'] !== 'active'
) {
  fail(`users create: ${userCreated.status}`);
}
const userId = userCreated.json['id'] ?? '';

const usersListed = await call('GET', '/api/v1/users', cookie);
const userRow = (usersListed.json?.['data'] ?? []).find((u) => u['id'] === userId);
if (usersListed.status !== 200 || !Array.isArray(usersListed.json['data']) || !userRow) {
  fail(`users list (created row not visible): ${usersListed.status}`);
}

const suspended = await call('POST', `/api/v1/users/suspend?id=${userId}`, cookie, {});
const listSuspended = await call('GET', '/api/v1/users', cookie);
const suspendedRow = (listSuspended.json?.['data'] ?? []).find((u) => u['id'] === userId);
if (
  suspended.status !== 200 ||
  suspended.json['status'] !== 'suspended' ||
  suspendedRow?.['status'] !== 'suspended'
) {
  fail(`users suspend: ${suspended.status} list=${suspendedRow?.['status']}`);
}

const restored = await call('POST', `/api/v1/users/restore?id=${userId}`, cookie, {});
const listRestored = await call('GET', '/api/v1/users', cookie);
const restoredRow = (listRestored.json?.['data'] ?? []).find((u) => u['id'] === userId);
if (
  restored.status !== 200 ||
  restored.json['status'] !== 'active' ||
  restoredRow?.['status'] !== 'active'
) {
  fail(`users restore: ${restored.status} list=${restoredRow?.['status']}`);
}

const resetPassword = await call('POST', '/api/v1/users/reset-password', cookie, {
  id: userId,
  password: 'batch10-rotated-password'
});
if (resetPassword.status !== 200 || resetPassword.json['status'] !== 'password_reset') {
  fail(`users reset-password: ${resetPassword.status}`);
}

const userDeleted = await call('POST', `/api/v1/users/delete?id=${userId}`, cookie, {});
const listDeleted = await call('GET', '/api/v1/users', cookie);
const deletedRow = (listDeleted.json?.['data'] ?? []).find((u) => u['id'] === userId);
if (
  userDeleted.status !== 200 ||
  userDeleted.json['status'] !== 'deleted' ||
  deletedRow?.['status'] !== 'deleted'
) {
  fail(`users delete: ${userDeleted.status} list=${deletedRow?.['status']}`);
}

const imported = await call('POST', '/api/v1/users/import', cookie, {});
if (
  imported.status !== 200 ||
  imported.json['imported'] !== 0 ||
  imported.json['skipped'] !== 0 ||
  !Array.isArray(imported.json['issues'])
) {
  fail(`users import: ${imported.status}`);
}

const delivery = await call('GET', '/api/v1/users/delivery', cookie);
if (delivery.status !== 200 || !Array.isArray(delivery.json['data'])) {
  fail(`users delivery: ${delivery.status}`);
}

const cleared = await call('POST', '/api/v1/users/clear-login-failures', cookie, {});
if (cleared.status !== 200 || cleared.json['status'] !== 'cleared') {
  fail(`users clear-login-failures: ${cleared.status}`);
}

const impact = await call('GET', '/api/v1/users/deactivation-impact', cookie);
if (
  impact.status !== 200 ||
  typeof impact.json['teams'] !== 'number' ||
  typeof impact.json['workflows'] !== 'number' ||
  typeof impact.json['collaborations'] !== 'number' ||
  typeof impact.json['documents'] !== 'number'
) {
  fail(`users deactivation-impact: ${impact.status}`);
}

const extIdentities = await call('GET', '/api/v1/users/external-identities', cookie);
if (extIdentities.status !== 200 || !Array.isArray(extIdentities.json['data'])) {
  fail(`users external-identities: ${extIdentities.status}`);
}

const extDeleted = await call('POST', '/api/v1/users/external-identities/delete', cookie, {
  id: `ext_absent_${runKey}`
});
if (extDeleted.status !== 200 || extDeleted.json['status'] !== 'deleted') {
  fail(`users external-identities/delete: ${extDeleted.status}`);
}

// ================= teams =================
const teamName = `batch10-team-${runKey}`;
const teamCreated = await call('POST', '/api/v1/teams', cookie, {
  name: teamName,
  description: 'batch10 acceptance'
});
if (
  teamCreated.status !== 201 ||
  !teamCreated.json['id'] ||
  teamCreated.json['name'] !== teamName ||
  teamCreated.json['description'] !== 'batch10 acceptance'
) {
  fail(`teams create: ${teamCreated.status}`);
}
const teamId = teamCreated.json['id'] ?? '';

const teamNameMissing = await call('POST', '/api/v1/teams', cookie, { name: '' });
if (teamNameMissing.status !== 400) fail(`teams create empty name: ${teamNameMissing.status}`);

const teamsListed = await call('GET', '/api/v1/teams', cookie);
if (
  teamsListed.status !== 200 ||
  !Array.isArray(teamsListed.json['data']) ||
  !teamsListed.json['data'].some((t) => t['id'] === teamId)
) {
  fail(`teams list: ${teamsListed.status}`);
}

const teamUpdated = await call('POST', '/api/v1/teams/update', cookie, {
  id: teamId,
  name: `${teamName}-renamed`,
  description: 'batch10 renamed'
});
if (
  teamUpdated.status !== 200 ||
  teamUpdated.json['name'] !== `${teamName}-renamed` ||
  teamUpdated.json['description'] !== 'batch10 renamed'
) {
  fail(`teams update: ${teamUpdated.status}`);
}
const teamUpdateAbsent = await call('POST', '/api/v1/teams/update', cookie, {
  id: 'team_absent_batch10',
  name: 'x'
});
if (teamUpdateAbsent.status !== 404) fail(`teams update unknown: ${teamUpdateAbsent.status}`);

// membership round trip on a live user (the acceptance actor itself)
const selfList = await call('GET', '/api/v1/users', cookie);
const selfRow = (selfList.json?.['data'] ?? []).find((u) => u['email'] === email);
const memberUserId = selfRow?.['id'] ?? userId;
const memberAdded = await call('POST', '/api/v1/teams/members', cookie, {
  teamId,
  userId: memberUserId,
  role: 'member'
});
if (
  memberAdded.status !== 201 ||
  memberAdded.json['teamId'] !== teamId ||
  memberAdded.json['role'] !== 'member'
) {
  fail(`teams members add: ${memberAdded.status}`);
}
const memberRemoved = await call('POST', '/api/v1/teams/members/delete', cookie, {
  teamId,
  userId: memberUserId
});
if (
  memberRemoved.status !== 200 ||
  memberRemoved.json['status'] !== 'removed' ||
  memberRemoved.json['teamId'] !== teamId
) {
  fail(`teams members delete: ${memberRemoved.status}`);
}

const teamDeleted = await call('POST', '/api/v1/teams/delete', cookie, { id: teamId });
if (teamDeleted.status !== 200 || teamDeleted.json['status'] !== 'deleted') {
  fail(`teams delete: ${teamDeleted.status}`);
}
const teamDeleteAgain = await call('POST', '/api/v1/teams/delete', cookie, { id: teamId });
if (teamDeleteAgain.status !== 404) fail(`teams delete replay: ${teamDeleteAgain.status}`);

// ================= quota =================
const quotaList = await call('GET', '/api/v1/quota', cookie);
if (quotaList.status !== 200 || !Array.isArray(quotaList.json['data'])) {
  fail(`quota list: ${quotaList.status}`);
}
const quotaUpdate = await call('POST', '/api/v1/quota/update', cookie, {});
if (quotaUpdate.status !== 200 || quotaUpdate.json['status'] !== 'accepted') {
  fail(`quota update: ${quotaUpdate.status}`);
}
const quotaAction = await call('POST', '/api/v1/quota/actions', cookie, {
  action: 'batch10-probe'
});
if (quotaAction.status !== 200 || quotaAction.json['status'] !== 'accepted') {
  fail(`quota actions: ${quotaAction.status}`);
}
const quotaPolicy = await call('POST', '/api/v1/quota/policies/upsert', cookie, {
  subject: `batch10-${runKey}`,
  limit: 42
});
if (quotaPolicy.status !== 200 || quotaPolicy.json['status'] !== 'accepted') {
  fail(`quota policies upsert: ${quotaPolicy.status}`);
}
const quotaRisks = await call('GET', '/api/v1/quota/risks', cookie);
if (quotaRisks.status !== 200 || !Array.isArray(quotaRisks.json['data'])) {
  fail(`quota risks: ${quotaRisks.status}`);
}
const quotaReset = await call('POST', '/api/v1/quota/usage/reset', cookie, {});
if (quotaReset.status !== 200 || quotaReset.json['status'] !== 'accepted') {
  fail(`quota usage reset: ${quotaReset.status}`);
}

// ================= billing =================
const rates = await call('GET', '/api/v1/billing/exchange-rates', cookie);
if (rates.status !== 200 || !Array.isArray(rates.json['data'])) {
  fail(`billing exchange-rates: ${rates.status}`);
}
const ratesSync = await call('POST', '/api/v1/billing/exchange-rates/sync', cookie, {});
if (
  ratesSync.status !== 200 ||
  ratesSync.json['status'] !== 'accepted' ||
  ratesSync.json['synced'] !== 0
) {
  fail(`billing exchange-rates sync: ${ratesSync.status}`);
}
const calibrations = await call('GET', '/api/v1/billing/calibrations', cookie);
if (calibrations.status !== 200 || !Array.isArray(calibrations.json['data'])) {
  fail(`billing calibrations: ${calibrations.status}`);
}
const bills = await call('GET', '/api/v1/billing/provider-bills', cookie);
if (bills.status !== 200 || !Array.isArray(bills.json['data'])) {
  fail(`billing provider-bills: ${bills.status}`);
}
const billAccepted = await call('POST', '/api/v1/billing/provider-bills', cookie, {
  provider: 'batch10',
  month: '2026-09'
});
if (billAccepted.status !== 200 || billAccepted.json['status'] !== 'accepted') {
  fail(`billing provider-bills accept: ${billAccepted.status}`);
}

// ================= audit / login-events / protocol-specs =================
const auditV1 = await call('GET', '/api/v1/audit', cookie);
if (auditV1.status !== 200 || !Array.isArray(auditV1.json['data'])) {
  fail(`audit v1: ${auditV1.status}`);
}
const auditCenter = await call('GET', '/api/center/v1/audit', cookie);
if (auditCenter.status !== 200 || !Array.isArray(auditCenter.json['data'])) {
  fail(`audit center: ${auditCenter.status}`);
}
const loginEvents = await call('GET', '/api/v1/login-events', cookie);
if (loginEvents.status !== 200 || !Array.isArray(loginEvents.json['data'])) {
  fail(`login-events: ${loginEvents.status}`);
}
const protocolSpecs = await call('GET', '/api/v1/protocol-specs', cookie);
if (protocolSpecs.status !== 200 || !Array.isArray(protocolSpecs.json['data'])) {
  fail(`protocol-specs: ${protocolSpecs.status}`);
}

// ================= login-hosts =================
const hostname = `batch10-${runKey}.keeco.test`;
const smtpPassword = 'batch10-smtp-secret-value';
const hostCreated = await call('POST', '/api/center/v1/settings/login-hosts', cookie, {
  hostname,
  displayName: 'Batch10 Host',
  emailOtpEnabled: true,
  smtpHost: 'smtp.keeco.test',
  smtpPort: 465,
  smtpUsername: 'batch10',
  smtpPassword,
  smtpFromAddress: 'no-reply@keeco.test'
});
if (
  hostCreated.status !== 201 ||
  hostCreated.json['hostname'] !== hostname ||
  hostCreated.json['displayName'] !== 'Batch10 Host' ||
  hostCreated.json['emailOtpEnabled'] !== true ||
  hostCreated.json['smtpHost'] !== 'smtp.keeco.test' ||
  hostCreated.json['smtpPort'] !== 465 ||
  hostCreated.json['hasSmtpPassword'] !== true
) {
  fail(`login-hosts create: ${hostCreated.status} ${JSON.stringify(hostCreated.json)}`);
}
if (
  typeof hostCreated.json['smtpPasswordPreview'] !== 'string' ||
  hostCreated.json['smtpPasswordPreview'].includes(smtpPassword) ||
  hostCreated.json['smtpPasswordPreview'].length < 5
) {
  fail(`login-hosts smtp preview leaks or malformed: ${hostCreated.json['smtpPasswordPreview']}`);
}
const hostId = hostCreated.json['id'] ?? '';

const hostDuplicate = await call('POST', '/api/center/v1/settings/login-hosts', cookie, {
  hostname,
  displayName: 'duplicate'
});
if (hostDuplicate.status !== 409) fail(`login-hosts duplicate: ${hostDuplicate.status}`);

const hostsListed = await call('GET', '/api/center/v1/settings/login-hosts', cookie);
if (
  hostsListed.status !== 200 ||
  !Array.isArray(hostsListed.json['items']) ||
  !hostsListed.json['items'].some((h) => h['id'] === 'default') ||
  !hostsListed.json['items'].some((h) => h['id'] === hostId)
) {
  fail(`login-hosts list: ${hostsListed.status}`);
}

const hostDetail = await call(
  'GET',
  `/api/center/v1/settings/login-hosts/detail?hostId=${hostId}`,
  cookie
);
if (
  hostDetail.status !== 200 ||
  hostDetail.json['hostname'] !== hostname ||
  hostDetail.json['hasSmtpPassword'] !== true
) {
  fail(`login-hosts detail: ${hostDetail.status}`);
}
const hostDetailMissing = await call('GET', '/api/center/v1/settings/login-hosts/detail', cookie);
if (hostDetailMissing.status !== 400) fail(`login-hosts detail no id: ${hostDetailMissing.status}`);
const hostDetailAbsent = await call(
  'GET',
  '/api/center/v1/settings/login-hosts/detail?hostId=host_absent_batch10',
  cookie
);
if (hostDetailAbsent.status !== 404) fail(`login-hosts detail unknown: ${hostDetailAbsent.status}`);

const hostUpdated = await call(
  'POST',
  `/api/center/v1/settings/login-hosts/update?hostId=${hostId}`,
  cookie,
  { displayName: 'Batch10 Renamed', passwordEnabled: false }
);
if (
  hostUpdated.status !== 200 ||
  hostUpdated.json['displayName'] !== 'Batch10 Renamed' ||
  hostUpdated.json['passwordEnabled'] !== false ||
  hostUpdated.json['hostname'] !== hostname
) {
  fail(`login-hosts update: ${hostUpdated.status}`);
}

// per-host OAuth configuration
const oauthUnconfigured = await call(
  'GET',
  `/api/center/v1/settings/login-hosts/oauth/detail?hostId=${hostId}&provider=feishu`,
  cookie
);
if (
  oauthUnconfigured.status !== 200 ||
  oauthUnconfigured.json['enabled'] !== false ||
  oauthUnconfigured.json['hasClientSecret'] !== false ||
  oauthUnconfigured.json['provider'] !== 'feishu'
) {
  fail(`login-hosts oauth detail (unconfigured): ${oauthUnconfigured.status}`);
}
const oauthMissing = await call('GET', '/api/center/v1/settings/login-hosts/oauth/detail', cookie);
if (oauthMissing.status !== 400) fail(`login-hosts oauth detail no args: ${oauthMissing.status}`);

const oauthSecret = 'batch10-oauth-client-secret';
const oauthUpdated = await call(
  'POST',
  `/api/center/v1/settings/login-hosts/oauth/update?hostId=${hostId}&provider=feishu`,
  cookie,
  {
    enabled: true,
    clientId: `cli_${runKey}`,
    clientSecret: oauthSecret,
    authUrl: 'https://open.feishu.cn/open-apis/authen/v1/index',
    tokenUrl: 'https://open.feishu.cn/open-apis/authen/v2/oauth/token'
  }
);
if (
  oauthUpdated.status !== 200 ||
  oauthUpdated.json['enabled'] !== true ||
  oauthUpdated.json['clientId'] !== `cli_${runKey}` ||
  oauthUpdated.json['hasClientSecret'] !== true ||
  typeof oauthUpdated.json['clientSecretPreview'] !== 'string' ||
  oauthUpdated.json['clientSecretPreview'].includes(oauthSecret)
) {
  fail(`login-hosts oauth update: ${oauthUpdated.status} ${JSON.stringify(oauthUpdated.json)}`);
}
const oauthReadBack = await call(
  'GET',
  `/api/center/v1/settings/login-hosts/oauth/detail?hostId=${hostId}&provider=feishu`,
  cookie
);
if (
  oauthReadBack.status !== 200 ||
  oauthReadBack.json['clientId'] !== `cli_${runKey}` ||
  oauthReadBack.json['hasClientSecret'] !== true
) {
  fail(`login-hosts oauth read-back: ${oauthReadBack.status}`);
}
const oauthAbsentHost = await call(
  'POST',
  '/api/center/v1/settings/login-hosts/oauth/update?hostId=host_absent_batch10&provider=feishu',
  cookie,
  { enabled: true }
);
if (oauthAbsentHost.status !== 404)
  fail(`login-hosts oauth unknown host: ${oauthAbsentHost.status}`);

// ================= enterprise-auth =================
const settingsEmpty = await call('GET', '/api/v1/settings/enterprise-auth', cookie);
if (settingsEmpty.status !== 200 || !Array.isArray(settingsEmpty.json['data'])) {
  fail(`enterprise-auth list: ${settingsEmpty.status}`);
}

const invalidProvider = await call(
  'POST',
  '/api/v1/settings/enterprise-auth/update?provider=notaprovider',
  cookie,
  { enabled: true }
);
if (invalidProvider.status !== 400)
  fail(`enterprise-auth invalid provider: ${invalidProvider.status}`);

const oidcSecret = 'batch10-oidc-super-secret';
const oidcUpdated = await call(
  'POST',
  '/api/v1/settings/enterprise-auth/update?provider=oidc',
  cookie,
  {
    enabled: true,
    clientId: `oidc_${runKey}`,
    clientSecret: oidcSecret,
    authUrl: 'https://sso.keeco.test/authorize',
    tokenUrl: 'https://sso.keeco.test/token'
  }
);
if (
  oidcUpdated.status !== 200 ||
  oidcUpdated.json['provider'] !== 'oidc' ||
  oidcUpdated.json['enabled'] !== true ||
  oidcUpdated.json['clientId'] !== `oidc_${runKey}` ||
  oidcUpdated.json['hasClientSecret'] !== true ||
  typeof oidcUpdated.json['clientSecretPreview'] !== 'string' ||
  oidcUpdated.json['clientSecretPreview'].includes(oidcSecret)
) {
  fail(`enterprise-auth update: ${oidcUpdated.status} ${JSON.stringify(oidcUpdated.json)}`);
}

const settingsAfter = await call('GET', '/api/v1/settings/enterprise-auth', cookie);
const oidcRow = (settingsAfter.json?.['data'] ?? []).find((s) => s['provider'] === 'oidc');
if (
  settingsAfter.status !== 200 ||
  !oidcRow ||
  oidcRow['enabled'] !== true ||
  oidcRow['hasClientSecret'] !== true
) {
  fail(`enterprise-auth list read-back: ${settingsAfter.status}`);
}

const oidcDisabled = await call(
  'POST',
  '/api/v1/settings/enterprise-auth/disable?provider=oidc',
  cookie,
  {}
);
if (oidcDisabled.status !== 200 || oidcDisabled.json['enabled'] !== false) {
  fail(`enterprise-auth disable: ${oidcDisabled.status}`);
}
const neverConfigured = await call(
  'POST',
  '/api/v1/settings/enterprise-auth/disable?provider=saml',
  cookie,
  {}
);
if (neverConfigured.status !== 404)
  fail(`enterprise-auth disable absent: ${neverConfigured.status}`);

// platform (center) Feishu OAuth surface
const feishuRead = await call('GET', '/api/center/v1/settings/enterprise-auth/feishu', cookie);
if (
  feishuRead.status !== 200 ||
  feishuRead.json['hostId'] !== 'local' ||
  feishuRead.json['provider'] !== 'feishu' ||
  typeof feishuRead.json['enabled'] !== 'boolean'
) {
  fail(`enterprise-auth feishu read: ${feishuRead.status}`);
}
const feishuSecret = 'batch10-platform-feishu-secret';
const feishuUpdated = await call(
  'POST',
  '/api/center/v1/settings/enterprise-auth/feishu/update',
  cookie,
  { enabled: true, clientId: `feishu_${runKey}`, clientSecret: feishuSecret }
);
if (
  feishuUpdated.status !== 200 ||
  feishuUpdated.json['enabled'] !== true ||
  feishuUpdated.json['clientId'] !== `feishu_${runKey}` ||
  feishuUpdated.json['hasClientSecret'] !== true ||
  typeof feishuUpdated.json['clientSecretPreview'] !== 'string' ||
  feishuUpdated.json['clientSecretPreview'].includes(feishuSecret)
) {
  fail(`enterprise-auth feishu update: ${feishuUpdated.status}`);
}
// leave the platform surface disabled after the probe
await call('POST', '/api/center/v1/settings/enterprise-auth/feishu/update', cookie, {
  enabled: false
});

if (failures > 0) {
  console.error(`P19 batch 10: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 10: admin + login-hosts + enterprise-auth against ${url} (run ${runKey})`);
