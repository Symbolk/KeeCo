import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 15 — the knowledge SELF-surface aliases, used end to
// end over the assembled stack. Batch 4 proved the unified /api/v1 handlers;
// this batch proves the legacy /api/self/v1/knowledge/* path mapping drives
// the same handlers for a private (self-owned) base: get/update, document
// upload (multipart) → refresh → get → query → delete, chunk add → query →
// update → delete, retrieval query, and workflow usage. Exit 0 = every
// assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch15-knowledge-self.mjs \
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
const FormDataCtor = globalThis.FormData;
const FileCtor = globalThis.File;
const runKey = randomUUID().slice(0, 8);

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};

async function call(method, path, cookie, body) {
  const isForm = typeof FormDataCtor === 'function' && body instanceof FormDataCtor;
  const response = await httpFetch(`${url}${path}`, {
    method,
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body !== undefined && !isForm ? { 'content-type': 'application/json' } : {})
    },
    body: body === undefined ? undefined : isForm ? body : JSON.stringify(body)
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

// ---- setup: a private self-owned base (self create/delete verified in
// batch 4; used here as the fixture owner scope)
const name = `batch15-kb-${runKey}`;
const created = await call('POST', '/api/self/v1/knowledge', cookie, {
  name,
  description: 'batch15 live acceptance',
  kind: 'vector',
  visibility: 'private'
});
if (created.status !== 201 || created.json['id'] === undefined) {
  fail(`self create (setup): ${created.status}`);
}
const id = created.json['id'];

// ---- get / update through the self aliases
const fetched = await call('POST', `/api/self/v1/knowledge/get?id=${id}`, cookie, {});
if (fetched.status !== 200 || fetched.json['name'] !== name) fail(`self get: ${fetched.status}`);

const updated = await call('POST', `/api/self/v1/knowledge/update?id=${id}`, cookie, {
  description: 'batch15 updated'
});
if (updated.status !== 200 || updated.json['description'] !== 'batch15 updated') {
  fail(`self update: ${updated.status}`);
}

// ---- document pipeline through the self aliases
const form = new FormDataCtor();
form.set('knowledgeBaseId', id);
form.set('name', `batch15-doc-${runKey}.txt`);
form.set(
  'file',
  new FileCtor([`batch15 document body ${runKey}`], `batch15-doc-${runKey}.txt`, {
    type: 'text/plain'
  })
);
const uploaded = await call('POST', '/api/self/v1/knowledge/documents', cookie, form);
if (uploaded.status !== 201 || uploaded.json?.['id'] === undefined) {
  fail(`self document upload: ${uploaded.status} ${JSON.stringify(uploaded.json).slice(0, 200)}`);
}
const documentId = uploaded.json?.['id'] ?? 'missing';

const refreshed = await call(
  'POST',
  `/api/self/v1/knowledge/documents/refresh?id=${documentId}`,
  cookie,
  {}
);
if (refreshed.status !== 200 || refreshed.json?.['id'] !== documentId) {
  fail(`self document refresh: ${refreshed.status}`);
}

const documentGet = await call(
  'POST',
  `/api/self/v1/knowledge/documents/get?id=${documentId}`,
  cookie,
  {}
);
if (documentGet.status !== 200 || documentGet.json?.['name'] !== `batch15-doc-${runKey}.txt`) {
  fail(`self document get: ${documentGet.status}`);
}

const documentList = await call(
  'POST',
  `/api/self/v1/knowledge/documents/query?knowledgeBaseId=${id}`,
  cookie,
  {}
);
if (
  documentList.status !== 200 ||
  !(documentList.json?.['data'] ?? []).some((d) => d['id'] === documentId)
) {
  fail(`self document query: ${documentList.status}`);
}

// ---- chunk pipeline through the self aliases
const chunk = await call(
  'POST',
  `/api/self/v1/knowledge/chunks?knowledgeBaseId=${id}&documentId=${documentId}`,
  cookie,
  { content: `batch15 chunk ${runKey}` }
);
if (chunk.status !== 201 || typeof chunk.json?.['id'] !== 'string') {
  fail(`self chunk add: ${chunk.status}`);
}
const chunkId = chunk.json?.['id'] ?? 'missing';

const chunkList = await call(
  'POST',
  `/api/self/v1/knowledge/chunks/query?knowledgeBaseId=${id}&documentId=${documentId}`,
  cookie,
  {}
);
if (
  chunkList.status !== 200 ||
  !(chunkList.json?.['data'] ?? []).some((c) => c['id'] === chunkId)
) {
  fail(`self chunk query: ${chunkList.status}`);
}

const chunkUpdated = await call(
  'POST',
  `/api/self/v1/knowledge/chunks/update?knowledgeBaseId=${id}&documentId=${documentId}&chunkId=${chunkId}`,
  cookie,
  { content: `batch15 chunk updated ${runKey}` }
);
if (chunkUpdated.status !== 200 || chunkUpdated.json?.['content']?.includes('updated') !== true) {
  fail(`self chunk update: ${chunkUpdated.status}`);
}

const chunkDeleted = await call(
  'POST',
  `/api/self/v1/knowledge/chunks/delete?knowledgeBaseId=${id}&documentId=${documentId}&chunkId=${chunkId}`,
  cookie,
  {}
);
if (chunkDeleted.status !== 204) fail(`self chunk delete: ${chunkDeleted.status}`);

// ---- retrieval + workflow usage through the self aliases
const retrieval = await call(
  'POST',
  `/api/self/v1/knowledge/retrieval/query?knowledgeBaseId=${id}`,
  cookie,
  { query: 'batch15', topK: 4 }
);
if (retrieval.status !== 200 || !Array.isArray(retrieval.json?.['data'])) {
  fail(`self retrieval: ${retrieval.status}`);
}

const usage = await call(
  'POST',
  `/api/self/v1/knowledge/workflow-usage?knowledgeBaseId=${id}`,
  cookie,
  {}
);
if (usage.status !== 200 || !Array.isArray(usage.json?.['data'])) {
  fail(`self workflow-usage: ${usage.status}`);
}

// ---- document delete + base cleanup
const documentDeleted = await call(
  'POST',
  `/api/self/v1/knowledge/documents/delete?id=${documentId}`,
  cookie,
  {}
);
if (documentDeleted.status !== 204) fail(`self document delete: ${documentDeleted.status}`);
const removed = await call('POST', `/api/self/v1/knowledge/delete?id=${id}`, cookie, {});
if (removed.status !== 204) fail(`self base delete (cleanup): ${removed.status}`);

if (failures > 0) {
  console.error(`P19 batch 15: ${failures} failure(s)`);
  process.exit(1);
}
console.log(`P19 batch 15: knowledge self surface verified against ${url} (run ${runKey})`);
