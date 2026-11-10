import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 4 — the knowledge surface, used end to end over the
// assembled stack: create a base, read/update/list it, drive the chunk
// pipeline (add → query → update → delete), upload a real document through
// multipart, refresh its parse progress, retrieve through the embedded
// engine, read workflow usage, and delete the base. Both surfaces
// (tenant + self) are exercised where their scopes allow. Exit 0 = every
// assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch4-knowledge.mjs \
//       --url http://127.0.0.1:4312 --email market-root@keeco.local

import { randomUUID } from 'node:crypto';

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
const FormDataCtor = globalThis.FormData;
const FileCtor = globalThis.File;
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
      ...(body !== undefined && !(body instanceof FormDataCtor)
        ? { 'content-type': 'application/json' }
        : {}),
      ...headers
    },
    body:
      body instanceof FormDataCtor ? body : body !== undefined ? JSON.stringify(body) : undefined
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

// ---- base CRUD on the tenant surface
const name = `acc-kb-${runKey}`;
const created = await call('POST', '/api/v1/knowledge', cookie, {
  name,
  description: 'batch4 live acceptance',
  kind: 'vector',
  visibility: 'tenant'
});
if (created.status !== 201 || created.json['id'] === undefined) fail(`create: ${created.status}`);
const id = created.json['id'];

const fetched = await call('POST', `/api/v1/knowledge/get?id=${id}`, cookie, {});
if (fetched.status !== 200 || fetched.json['name'] !== name) fail(`get: ${fetched.status}`);

const updated = await call('POST', `/api/v1/knowledge/update?id=${id}`, cookie, {
  description: 'batch4 updated'
});
if (updated.status !== 200 || updated.json['description'] !== 'batch4 updated') {
  fail(`update: ${updated.status}`);
}

const listed = await call('POST', '/api/v1/knowledge/query', cookie, {});
if (listed.status !== 200 || !(listed.json['data'] ?? []).some((base) => base['id'] === id)) {
  fail(`query list: ${listed.status}`);
}

// ---- document upload (multipart), refresh, get, list, delete
const form = new FormDataCtor();
form.set('knowledgeBaseId', id);
form.set('name', `batch4-doc-${runKey}.txt`);
form.set(
  'file',
  new FileCtor([`batch4 document body ${runKey}`], `batch4-doc-${runKey}.txt`, {
    type: 'text/plain'
  })
);
const uploaded = await call('POST', '/api/v1/knowledge/documents', cookie, form);
if (uploaded.status !== 201 || uploaded.json['id'] === undefined) {
  fail(`document upload: ${uploaded.status} ${JSON.stringify(uploaded.json).slice(0, 200)}`);
}
const documentId = uploaded.json['id'];

const refreshed = await call(
  'POST',
  `/api/v1/knowledge/documents/refresh?id=${documentId}`,
  cookie,
  {}
);
if (refreshed.status !== 200 || refreshed.json['id'] !== documentId) {
  fail(`document refresh: ${refreshed.status}`);
}

const documentGet = await call(
  'POST',
  `/api/v1/knowledge/documents/get?id=${documentId}`,
  cookie,
  {}
);
if (documentGet.status !== 200 || documentGet.json['name'] !== `batch4-doc-${runKey}.txt`) {
  fail(`document get: ${documentGet.status}`);
}

const documentList = await call(
  'POST',
  `/api/v1/knowledge/documents/query?knowledgeBaseId=${id}`,
  cookie,
  {}
);
if (
  documentList.status !== 200 ||
  !(documentList.json['data'] ?? []).some((d) => d['id'] === documentId)
) {
  fail(`document query: ${documentList.status}`);
}

// ---- chunk pipeline (against the uploaded document)
const chunk = await call(
  'POST',
  `/api/v1/knowledge/chunks?knowledgeBaseId=${id}&documentId=${documentId}`,
  cookie,
  { content: `batch4 chunk ${runKey}` }
);
if (chunk.status !== 201 || typeof chunk.json['id'] !== 'string')
  fail(`chunk add: ${chunk.status}`);
const chunkId = chunk.json['id'];

const chunkList = await call(
  'POST',
  `/api/v1/knowledge/chunks/query?knowledgeBaseId=${id}&documentId=${documentId}`,
  cookie,
  {}
);
if (chunkList.status !== 200 || !(chunkList.json['data'] ?? []).some((c) => c['id'] === chunkId)) {
  fail(`chunk query: ${chunkList.status}`);
}

const chunkUpdated = await call(
  'POST',
  `/api/v1/knowledge/chunks/update?knowledgeBaseId=${id}&documentId=${documentId}&chunkId=${chunkId}`,
  cookie,
  { content: `batch4 chunk updated ${runKey}` }
);
if (chunkUpdated.status !== 200 || chunkUpdated.json['content']?.includes('updated') !== true) {
  fail(`chunk update: ${chunkUpdated.status}`);
}

const chunkDeleted = await call(
  'POST',
  `/api/v1/knowledge/chunks/delete?knowledgeBaseId=${id}&documentId=${documentId}&chunkId=${chunkId}`,
  cookie,
  {}
);
if (chunkDeleted.status !== 204) fail(`chunk delete: ${chunkDeleted.status}`);

// ---- retrieval + usage
const retrieval = await call(
  'POST',
  `/api/v1/knowledge/retrieval/query?knowledgeBaseId=${id}`,
  cookie,
  { query: 'batch4', topK: 4 }
);
if (retrieval.status !== 200 || !Array.isArray(retrieval.json['data'])) {
  fail(`retrieval: ${retrieval.status} ${JSON.stringify(retrieval.json).slice(0, 200)}`);
}

const usage = await call(
  'POST',
  `/api/v1/knowledge/workflow-usage?knowledgeBaseId=${id}`,
  cookie,
  {}
);
if (usage.status !== 200 || !Array.isArray(usage.json['data']))
  fail(`workflow-usage: ${usage.status}`);

// ---- self surface (list + create-private round trip)
const selfList = await call('POST', '/api/self/v1/knowledge/query', cookie, {});
if (selfList.status !== 200 || !Array.isArray(selfList.json['data']))
  fail(`self query: ${selfList.status}`);
const selfCreated = await call('POST', '/api/self/v1/knowledge', cookie, {
  name: `acc-self-${runKey}`,
  description: 'batch4 self',
  kind: 'vector',
  visibility: 'private'
});
if (selfCreated.status !== 201) fail(`self create: ${selfCreated.status}`);
else {
  const selfId = selfCreated.json['id'];
  const selfRemoved = await call('POST', `/api/self/v1/knowledge/delete?id=${selfId}`, cookie, {});
  if (selfRemoved.status !== 204) fail(`self delete: ${selfRemoved.status}`);
}

// ---- cleanup the tenant base
const removed = await call('POST', `/api/v1/knowledge/delete?id=${id}`, cookie, {});
if (removed.status !== 204) fail(`delete: ${removed.status}`);

if (failures > 0) {
  console.error(`P19 batch 4: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 4: knowledge surface verified against ${url} (run ${runKey})`);
