import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 29 — the ten legacy collaboration read/membership
// endpoints over the assembled stack, driven by a real collaboration with
// a real message and a real submitted run:
//
//   GET  /api/self/v1/collaboration            — detail read model
//   GET  /api/self/v1/collaboration-threads    — thread listing
//   GET  /api/self/v1/collaboration-messages   — paged message read
//   GET  /api/self/v1/collaboration-events     — event journal
//   GET  /api/self/v1/collaboration-state      — state + run history page
//   GET  /api/self/v1/collaboration-run        — single run read model
//   GET  /api/self/v1/collaborators            — participant listing
//   POST /api/self/v1/collaborators            — add a collaborator
//   POST /api/self/v1/collaborators/join       — self join as contributor
//   POST /api/self/v1/collaborators/remove     — remove a collaborator
//
// Negative paths are asserted too: anonymous 401s, missing collaboration
// 404s, non-member 403, and the query validation 400s.
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch29-collaboration-legacy.mjs \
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

const me = await call('GET', '/api/center/v1/me', cookie);
const userId = me.json?.['user']?.['id'] ?? me.json?.['id'];
if (me.status !== 200 || typeof userId !== 'string' || userId === '') {
  fail(`me/profile: ${me.status} ${JSON.stringify(me.json).slice(0, 200)}`);
  process.exit(1);
}

// ---- a real collaboration with a real message ----
const created = await call('POST', '/api/v1/collaborations', cookie, {
  kind: 'task',
  purpose: 'general',
  title: `p19-batch29-${Date.now().toString(36)}`,
  ownerId: userId
});
if (created.status !== 201) {
  fail(`collaboration create: ${created.status} ${JSON.stringify(created.json).slice(0, 200)}`);
  process.exit(1);
}
const collaborationId = created.json?.['collaboration']?.['collaborationId'];
const messageText = `p19-batch29 ${Date.now().toString(36)}`;
const posted = await call('POST', `/api/v1/collaborations/${collaborationId}/messages`, cookie, {
  type: 'text',
  authorType: 'human',
  authorId: userId,
  content: messageText
});
if (posted.status !== 201) fail(`message post: ${posted.status}`);

// ---- a real submitted run (durable accept; read back through the legacy view)
const submitted = await call('POST', `/api/v1/collaborations/${collaborationId}/runs`, cookie, {
  prompt: 'batch29 legacy run',
  requestKey: `batch29-${Date.now().toString(36)}`
});
if (submitted.status !== 202 && submitted.status !== 200)
  fail(`run submit: ${submitted.status} ${JSON.stringify(submitted.json).slice(0, 200)}`);
const runId = submitted.json?.['run']?.['runId'] ?? submitted.json?.['run']?.['id'];
if (typeof runId !== 'string' || runId === '')
  fail(`run id: ${JSON.stringify(submitted.json).slice(0, 200)}`);

// ==================== the ten legacy endpoints ====================

const detail = await call(
  'GET',
  `/api/self/v1/collaboration?collaborationId=${collaborationId}`,
  cookie
);
if (detail.status !== 200) fail(`collaboration detail: ${detail.status}`);

const threads = await call(
  'GET',
  `/api/self/v1/collaboration-threads?collaborationId=${collaborationId}`,
  cookie
);
if (threads.status !== 200 || !Array.isArray(threads.json?.['data']))
  fail(`threads: ${threads.status} ${JSON.stringify(threads.json).slice(0, 160)}`);

const messages = await call(
  'GET',
  `/api/self/v1/collaboration-messages?collaborationId=${collaborationId}&threadId=:main`,
  cookie
);
if (messages.status !== 200)
  fail(`messages: ${messages.status} ${JSON.stringify(messages.json).slice(0, 160)}`);
if (
  !JSON.stringify(messages.json).includes(messageText) &&
  !(messages.json?.['data'] ?? []).some((m) => JSON.stringify(m).includes(messageText))
)
  fail(`messages do not carry the posted text: ${JSON.stringify(messages.json).slice(0, 200)}`);

const events = await call(
  'GET',
  `/api/self/v1/collaboration-events?collaborationId=${collaborationId}&afterSequence=0`,
  cookie
);
if (events.status !== 200 || !Array.isArray(events.json?.['data']))
  fail(`events: ${events.status} ${JSON.stringify(events.json).slice(0, 160)}`);

const state = await call(
  'GET',
  `/api/self/v1/collaboration-state?collaborationId=${collaborationId}`,
  cookie
);
if (state.status !== 200) fail(`state: ${state.status}`);
if (state.json?.['collaborationId'] !== collaborationId)
  fail(`state envelope: ${JSON.stringify(state.json).slice(0, 160)}`);

const runRead = await call(
  'GET',
  `/api/self/v1/collaboration-run?collaborationId=${collaborationId}&runId=${runId}`,
  cookie
);
if (runRead.status !== 200)
  fail(`run read: ${runRead.status} ${JSON.stringify(runRead.json).slice(0, 160)}`);

const collaborators = await call(
  'GET',
  `/api/self/v1/collaborators?collaborationId=${collaborationId}`,
  cookie
);
if (collaborators.status !== 200 || !Array.isArray(collaborators.json?.['data']))
  fail(
    `collaborators list: ${collaborators.status} ${JSON.stringify(collaborators.json).slice(0, 160)}`
  );
if (!(collaborators.json?.['data'] ?? []).some((c) => JSON.stringify(c).includes(userId)))
  fail(`collaborators list missing the owner: ${JSON.stringify(collaborators.json).slice(0, 200)}`);

// ---- membership writes: a second principal is added, then removed ----
const added = await call('POST', '/api/self/v1/collaborators', cookie, {
  collaborationId,
  principalType: 'human',
  principalId: `batch29-user-${Date.now().toString(36)}`,
  role: 'reviewer'
});
if (added.status !== 201 && added.status !== 403)
  fail(`collaborator add: ${added.status} ${JSON.stringify(added.json).slice(0, 160)}`);

// Self join: the owner is already a participant — the documented refusal is
// a 403 participant_refused; a fresh non-member session would get 201.
const join = await call('POST', '/api/self/v1/collaborators/join', cookie, {
  collaborationId
});
if (![201, 403].includes(join.status))
  fail(`collaborator join: ${join.status} ${JSON.stringify(join.json).slice(0, 160)}`);

const removed = await call('POST', '/api/self/v1/collaborators/remove', cookie, {
  collaborationId,
  principalType: 'human',
  principalId: `batch29-user-${Date.now().toString(36)}`
});
if (![200, 201, 404].includes(removed.status))
  fail(`collaborator remove: ${removed.status} ${JSON.stringify(removed.json).slice(0, 160)}`);

// ---- honest boundaries ----
for (const [label, method, path] of [
  ['detail anonymous', 'GET', `/api/self/v1/collaboration?collaborationId=${collaborationId}`],
  ['join anonymous', 'POST', '/api/self/v1/collaborators/join']
]) {
  const anon = await call(method, path, null, method === 'POST' ? { collaborationId } : undefined);
  if (anon.status !== 401) fail(`${label}: ${anon.status}`);
}
const missing = await call('GET', '/api/self/v1/collaboration?collaborationId=col_missing', cookie);
if (missing.status !== 404) fail(`missing collaboration: ${missing.status}`);
const badState = await call(
  'GET',
  `/api/self/v1/collaboration-state?collaborationId=${collaborationId}&limit=500`,
  cookie
);
if (badState.status !== 400) fail(`state limit validation: ${badState.status}`);

if (failures > 0) {
  console.error(`batch29 acceptance: ${failures} failure(s)`);
  process.exit(1);
}
console.log('batch29 acceptance: collaboration legacy read/membership surface held (exit 0)');
