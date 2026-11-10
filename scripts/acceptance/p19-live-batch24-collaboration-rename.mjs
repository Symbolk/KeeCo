import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 24 — legacy collaboration rename, LIVE STACK.
//
// Batch 23 left POST /api/self/v1/collaborations/rename as an honest 503
// (`collaboration_rename_unavailable`) because the legacy contract is
// CAS-gated on a collaboration version column the schema did not carry.
// Batch 24 adds that column (migration 0067) and implements the real rename
// end to end; this script proves the live wiring against the assembled
// stack (PostgreSQL store, session guard):
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch24-collaboration-rename.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local
//
// Assertions:
//   - the invalidated sibling GET /api/self/v1/collaborations (legacy list,
//     acceptance stale since the batch-24 edits shifted locators) still
//     serves the exact legacy ListResponse<CollaborationView> shape;
//   - owner rename applies: response carries { collaboration, event } with
//     bumped version and a collaboration.renamed event whose payload records
//     name + previousName;
//   - the rename is journaled (GET /api/self/v1/collaboration-events shows
//     the event) and visible to the legacy detail read;
//   - CAS honesty: stale expectedVersion → 409 version_conflict with no
//     mutation, drifted expectedName → 409, unknown collaboration → 404,
//     missing/invalid fields → 400.
//
// Exit 0 means every assertion held. The script is idempotent (creates a
// fresh collaboration per run) and safe to double-run.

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
const runKey = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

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

// ---- setup: who am I, and a fresh owned collaboration --------------------
const me = await call('GET', '/api/center/v1/me', cookie);
const userId = me.json?.['user']?.['id'] ?? me.json?.['id'];
if (me.status !== 200 || typeof userId !== 'string' || userId === '') {
  fail(`me/profile: ${me.status} ${JSON.stringify(me.json).slice(0, 200)}`);
  process.exit(1);
}

const created = await call('POST', '/api/v1/collaborations', cookie, {
  kind: 'task',
  purpose: 'general',
  title: `batch24-rename-${runKey}`,
  ownerId: userId
});
check(created.status === 201, `create collaboration: ${created.status}`);
const collaborationId = created.json?.collaboration?.collaborationId;
check(typeof collaborationId === 'string', 'create collaboration: missing id');

// ---- sibling re-verification: legacy list still serves the exact shape ----
const list = await call('GET', '/api/self/v1/collaborations?limit=100', cookie);
check(list.status === 200, `legacy list: ${list.status}`);
check(Array.isArray(list.json?.data), 'legacy list: data must be an array');
const mine = (list.json?.data ?? []).find((entry) => entry?.collaborationId === collaborationId);
check(mine !== undefined, 'legacy list: created collaboration must appear');
check(
  mine &&
    typeof mine.name === 'string' &&
    mine.status === 'active' &&
    Number.isInteger(mine.version) &&
    typeof mine.createdAt === 'string' &&
    typeof mine.updatedAt === 'string' &&
    typeof mine.createdBy?.type === 'string',
  'legacy list: CollaborationView shape (name/status/version/createdBy/timestamps)'
);

// ---- happy path: rename applies with the CAS contract --------------------
const renamed = await call('POST', '/api/self/v1/collaborations/rename', cookie, {
  collaborationId,
  name: `batch24-renamed-${runKey}`,
  expectedVersion: 1,
  expectedName: `batch24-rename-${runKey}`
});
check(renamed.status === 200, `rename: ${renamed.status} ${JSON.stringify(renamed.json)}`);
const view = renamed.json?.collaboration;
const event = renamed.json?.event;
check(view?.collaborationId === collaborationId, 'rename: collaboration.id');
check(view?.name === `batch24-renamed-${runKey}`, 'rename: collaboration.name applied');
check(view?.version === 2, `rename: version bumped to 2 (got ${view?.version})`);
check(event?.type === 'collaboration.renamed', `rename: event type (got ${event?.type})`);
check(
  event?.payload?.previousName === `batch24-rename-${runKey}` &&
    event?.payload?.name === `batch24-renamed-${runKey}`,
  'rename: event payload records name + previousName'
);
check(
  event?.actor?.type === 'human' && typeof event?.actor?.id === 'string',
  'rename: event actor is the session human'
);
check(
  typeof event?.sequence === 'number' && typeof event?.occurredAt === 'string',
  'rename: event sequence/occurredAt present'
);

// The rename is journaled and visible to the legacy reads.
const journal = await call(
  'GET',
  `/api/self/v1/collaboration-events?collaborationId=${collaborationId}&afterSequence=0`,
  cookie
);
check(journal.status === 200, `event journal: ${journal.status}`);
check(
  (journal.json?.data ?? []).some((entry) => entry?.type === 'collaboration.renamed'),
  'event journal: collaboration.renamed recorded'
);
const detail = await call(
  'GET',
  `/api/self/v1/collaboration?collaborationId=${collaborationId}`,
  cookie
);
check(
  detail.status === 200 &&
    detail.json?.name === `batch24-renamed-${runKey}` &&
    detail.json?.version === 2,
  'detail read reflects rename (name + version 2)'
);

// ---- CAS honesty: stale expectations never mutate -------------------------
const staleVersion = await call('POST', '/api/self/v1/collaborations/rename', cookie, {
  collaborationId,
  name: 'must-not-apply',
  expectedVersion: 1
});
check(staleVersion.status === 409, `stale expectedVersion: ${staleVersion.status}`);
check(
  staleVersion.json?.error?.code === 'version_conflict',
  'stale expectedVersion: version_conflict code'
);

const driftedName = await call('POST', '/api/self/v1/collaborations/rename', cookie, {
  collaborationId,
  name: 'must-not-apply-either',
  expectedVersion: 2,
  expectedName: 'a name it never had'
});
check(driftedName.status === 409, `drifted expectedName: ${driftedName.status}`);

const unknown = await call('POST', '/api/self/v1/collaborations/rename', cookie, {
  collaborationId: 'colb_doesnotexist0000',
  name: 'ghost',
  expectedVersion: 1
});
check(unknown.status === 404, `unknown collaboration: ${unknown.status}`);

const missingVersion = await call('POST', '/api/self/v1/collaborations/rename', cookie, {
  collaborationId,
  name: 'no version'
});
check(missingVersion.status === 400, `missing expectedVersion: ${missingVersion.status}`);

// No conflict path mutated anything.
const after = await call(
  'GET',
  `/api/self/v1/collaboration?collaborationId=${collaborationId}`,
  cookie
);
check(
  after.json?.name === `batch24-renamed-${runKey}` && after.json?.version === 2,
  'conflicts left the collaboration untouched (name + version 2)'
);

// ---- summary ---------------------------------------------------------------
if (failures) {
  console.error(`P19 batch 24: ${failures} assertion(s) failed`);
  process.exit(1);
}
console.log(`P19 batch 24: legacy rename + list re-verification passed against ${url}`);
