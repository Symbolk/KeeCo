import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 7 — the skill surface, used end to end over the
// assembled stack (unified /api/v1 convention): create a skill, read it
// back on both the unified path and the legacy self alias, publish a v1
// revision with an inline instruction template, read and revoke it,
// upload a content-addressed asset and read its metadata, round-trip the
// private draft, archive the skill. Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch7-skill.mjs \
//       --url http://127.0.0.1:4312 --email market-root@keeco.local

import { createHash, randomUUID } from 'node:crypto';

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
const runKey = randomUUID().slice(0, 8);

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
      ...(body !== undefined && typeof body === 'string'
        ? { 'content-type': headers['content-type'] ?? 'text/markdown' }
        : body !== undefined
          ? { 'content-type': 'application/json' }
          : {}),
      ...headers
    },
    body: typeof body === 'string' ? body : body !== undefined ? JSON.stringify(body) : undefined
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

// ---- create + read on unified path and legacy alias
const key = `acc-skill-${runKey}`;
const created = await call('POST', '/api/v1/skill', cookie, {
  key,
  name: 'Batch7 Skill',
  description: 'live acceptance'
});
if (created.status !== 201 || !created.json['id']) fail(`create: ${created.status}`);
const skillId = created.json['id'];

const detail = await call('GET', `/api/v1/skill/detail?id=${skillId}`, cookie);
if (detail.status !== 200 || detail.json['key'] !== key) fail(`detail: ${detail.status}`);

const alias = await call('GET', `/api/self/v1/skill/detail?id=${skillId}`, cookie);
if (alias.status !== 200 || alias.json['id'] !== skillId) fail(`self alias: ${alias.status}`);

const list = await call('GET', '/api/v1/skill', cookie);
if (list.status !== 200 || !(list.json['data'] ?? []).some((s) => s['id'] === skillId)) {
  fail(`list: ${list.status}`);
}

// ---- revision publish + read + revoke
const revision = await call('POST', `/api/v1/skill/revisions?id=${skillId}`, cookie, {
  manifest: {
    instructionTemplate: 'Batch7 acceptance instruction.',
    inputSchemaDigest: `sha256:${'b'.repeat(64)}`,
    outputSchemaDigest: `sha256:${'c'.repeat(64)}`,
    operations: ['acc-op'],
    pluginKeys: []
  }
});
if (revision.status !== 201 || !revision.json['id']) fail(`revision: ${revision.status}`);
const revisionId = revision.json['id'];

const revisionDetail = await call('GET', `/api/v1/skill/revisions/detail?id=${revisionId}`, cookie);
if (revisionDetail.status !== 200 || revisionDetail.json['revisionNumber'] !== 1) {
  fail(`revision detail: ${revisionDetail.status}`);
}

const revocation = await call(
  'POST',
  `/api/v1/skill/revisions/revocations?id=${revisionId}`,
  cookie,
  { reasonCode: 'batch7-acceptance' }
);
if (revocation.status !== 201 || revocation.json['reasonCode'] !== 'batch7-acceptance') {
  fail(`revocation: ${revocation.status}`);
}

// ---- asset upload + read
const assetContent = '# batch7 skill asset';
const asset = await call('POST', '/api/v1/skill/assets', cookie, assetContent, {
  'content-type': 'text/markdown'
});
if (asset.status !== 201 || !String(asset.json['contentDigest'] ?? '').startsWith('sha256:')) {
  fail(`asset upload: ${asset.status}`);
}
const assetDigest = asset.json['contentDigest'];
const expectedDigest = `sha256:${createHash('sha256').update(assetContent, 'utf8').digest('hex')}`;
if (assetDigest !== expectedDigest) fail('asset: digest mismatch');

const assetRead = await call('GET', `/api/v1/skill/assets/detail?digest=${assetDigest}`, cookie);
if (assetRead.status !== 200) fail(`asset read: ${assetRead.status}`);

// ---- draft round trip
const draft = await call('POST', '/api/v1/skill/draft', cookie, {
  skillId,
  sourceRef: `experience:batch7-${runKey}`,
  sourceDigest: `sha256:${'d'.repeat(64)}`,
  content: 'batch7 draft content'
});
if (draft.status !== 200 || draft.json['content'] !== 'batch7 draft content') {
  fail(`draft put: ${draft.status}`);
}
const draftGet = await call('GET', `/api/self/v1/skill/draft?skillId=${skillId}`, cookie);
if (draftGet.status !== 200 || draftGet.json['content'] !== 'batch7 draft content') {
  fail(`draft get (self alias): ${draftGet.status}`);
}

// ---- archive
const removed = await call('POST', `/api/v1/skill/delete?id=${skillId}`, cookie);
if (removed.status !== 204) fail(`delete: ${removed.status}`);
const archived = await call('GET', `/api/v1/skill/detail?id=${skillId}`, cookie);
if (archived.status !== 200 || archived.json['status'] !== 'archived') {
  fail(`archive status: ${archived.status}`);
}

if (failures > 0) {
  console.error(`P19 batch 7: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 7: skill surface verified against ${url} (run ${runKey})`);
