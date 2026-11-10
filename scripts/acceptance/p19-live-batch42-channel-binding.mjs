import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 42 — the channel identity binding plane, exercised
// live over the assembled stack (real login session → real issued code →
// real webhook bind):
//
//   issue (telegram)   → 200 {provider, code (10 hex), expiresInSeconds: 600}
//   issue (feishu)     → 400 channel_binding_invalid (bounded provider set)
//   issue (no body)    → 400 channel_binding_invalid
//   unbound message    → 200 ignored identity_unbound (wired resolver, no fabricated session)
//   /start <code>      → 200 {accepted: true, provider, status: 'bound'}
//   replayed code      → 400 channel_binding_rejected (single-use, live store)
//   bound message      → 200 admitted (P12 batch 43: real conversation — session
//                        is the collaboration id, run is the conversation id)
//   redelivery         → 200 admitted created=false (exact command replay)
//
// Credentials are seeded as a DEV-ONLY telegram row (throwaway token,
// deleted on exit); the seeded binding row is removed on exit too. The
// sender id 427100 is unique to this script.
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch42-channel-binding.mjs \
//       --url http://127.0.0.1:4313 --email p19-batch8@keeco.local

import { readFileSync } from 'node:fs';
import pg from 'pg';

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

const yaml = readFileSync('.local/p19-batch21.yaml', 'utf8');
const connectionLine = yaml
  .split('\n')
  .find((line) => line.trim().startsWith('connectionString:') && !line.trim().startsWith('#'));
const connectionString = connectionLine
  ?.split('connectionString:')[1]
  ?.trim()
  .replace(/^["']|["']$/g, '');
if (!connectionString) {
  console.error('could not read the acceptance database connection string');
  process.exit(2);
}
const pool = new pg.Pool({ connectionString, max: 2, options: '-c search_path=keeco' });

const BOT_TOKEN = 'p19_batch42_dev_only_telegram_bot_token_live';
const SENDER_ID = 427100;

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

function updateBody(document) {
  return JSON.stringify({ update_id: 4300, ...document });
}

async function postEvents(body) {
  const response = await httpFetch(`${url}/integrations/telegram/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body
  });
  let json = null;
  try {
    json = await response.json();
  } catch {
    // status-only assertions still apply
  }
  return { status: response.status, json };
}

try {
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`);

  // Real login → real session → active surface.
  const login = await httpFetch(`${url}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  });
  const cookie = login.headers.get('set-cookie')?.split(';')[0] ?? '';
  check(login.status === 200 && cookie !== '', `login: ${login.status}`);
  const active = await call('POST', '/api/v1/auth/active', cookie, { surface: 'app' });
  check(
    active.status === 200,
    `active: ${active.status} ${JSON.stringify(active.json).slice(0, 120)}`
  );

  // Issue a real binding code.
  const issued = await call('POST', '/api/self/v1/channel-bindings/issue', cookie, {
    provider: 'telegram'
  });
  check(
    issued.status === 200 &&
      issued.json?.['provider'] === 'telegram' &&
      typeof issued.json?.['code'] === 'string' &&
      /^[0-9a-f]{10}$/.test(issued.json['code']) &&
      issued.json?.['expiresInSeconds'] === 600,
    `issue: ${issued.status} ${JSON.stringify(issued.json).slice(0, 160)}`
  );
  const code = issued.json?.['code'];

  // Bounded provider set: feishu is not an issuable channel binding provider.
  const issueFeishu = await call('POST', '/api/self/v1/channel-bindings/issue', cookie, {
    provider: 'feishu'
  });
  check(
    issueFeishu.status === 400 &&
      issueFeishu.json?.['error']?.['code'] === 'channel_binding_invalid',
    `issue feishu: ${issueFeishu.status} ${JSON.stringify(issueFeishu.json).slice(0, 160)}`
  );

  // Missing provider is the same bounded 400.
  const issueEmpty = await call('POST', '/api/self/v1/channel-bindings/issue', cookie, {});
  check(
    issueEmpty.status === 400 && issueEmpty.json?.['error']?.['code'] === 'channel_binding_invalid',
    `issue empty: ${issueEmpty.status} ${JSON.stringify(issueEmpty.json).slice(0, 160)}`
  );

  await pool.query(
    `INSERT INTO channel_credentials
       (tenant_id, provider, app_id)
     VALUES ('local', 'telegram', $1)`,
    [BOT_TOKEN]
  );

  // Unbound sender: the wired identity resolver reports ignored, never a
  // fabricated session.
  const unbound = await postEvents(
    updateBody({
      message: {
        message_id: 1,
        from: { id: SENDER_ID, is_bot: false },
        chat: { id: SENDER_ID, type: 'private' },
        text: 'hello before binding'
      }
    })
  );
  check(
    unbound.status === 200 &&
      unbound.json?.['accepted'] === true &&
      unbound.json?.['status'] === 'ignored' &&
      unbound.json?.['reason'] === 'identity_unbound',
    `unbound message: ${unbound.status} ${JSON.stringify(unbound.json).slice(0, 160)}`
  );

  // Bind through the real webhook with the real issued code.
  const bound = await postEvents(
    updateBody({
      message: {
        message_id: 2,
        from: { id: SENDER_ID, is_bot: false },
        chat: { id: SENDER_ID, type: 'private' },
        text: `/start ${code}`
      }
    })
  );
  check(
    bound.status === 200 &&
      bound.json?.['accepted'] === true &&
      bound.json?.['provider'] === 'telegram' &&
      bound.json?.['status'] === 'bound',
    `bind: ${bound.status} ${JSON.stringify(bound.json).slice(0, 160)}`
  );

  // The code is single-use: replay is a real rejection, not a double bind.
  const replay = await postEvents(
    updateBody({
      message: {
        message_id: 3,
        from: { id: SENDER_ID, is_bot: false },
        chat: { id: SENDER_ID, type: 'private' },
        text: `/start ${code}`
      }
    })
  );
  check(
    replay.status === 400 && replay.json?.['error']?.['code'] === 'channel_binding_rejected',
    `replay: ${replay.status} ${JSON.stringify(replay.json).slice(0, 160)}`
  );

  // The bound sender passes the identity gate and P12 admits into a real
  // conversation: the session is the collaboration id, the run is the
  // conversation id. The script is re-runnable, so the first admission may
  // itself replay a prior run (created=false) — the redelivery below pins
  // the exact-replay contract (same run, created=false).
  const admitted = await postEvents(
    updateBody({
      message: {
        message_id: 4,
        from: { id: SENDER_ID, is_bot: false },
        chat: { id: SENDER_ID, type: 'private' },
        text: 'hello after binding'
      }
    })
  );
  check(
    admitted.status === 200 &&
      admitted.json?.['accepted'] === true &&
      admitted.json?.['status'] === 'admitted' &&
      typeof admitted.json?.['sessionId'] === 'string' &&
      typeof admitted.json?.['conversationId'] === 'string',
    `admission: ${admitted.status} ${JSON.stringify(admitted.json).slice(0, 200)}`
  );
  const redelivery = await postEvents(
    updateBody({
      message: {
        message_id: 4,
        from: { id: SENDER_ID, is_bot: false },
        chat: { id: SENDER_ID, type: 'private' },
        text: 'hello after binding'
      }
    })
  );
  check(
    redelivery.status === 200 &&
      redelivery.json?.['status'] === 'admitted' &&
      redelivery.json?.['created'] === false &&
      redelivery.json?.['sessionId'] === admitted.json?.['sessionId'] &&
      redelivery.json?.['conversationId'] === admitted.json?.['conversationId'],
    `redelivery replay: ${redelivery.status} ${JSON.stringify(redelivery.json).slice(0, 200)}`
  );
} finally {
  await pool
    .query(
      `DELETE FROM identity_external_identities WHERE provider = 'telegram' AND open_id = '${SENDER_ID}'`
    )
    .catch(() => {});
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`).catch(() => {});
  await pool.end();
}

if (failures > 0) {
  console.error(`batch 42: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 42: channel identity binding plane live-verified (real issue → webhook bind → single-use replay → identity gate → P12 conversation admission + redelivery replay)'
);
