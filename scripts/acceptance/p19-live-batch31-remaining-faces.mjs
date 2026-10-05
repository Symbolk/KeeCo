// P19 acceptance batch 31 — the last 26 implemented-unverified endpoints,
// exercised live over the assembled stack with a real admin session:
//
//   auth (active bind / change-password negatives), feishu bot-link 503,
//   asr settings + preference round trip, asr-stream websocket handshake
//   (404 plain GET / 1002 wrong subprotocol / 101 with tlaic.asr-stream.v1),
//   rum ingress (202 valid / 400 invalid), core-memory + collaboration-memory
//   real writes, notifications read/update 404, plugin listings, agent
//   installation configuration boundaries, automation detail 404, build
//   diagnostics 503, model-specs mirror, runtime-package-image 503 family,
//   tags create/update/delete round trip, users/roles echo.
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch31-remaining-faces.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local

import { request as httpRequest } from 'node:http';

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
const check = (condition, message) => {
  if (!condition) fail(message);
};

async function call(method, path, cookie, body) {
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined && method !== 'GET' ? { 'content-type': 'application/json' } : {})
    },
    body: body !== undefined && method !== 'GET' ? JSON.stringify(body) : undefined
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

const me = await call('GET', '/api/center/v1/me', cookie);
const user = me.json?.['user'] ?? me.json;
const userId = user?.['id'];
const myRoles = Array.isArray(user?.['roles']) ? user['roles'] : [];
check(me.status === 200 && typeof userId === 'string' && userId !== '', `me: ${me.status}`);
if (failures > 0) process.exit(1);

// ---- auth: legacy two-step activation + change-password negatives ----
const active = await call('POST', '/api/v1/auth/active', cookie, { surface: 'app' });
check(
  active.status === 200 && active.json?.['activeSurface'] === 'app',
  `auth/active: ${active.status}`
);
check(typeof active.json?.['tenantId'] === 'string', 'auth/active tenantId missing');
const activeBad = await call('POST', '/api/v1/auth/active', cookie, { surface: 'bogus' });
check(activeBad.status === 401, `auth/active bogus surface: ${activeBad.status}`);

const changed = await call('POST', '/api/center/v1/auth/change-password', cookie, {
  currentPassword: 'definitely-wrong-password',
  newPassword: 'whatever-new-1'
});
// Legacy flat envelope: { error: <message string>, code: <legacy code> }.
check(changed.status === 400, `change-password wrong current: ${changed.status}`);
check(
  typeof changed.json?.['code'] === 'string' && typeof changed.json?.['error'] === 'string',
  `change-password error envelope: ${JSON.stringify(changed.json).slice(0, 160)}`
);
const changedInvalid = await call('POST', '/api/center/v1/auth/change-password', cookie, {});
check(changedInvalid.status === 400, `change-password invalid body: ${changedInvalid.status}`);
const changedAnonymous = await call('POST', '/api/center/v1/auth/change-password', '', {
  currentPassword: 'x',
  newPassword: 'y-123456'
});
check(changedAnonymous.status === 401, `change-password anonymous: ${changedAnonymous.status}`);

// ---- feishu bot-link: honest 503 (no channel plane composed) ----
const botLink = await call('GET', '/api/center/v1/integrations/feishu/bot-link', cookie);
check(
  botLink.status === 503 && botLink.json?.['error']?.['code'] === 'channel_bot_link_unavailable',
  `feishu bot-link: ${botLink.status} ${JSON.stringify(botLink.json).slice(0, 160)}`
);

// ---- asr settings + preference round trip ----
const asrSettings = await call('POST', '/api/center/v1/settings/asr/update', cookie, {
  enabled: true,
  provider: 'aliyun_dashscope',
  providerConfig: { apiKey: 'sk-p19-batch31-live' }
});
check(
  asrSettings.status === 200 &&
    asrSettings.json?.['enabled'] === true &&
    asrSettings.json?.['provider'] === 'aliyun_dashscope' &&
    typeof asrSettings.json?.['configured'] === 'boolean',
  `asr settings update: ${asrSettings.status} ${JSON.stringify(asrSettings.json).slice(0, 200)}`
);
const asrPref = await call('POST', '/api/self/v1/asr-preference/update', cookie, {
  mode: 'browser',
  provider: '',
  providerConfig: {}
});
check(
  asrPref.status === 200 && asrPref.json?.['mode'] === 'browser',
  `asr preference update: ${asrPref.status} ${JSON.stringify(asrPref.json).slice(0, 200)}`
);
const asrPrefRead = await call('GET', '/api/self/v1/asr-preference', cookie);
check(
  asrPrefRead.status === 200 && asrPrefRead.json?.['mode'] === 'browser',
  'asr preference readback'
);

// ---- asr-stream websocket handshake ----
const wsProbe = (extraHeaders) =>
  new Promise((resolve) => {
    const target = new URL(`${url}/api/self/v1/asr-stream`);
    const req = httpRequest({
      hostname: target.hostname,
      port: target.port,
      path: target.pathname,
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==',
        cookie,
        ...extraHeaders
      }
    });
    req.on('upgrade', (socket) => {
      socket.destroy();
      resolve('upgraded');
    });
    req.on('response', (res) => {
      res.resume();
      resolve(`http_${res.statusCode}`);
    });
    req.on('error', () => resolve('error'));
    req.end();
    const watchdog = globalThis.setTimeout(() => {
      req.destroy();
      resolve('timeout');
    }, 5000);
    req.on('close', () => globalThis.clearTimeout(watchdog));
  });
const plainGet = await call('GET', '/api/self/v1/asr-stream', cookie);
check(plainGet.status === 404, `asr-stream plain GET: ${plainGet.status}`);
const wrongSub = await wsProbe({ 'Sec-WebSocket-Protocol': 'bogus.v1' });
check(wrongSub === 'error', `asr-stream wrong subprotocol: ${wrongSub} (expected close)`);
const rightSub = await wsProbe({ 'Sec-WebSocket-Protocol': 'tlaic.asr-stream.v1' });
check(rightSub === 'upgraded', `asr-stream correct subprotocol: ${rightSub} (expected 101)`);

// ---- rum ingress (public) ----
const rum = await call('POST', '/api/public/v1/telemetry/rum', '', {
  app: 'app',
  release: '1.0.0',
  kind: 'web_vital',
  name: 'LCP',
  rating: 'good',
  value: 1200
});
check(rum.status === 202 && rum.json?.['status'] === 'accepted', `rum valid: ${rum.status}`);
const rumBad = await call('POST', '/api/public/v1/telemetry/rum', '', { nope: 1 });
check(
  rumBad.status === 400 && rumBad.json?.['error']?.['code'] === 'rum_payload_invalid',
  `rum invalid: ${rumBad.status}`
);

// ---- core-memory real write + readback ----
const coreMem = await call('GET', '/api/self/v1/core-memory', cookie);
check(
  coreMem.status === 200 &&
    typeof coreMem.json?.['user'] === 'object' &&
    Array.isArray(coreMem.json?.['teams']) &&
    typeof coreMem.json?.['tenant'] === 'object',
  `core-memory read: ${coreMem.status} ${JSON.stringify(coreMem.json).slice(0, 160)}`
);
const userRevision = coreMem.json?.['user']?.['revision'];
const coreUpdate = await call('POST', '/api/self/v1/core-memory/update', cookie, {
  section: 'text',
  text: 'P19 batch31 core memory live write',
  expectedRevision: typeof userRevision === 'number' ? userRevision : 0
});
check(
  coreUpdate.status === 200 && coreUpdate.json?.['text'] === 'P19 batch31 core memory live write',
  `core-memory update: ${coreUpdate.status} ${JSON.stringify(coreUpdate.json).slice(0, 200)}`
);
const coreReadback = await call('GET', '/api/self/v1/core-memory', cookie);
check(
  coreReadback.json?.['user']?.['text'] === 'P19 batch31 core memory live write',
  'core-memory readback text'
);

// ---- collaboration-memory over a real collaboration ----
const col = await call('POST', '/api/v1/collaborations', cookie, {
  kind: 'task',
  purpose: 'general',
  title: `p19-batch31-${Date.now().toString(36)}`,
  ownerId: userId
});
check(
  col.status === 201,
  `create collaboration: ${col.status} ${JSON.stringify(col.json).slice(0, 200)}`
);
const colId = col.json?.['collaboration']?.['id'] ?? col.json?.['id'];
if (typeof colId === 'string' && colId !== '') {
  const colMem = await call(
    'GET',
    `/api/self/v1/collaboration-memory?collaborationId=${colId}`,
    cookie
  );
  check(
    colMem.status === 200 &&
      colMem.json?.['collaborationId'] === colId &&
      Array.isArray(colMem.json?.['documents']),
    `collaboration-memory read: ${colMem.status} ${JSON.stringify(colMem.json).slice(0, 160)}`
  );
  const colUpdate = await call('POST', '/api/self/v1/collaboration-memory/update', cookie, {
    collaborationId: colId,
    entityType: 'collaboration',
    entityId: colId,
    section: 'text',
    text: 'P19 batch31 collaboration fact',
    expectedRevision: 0
  });
  check(
    colUpdate.status === 200 && colUpdate.json?.['text'] === 'P19 batch31 collaboration fact',
    `collaboration-memory update: ${colUpdate.status} ${JSON.stringify(colUpdate.json).slice(0, 200)}`
  );
  const colReadback = await call(
    'GET',
    `/api/self/v1/collaboration-memory?collaborationId=${colId}`,
    cookie
  );
  const texts = (colReadback.json?.['documents'] ?? []).map((d) => d?.['text']);
  check(
    texts.includes('P19 batch31 collaboration fact'),
    `collaboration-memory readback: ${JSON.stringify(texts).slice(0, 200)}`
  );
}

// ---- notifications read/update ----
const notif = await call('GET', '/api/self/v1/notifications', cookie);
check(
  notif.status === 200 && Array.isArray(notif.json?.['data']),
  `notifications list: ${notif.status}`
);
const notifRead = await call(
  'POST',
  '/api/self/v1/notifications/read/update?id=does_not_exist',
  cookie
);
check(
  notifRead.status === 404 && notifRead.json?.['error']?.['code'] === 'notification_not_found',
  `notifications read/update missing: ${notifRead.status} ${JSON.stringify(notifRead.json).slice(0, 160)}`
);

// ---- plugin listings ----
for (const path of ['/api/self/v1/plugins', '/api/v1/plugins']) {
  const plugins = await call('GET', path, cookie);
  check(
    (plugins.status === 200 && Array.isArray(plugins.json?.['data'])) ||
      (plugins.status === 503 &&
        plugins.json?.['error']?.['code'] === 'plugin_catalog_unavailable'),
    `plugins ${path}: ${plugins.status} ${JSON.stringify(plugins.json).slice(0, 160)}`
  );
}

// ---- agent installation configuration boundaries ----
const installConf = await call(
  'GET',
  '/api/v1/agent-installations/configuration?installationId=ins_p19_batch31_missing',
  cookie
);
check(
  installConf.status === 404 &&
    installConf.json?.['error']?.['code'] === 'agent_installation_not_found',
  `installation configuration missing: ${installConf.status} ${JSON.stringify(installConf.json).slice(0, 160)}`
);
const installUpsertBad = await call(
  'POST',
  '/api/v1/agent-installations/configuration/upsert?installationId=ins_p19_batch31_missing',
  cookie,
  { environmentId: 'production' }
);
check(
  installUpsertBad.status === 400 &&
    installUpsertBad.json?.['error']?.['code'] === 'agent_lifecycle_required_field_missing',
  `installation upsert malformed: ${installUpsertBad.status} ${JSON.stringify(installUpsertBad.json).slice(0, 160)}`
);

// ---- automation task detail: honest 404 boundary ----
const autoDetail = await call('GET', '/api/v1/automation-tasks/detail?id=task_p19_batch31', cookie);
check(
  autoDetail.status === 404 && autoDetail.json?.['error']?.['code'] === 'automation_task_not_found',
  `automation detail: ${autoDetail.status}`
);

// ---- build environment diagnostics: honest 503 ----
const diag = await call('POST', '/api/v1/build-environment/diagnostics', cookie, {});
check(
  diag.status === 503 &&
    diag.json?.['error']?.['code'] === 'build_environment_diagnostics_unavailable',
  `build diagnostics: ${diag.status}`
);

// ---- model-specs mirror (real rows) ----
const specs = await call('GET', '/api/v1/model-specs', cookie);
check(specs.status === 200 && Array.isArray(specs.json?.['data']), `model-specs: ${specs.status}`);
if (Array.isArray(specs.json?.['data'])) {
  for (const item of specs.json['data']) {
    check(
      typeof item?.['id'] === 'string' &&
        typeof item?.['displayName'] === 'string' &&
        typeof item?.['baseModelName'] === 'string' &&
        typeof item?.['vendor'] === 'string',
      `model-specs item shape: ${JSON.stringify(item)}`
    );
  }
}

// ---- runtime-package-images: resolver-absent 503 family ----
const inspection = await call('POST', '/api/v1/runtime-package-images/inspection', cookie, {
  imageReference: 'example.invalid/image:1'
});
check(
  inspection.status === 503 &&
    inspection.json?.['error']?.['code'] === 'runtime_package_image_unavailable',
  `image inspection: ${inspection.status} ${JSON.stringify(inspection.json).slice(0, 160)}`
);
const localCatalog = await call('GET', '/api/v1/runtime-package-images/local-catalog', cookie);
check(
  localCatalog.status === 503 &&
    localCatalog.json?.['error']?.['code'] === 'runtime_package_image_unavailable',
  `local catalog: ${localCatalog.status} ${JSON.stringify(localCatalog.json).slice(0, 160)}`
);
const localInspection = await call(
  'POST',
  '/api/v1/runtime-package-images/local-inspection',
  cookie,
  { imageReference: 'example.invalid/image:1' }
);
check(
  localInspection.status === 503 &&
    localInspection.json?.['error']?.['code'] === 'runtime_package_image_unavailable',
  `local inspection: ${localInspection.status} ${JSON.stringify(localInspection.json).slice(0, 160)}`
);
const archiveInspection = await call(
  'POST',
  '/api/v1/runtime-package-images/archive-inspection',
  cookie,
  {}
);
check(
  archiveInspection.status === 503 &&
    archiveInspection.json?.['error']?.['code'] === 'runtime_package_image_unavailable',
  `archive inspection: ${archiveInspection.status} ${JSON.stringify(archiveInspection.json).slice(0, 160)}`
);

// ---- tags real round trip ----
const tag = await call('POST', '/api/v1/tags', cookie, { label: 'p19-batch31' });
check(tag.status === 201 && typeof tag.json?.['id'] === 'string', `tag create: ${tag.status}`);
const tagId = tag.json?.['id'];
if (typeof tagId === 'string' && tagId !== '') {
  const tagUpdate = await call('POST', `/api/v1/tags/update?id=${tagId}`, cookie, {
    label: 'p19-batch31-renamed'
  });
  check(
    tagUpdate.status === 200 && tagUpdate.json?.['label'] === 'p19-batch31-renamed',
    `tag update: ${tagUpdate.status} ${JSON.stringify(tagUpdate.json).slice(0, 160)}`
  );
  const tagDelete = await call('POST', `/api/v1/tags/delete?id=${tagId}`, cookie);
  check(
    tagDelete.status === 200 &&
      tagDelete.json?.['id'] === tagId &&
      tagDelete.json?.['status'] === 'deleted',
    `tag delete: ${tagDelete.status}`
  );
}
const tagInvalid = await call('POST', '/api/v1/tags', cookie, { label: '' });
check(tagInvalid.status === 400, `tag create invalid: ${tagInvalid.status}`);

// ---- users/roles: self-edit guard + cross-user echo ----
// The legacy contract forbids editing your OWN roles (self-change guard);
// the positive path replaces another user's roles through the real
// transactor + audit write.
const rolesSelf = await call('POST', `/api/v1/users/roles/update?id=${userId}`, cookie, {
  roles: myRoles
});
check(
  rolesSelf.status === 403 && rolesSelf.json?.['code'] === 'forbidden',
  `users/roles self-edit guard: ${rolesSelf.status} ${JSON.stringify(rolesSelf.json).slice(0, 160)}`
);
const usersList = await call('GET', '/api/v1/users?limit=50', cookie);
const target = (usersList.json?.['data'] ?? []).find(
  (entry) =>
    entry?.['id'] !== userId && entry?.['status'] === 'active' && Array.isArray(entry?.['roles'])
);
check(Boolean(target), 'users/roles: no active cross-user target in the directory');
if (target) {
  const rolesEcho = await call('POST', `/api/v1/users/roles/update?id=${target['id']}`, cookie, {
    roles: target['roles']
  });
  check(
    rolesEcho.status === 200 &&
      rolesEcho.json?.['id'] === target['id'] &&
      JSON.stringify(rolesEcho.json?.['roles']) === JSON.stringify(target['roles']),
    `users/roles cross-user echo: ${rolesEcho.status} ${JSON.stringify(rolesEcho.json).slice(0, 200)}`
  );
}

if (failures > 0) {
  console.error(`batch 31: ${failures} failure(s)`);
  process.exit(1);
}
console.log('batch 31: all 26 remaining faces live-verified');
