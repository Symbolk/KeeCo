// P19 acceptance batch 34 — the first REAL channel adapter live on the
// assembled stack. The feishu decoder is composed on the database
// credentials plane (migration 0070): sha256_hex(timestamp + nonce +
// encrypt_key + raw body) signature verification, the real
// url_verification challenge echo, and text-message decoding. The script
// seeds a DEV-ONLY credential row (a throwaway test key, never a real
// secret, deleted on exit) and drives the full ingress:
//
//   no row            → 503 channel_event_unavailable (fail closed)
//   signed challenge  → 200 {challenge}
//   bad signature     → 401 channel_event_unauthorized
//   signed message    → decodes, admission bounded 503 on the unwired
//                       identity port (never a fabricated session)
//   unknown provider  → 404 channel_not_registered (unchanged seam rule)
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch34-feishu-adapter.mjs \
//       --url http://127.0.0.1:4313

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4313');
if (!process.env['KEECO_P19_PASSWORD']) {
  console.error('KEECO_P19_PASSWORD is required (present-tense env check only)');
  process.exit(2);
}

// The acceptance seeds its own throwaway credential row through the same
// database the stack reads; the key is a dev-only value, deleted on exit.
const yaml = readFileSync('.local/p19-batch21.yaml', 'utf8');
const connectionLine = yaml.split('\n').find((line) => line.trim().startsWith('connectionString:'));
const connectionString = connectionLine
  ?.split('connectionString:')[1]
  ?.trim()
  .replace(/^["']|["']$/g, '');
if (!connectionString) {
  console.error('could not read the acceptance database connection string');
  process.exit(2);
}
// The stack pool runs with search_path pinned to the configured schema; the
// acceptance seeds through the same resolution or its rows land in public.
const pool = new pg.Pool({ connectionString, max: 2, options: '-c search_path=keeco' });

const ENCRYPT_KEY = 'p19-batch34-dev-only-encrypt-key';
const TIMESTAMP = '1700000001';
const NONCE = 'n0nce34';

const sign = (body) =>
  createHash('sha256').update(`${TIMESTAMP}${NONCE}${ENCRYPT_KEY}${body}`, 'utf8').digest('hex');

const CHALLENGE_BODY = JSON.stringify({ type: 'url_verification', challenge: 'ch_p19_batch34' });
const MESSAGE_BODY = JSON.stringify({
  type: 'im.message.receive_v1',
  uuid: 'evt_p19_batch34',
  event: {
    sender: { sender_id: { open_id: 'ou_p19_batch34' } },
    message: {
      message_id: 'om_p19_batch34',
      chat_id: 'oc_p19_batch34',
      message_type: 'text',
      content: JSON.stringify({ text: 'hello from the live feishu adapter' })
    }
  }
});

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

const httpFetch = globalThis.fetch;

async function post(path, body, signature) {
  const response = await httpFetch(`${url}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-lark-request-timestamp': TIMESTAMP,
      'x-lark-request-nonce': NONCE,
      'x-lark-signature': signature
    },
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
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'feishu'`);

  // Unconfigured: the registered adapter fails closed.
  const unconfigured = await post(
    '/integrations/feishu/events',
    CHALLENGE_BODY,
    sign(CHALLENGE_BODY)
  );
  check(
    unconfigured.status === 503 &&
      unconfigured.json?.['error']?.['code'] === 'channel_event_unavailable',
    `unconfigured: ${unconfigured.status} ${JSON.stringify(unconfigured.json).slice(0, 160)}`
  );

  await pool.query(
    `INSERT INTO channel_credentials (tenant_id, provider, app_id, bot_open_id, encrypt_key)
     VALUES ('local', 'feishu', 'cli_p19_batch34', 'ou_bot_p19_batch34', $1)`,
    [ENCRYPT_KEY]
  );

  const challenge = await post('/integrations/feishu/events', CHALLENGE_BODY, sign(CHALLENGE_BODY));
  check(
    challenge.status === 200 && challenge.json?.['challenge'] === 'ch_p19_batch34',
    `challenge echo: ${challenge.status} ${JSON.stringify(challenge.json).slice(0, 160)}`
  );

  const badSignature = await post('/integrations/feishu/events', CHALLENGE_BODY, '0'.repeat(64));
  check(
    badSignature.status === 401 &&
      badSignature.json?.['error']?.['code'] === 'channel_event_unauthorized',
    `bad signature: ${badSignature.status} ${JSON.stringify(badSignature.json).slice(0, 160)}`
  );

  const message = await post('/integrations/feishu/events', MESSAGE_BODY, sign(MESSAGE_BODY));
  check(
    message.status === 503 && message.json?.['error']?.['code'] === 'channel_admission_unavailable',
    `message admission bounded: ${message.status} ${JSON.stringify(message.json).slice(0, 160)}`
  );

  const unknown = await httpFetch(`${url}/integrations/bogus/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{}'
  }).then(async (response) => ({ status: response.status, json: await response.json() }));
  check(
    unknown.status === 404 && unknown.json?.['error']?.['code'] === 'channel_not_registered',
    `unknown provider seam: ${unknown.status}`
  );
} finally {
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'feishu'`).catch(() => {});
  await pool.end();
}

if (failures > 0) {
  console.error(`batch 34: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 34: real feishu adapter live-verified (challenge echo, signature 401, bounded admission)'
);
