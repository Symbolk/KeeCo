import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 14 — five self-service surfaces over the assembled
// stack:
//
//  1. self-gateway: API key lifecycle (create 201 with a one-time token,
//     list, revoke), the OpenAI-compatible model list, a REAL inference call
//     through the dispatch client against a locally spun mock provider, and
//     the honest 503s for the uncomposed protocol/history reads.
//  2. service-accounts: create account, create governed key (201 + token),
//     rotate (201 + new token, overlap capped), revoke key, update account —
//     the legacy problem envelopes.
//  3. agent-attachments: multipart upload of a text file, metadata detail
//     with sha256 digests, the text window, download round trip, parse retry
//     on the textual attachment, honest 404s for unknown ids.
//  4. branding: manage profile read, full profile update, raw asset upsert
//     + metadata + delete (204).
//  5. conversion-jobs: create (201) → list → detail → cancel; experience
//     preview answers the honest 404 for an unknown matter.
//
// Exit 0 = every assertion held. Idempotent: unique run keys, teardown at
// the end (revoked keys, cancelled job, deleted asset rows are the documented
// terminal states).
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch14-gateway-accounts.mjs \
//       --url http://127.0.0.1:4312 --email p19-batch8@keeco.local

import { Buffer } from 'node:buffer';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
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

// ================= self-gateway: API keys =================
const keyName = `batch14-key-${runKey}`;
const keyCreated = await call('POST', '/api/self/v1/gateway/api-keys', cookie, {
  name: keyName
});
if (
  keyCreated.status !== 201 ||
  !keyCreated.json['id'] ||
  keyCreated.json['name'] !== keyName ||
  typeof keyCreated.json['token'] !== 'string' ||
  keyCreated.json['token'].length < 20
) {
  fail(`gateway key create: ${keyCreated.status}`);
}
const keyId = keyCreated.json['id'] ?? '';

const keysListed = await call('GET', '/api/self/v1/gateway/api-keys', cookie);
const keyRow = (keysListed.json?.['data'] ?? []).find((k) => k['id'] === keyId);
if (keysListed.status !== 200 || !keyRow || keyRow['name'] !== keyName) {
  fail(`gateway key list: ${keysListed.status}`);
}
if (JSON.stringify(keyRow ?? {}).includes(keyCreated.json['token'] ?? '<none>')) {
  fail('gateway key list leaks the full token');
}
const keyNoName = await call('POST', '/api/self/v1/gateway/api-keys', cookie, { name: '' });
if (keyNoName.status !== 400) fail(`gateway key create no name: ${keyNoName.status}`);

// ================= self-gateway: models + REAL inference =================
const mock = createServer((_req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: `batch14 mock reply ${runKey}` },
          finish_reason: 'stop'
        }
      ],
      usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 }
    })
  );
});
await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));
const mockBase = `http://127.0.0.1:${mock.address().port}`;

// A platform provider + model + enabled route so the dispatch client can
// resolve the identifier end to end against the mock.
const provider = await call('POST', '/api/v1/model-providers', cookie, {
  providerKey: `batch14-${runKey}`,
  name: `Batch14 Provider ${runKey}`,
  baseUrl: mockBase,
  apiKey: `sk-batch14-${runKey}`
});
if (provider.status !== 201) fail(`provider create: ${provider.status}`);
const providerId = provider.json['data']?.['id'] ?? '';
const model = await call('POST', '/api/v1/models', cookie, {
  providerId,
  modelId: `batch14/${runKey}`,
  upstreamModelId: `batch14-model-${runKey}`,
  name: { zh: `Batch14 Model ${runKey}` }
});
if (model.status !== 201) fail(`model create: ${model.status}`);
const modelId = model.json['data']?.['id'] ?? '';
const route = await call('POST', `/api/v1/models/routes?id=${modelId}`, cookie, {
  providerId,
  upstreamModelId: `batch14-model-${runKey}`
});
if (route.status !== 201) fail(`route create: ${route.status}`);

const gatewayModels = await call('GET', '/api/self/v1/gateway/models', cookie);
if (
  gatewayModels.status !== 200 ||
  gatewayModels.json['object'] !== 'list' ||
  !Array.isArray(gatewayModels.json['data'])
) {
  fail(`gateway models: ${gatewayModels.status}`);
}

const chat = await call('POST', '/api/self/v1/gateway/chat/completions', cookie, {
  model: `batch14/${runKey}`,
  messages: [{ role: 'user', content: 'batch14 inference probe' }]
});
if (
  chat.status !== 200 ||
  chat.json['object'] !== 'chat.completion' ||
  chat.json['choices']?.[0]?.['message']?.['content'] !== `batch14 mock reply ${runKey}` ||
  chat.json['usage']?.['total_tokens'] !== 18
) {
  fail(`gateway chat: ${chat.status} ${JSON.stringify(chat.json)}`);
}
const chatNoModel = await call('POST', '/api/self/v1/gateway/chat/completions', cookie, {
  messages: [{ role: 'user', content: 'x' }]
});
if (chatNoModel.status !== 400) fail(`gateway chat no model: ${chatNoModel.status}`);

// honest 503s: overview/protocol variants/history
for (const path of [
  '/api/self/v1/gateway',
  '/api/self/v1/gateway/anthropic/messages',
  '/api/self/v1/gateway/responses',
  '/api/self/v1/gateway/chat/completions'
]) {
  const unavailable = await call('GET', path, cookie);
  if (unavailable.status !== 503) fail(`gateway GET ${path}: ${unavailable.status}`);
}

// ================= service-accounts =================
const account = await call('POST', '/api/v1/service-accounts', cookie, {
  name: `batch14-account-${runKey}`,
  description: 'batch14 acceptance',
  scopes: ['agent.read']
});
if (account.status !== 201 || !account.json['id'] || account.json['status'] !== 'active') {
  fail(`service account create: ${account.status} ${JSON.stringify(account.json)}`);
}
const accountId = account.json['id'] ?? '';
const accountUpdated = await call(
  'POST',
  `/api/v1/service-accounts/update?id=${accountId}`,
  cookie,
  { name: `batch14-account-${runKey}`, description: 'batch14 renamed' }
);
if (accountUpdated.status !== 200 || accountUpdated.json['description'] !== 'batch14 renamed') {
  fail(`service account update: ${accountUpdated.status}`);
}
const governedKey = await call(
  'POST',
  `/api/v1/service-accounts/api-keys?id=${accountId}`,
  cookie,
  { name: `batch14-key-${runKey}`, purpose: 'coding_agent' }
);
if (
  governedKey.status !== 201 ||
  !governedKey.json['key']?.['id'] ||
  typeof governedKey.json['token'] !== 'string'
) {
  fail(`governed key create: ${governedKey.status}`);
}
const governedKeyId = governedKey.json['key']?.['id'] ?? '';
const rotated = await call(
  'POST',
  `/api/v1/service-accounts/api-keys/rotate?id=${governedKeyId}`,
  cookie,
  { overlapHours: 24, reason: 'batch14 rotation' }
);
if (
  rotated.status !== 201 ||
  !rotated.json['key']?.['id'] ||
  rotated.json['token'] === governedKey.json['token']
) {
  fail(`governed key rotate: ${rotated.status}`);
}
const rotateTooLong = await call(
  'POST',
  `/api/v1/service-accounts/api-keys/rotate?id=${governedKeyId}`,
  cookie,
  { overlapHours: 800 }
);
if (rotateTooLong.status !== 400) fail(`rotate overlap cap: ${rotateTooLong.status}`);
const revokedKey = await call(
  'POST',
  `/api/v1/service-accounts/api-keys/delete?id=${governedKeyId}`,
  cookie,
  {}
);
if (revokedKey.status !== 200 || revokedKey.json['status'] !== 'revoked') {
  fail(`governed key revoke: ${revokedKey.status}`);
}
const governance = await call('GET', '/api/v1/service-accounts/governance', cookie);
if (
  governance.status !== 200 ||
  !Array.isArray(governance.json['overview']) ||
  !(governance.json['serviceAccounts'] ?? []).some((a) => a['id'] === accountId)
) {
  fail(`governance overview: ${governance.status}`);
}

// ================= agent-attachments =================
const attachmentBody = `batch14 attachment content ${runKey} — line two for the text window.`;
// Hand-rolled multipart body (FormData/Blob are not in the lint globals and
// the raw bytes are exactly what the server-side parser reconstructs).
const boundary = `----batch14${runKey}`;
const multipartBody = Buffer.concat([
  Buffer.from(
    `--${boundary}\r\ncontent-disposition: form-data; name="file"; filename="batch14-${runKey}.txt"\r\ncontent-type: text/plain\r\n\r\n`
  ),
  Buffer.from(attachmentBody, 'utf8'),
  Buffer.from(`\r\n--${boundary}--\r\n`)
]);
const uploadResponse = await httpFetch(`${url}/api/self/v1/agent-attachments`, {
  method: 'POST',
  headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
  body: multipartBody
});
const uploaded = await uploadResponse.json().catch(() => null);
if (
  uploadResponse.status !== 201 ||
  !uploaded?.['id'] ||
  uploaded['status'] !== 'ready' ||
  uploaded['sizeBytes'] !== Buffer.byteLength(attachmentBody) ||
  uploaded['contentDigest'] !==
    `sha256:${createHash('sha256').update(attachmentBody).digest('hex')}`
) {
  fail(`attachment upload: ${uploadResponse.status} ${JSON.stringify(uploaded)}`);
}
const attachmentId = uploaded?.['id'] ?? '';

const attachmentDetail = await call(
  'GET',
  `/api/self/v1/agent-attachments/detail?attachmentId=${attachmentId}`,
  cookie
);
if (
  attachmentDetail.status !== 200 ||
  attachmentDetail.json['id'] !== attachmentId ||
  attachmentDetail.json['status'] !== 'ready'
) {
  fail(`attachment detail: ${attachmentDetail.status}`);
}
const attachmentWindow = await call(
  'GET',
  `/api/self/v1/agent-attachments/text?attachmentId=${attachmentId}&offset=0&limit=10`,
  cookie
);
if (
  attachmentWindow.status !== 200 ||
  attachmentWindow.json['content'] !== attachmentBody.slice(0, 10) ||
  attachmentWindow.json['nextOffset'] !== 10
) {
  fail(`attachment text window: ${attachmentWindow.status}`);
}
const attachmentMissing = await call(
  'GET',
  '/api/self/v1/agent-attachments/detail?attachmentId=att_batch14_absent',
  cookie
);
if (attachmentMissing.status !== 404) fail(`attachment detail absent: ${attachmentMissing.status}`);
const parseRetry = await call(
  'POST',
  `/api/self/v1/agent-attachments/parse/retry?attachmentId=${attachmentId}`,
  cookie,
  {}
);
if (parseRetry.status !== 200 || parseRetry.json['status'] !== 'ready') {
  fail(`attachment parse retry: ${parseRetry.status}`);
}
const download = await httpFetch(
  `${url}/api/self/v1/agent-attachments/download?attachmentId=${attachmentId}`,
  { headers: { cookie } }
);
const downloadText = await download.text();
if (
  download.status !== 200 ||
  downloadText !== attachmentBody ||
  (download.headers.get('content-type') ?? '').startsWith('text/plain') === false
) {
  fail(`attachment download: ${download.status}`);
}

// ================= branding =================
const brandingRead = await call('GET', '/api/center/v1/branding', cookie);
if (brandingRead.status !== 200 || typeof brandingRead.json?.['companyName'] !== 'string') {
  throw new Error(`Cannot snapshot branding before acceptance: ${brandingRead.status}`);
}
const originalBranding = Object.fromEntries(
  Object.entries(brandingRead.json).filter(
    ([key]) => !['profileKey', 'revision', 'assets', 'updatedAt'].includes(key)
  )
);
let originalFavicon = null;
if (brandingRead.json['assets']?.['favicon']) {
  const response = await httpFetch(`${url}/api/public/v1/branding/assets?slot=favicon`, {
    headers: { cookie }
  });
  if (response.status !== 200) {
    throw new Error(`Cannot snapshot favicon before acceptance: ${response.status}`);
  }
  originalFavicon = {
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    bytes: Buffer.from(await response.arrayBuffer())
  };
}
let faviconTouched = false;
try {
  const brandingUpdate = await call('POST', '/api/center/v1/branding/update', cookie, {
    companyName: `Batch14 Co ${runKey}`,
    companyShortName: 'B14',
    productName: 'KeeCo',
    productShortName: 'KC',
    loginCardSubtitle: 'batch14',
    loginStoryLines: ['line1', 'line2'],
    adminTitle: 'Admin',
    appTitle: 'App',
    defaultLocale: 'zh-CN',
    themeColor: '#0a0a0a',
    copyrightText: 'batch14',
    supportEmail: 'support@keeco.test',
    supportUrl: 'https://keeco.test/support',
    privacyUrl: 'https://keeco.test/privacy',
    termsUrl: 'https://keeco.test/terms',
    icpNumber: ''
  });
  if (
    brandingUpdate.status !== 200 ||
    brandingUpdate.json['companyName'] !== `Batch14 Co ${runKey}`
  ) {
    fail(`branding update: ${brandingUpdate.status}`);
  }
  // 1x1 transparent PNG (the asset policy sniffs magic bytes: png/jpeg/webp).
  const assetBytes = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64'
  );
  faviconTouched = true;
  const assetUpsert = await httpFetch(`${url}/api/center/v1/branding/assets/upsert?slot=favicon`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'image/png' },
    body: assetBytes
  });
  const assetMeta = await assetUpsert.json().catch(() => null);
  if (
    assetUpsert.status !== 200 ||
    assetMeta?.['slot'] !== 'favicon' ||
    assetMeta?.['byteSize'] !== assetBytes.length
  ) {
    fail(`branding asset upsert: ${assetUpsert.status} ${JSON.stringify(assetMeta)}`);
  }
  const assetDelete = await call(
    'POST',
    '/api/center/v1/branding/assets/delete?slot=favicon',
    cookie,
    {}
  );
  if (assetDelete.status !== 204) fail(`branding asset delete: ${assetDelete.status}`);
} finally {
  // Restore shared branding even when a probe throws. Existing enterprise
  // favicons must survive the upsert/delete acceptance round trip as well.
  try {
    if (faviconTouched && originalFavicon) {
      const restored = await httpFetch(`${url}/api/center/v1/branding/assets/upsert?slot=favicon`, {
        method: 'POST',
        headers: { cookie, 'content-type': originalFavicon.contentType },
        body: originalFavicon.bytes
      });
      if (restored.status !== 200) fail(`branding favicon restore: ${restored.status}`);
    } else if (faviconTouched) {
      const restored = await call(
        'POST',
        '/api/center/v1/branding/assets/delete?slot=favicon',
        cookie,
        {}
      );
      if (restored.status !== 204) fail(`branding favicon cleanup: ${restored.status}`);
    }
  } finally {
    const restored = await call('POST', '/api/center/v1/branding/update', cookie, originalBranding);
    if (restored.status !== 200) fail(`branding profile restore: ${restored.status}`);
  }
}

// ================= conversion-jobs =================
const job = await call('POST', '/api/self/v1/conversion-jobs', cookie, {
  targetKind: 'skill',
  prompt: `batch14 conversion ${runKey}`
});
if (job.status !== 201 || !job.json['id'] || job.json['targetKind'] !== 'skill') {
  fail(`conversion create: ${job.status} ${JSON.stringify(job.json)}`);
}
const jobId = job.json['id'] ?? '';
const jobInvalid = await call('POST', '/api/self/v1/conversion-jobs', cookie, {
  targetKind: 'not-a-kind',
  prompt: 'x'
});
if (jobInvalid.status !== 400) fail(`conversion invalid kind: ${jobInvalid.status}`);

const jobsListed = await call('GET', '/api/self/v1/conversion-jobs', cookie);
if (!(jobsListed.json?.['data'] ?? []).some((j) => j['id'] === jobId)) {
  fail('conversion list does not contain the created job');
}
const jobDetail = await call('GET', `/api/self/v1/conversion-jobs/detail?id=${jobId}`, cookie);
if (jobDetail.status !== 200 || jobDetail.json['id'] !== jobId) {
  fail(`conversion detail: ${jobDetail.status}`);
}
const jobCancelled = await call('POST', '/api/self/v1/conversion-jobs/cancel', cookie, {
  id: jobId
});
// The in-process worker may reach its honest terminal state (the native draft
// generator is not composed → 'failed') before the cancel lands; cancelling a
// terminal job returns it unchanged. Both terminal outcomes prove the route.
if (
  jobCancelled.status !== 200 ||
  jobCancelled.json['id'] !== jobId ||
  !['cancelled', 'failed', 'completed'].includes(jobCancelled.json['status'])
) {
  fail(`conversion cancel: ${jobCancelled.status} ${JSON.stringify(jobCancelled.json)}`);
}
const experience = await call(
  'GET',
  `/api/self/v1/conversion-jobs/experience?matterId=matter_batch14_absent`,
  cookie
);
if (experience.status !== 404) fail(`conversion experience absent: ${experience.status}`);

// ================= cleanup =================
await call('POST', `/api/v1/models/delete?id=${modelId}`, cookie, {});
await call('POST', `/api/v1/model-providers/delete?id=${providerId}`, cookie, {});
await call('POST', '/api/self/v1/gateway/api-keys/delete', cookie, { id: keyId });
mock.close();

if (failures > 0) {
  console.error(`P19 batch 14: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  `P19 batch 14: self-gateway + service-accounts + attachments + branding + conversion against ${url} (run ${runKey})`
);
