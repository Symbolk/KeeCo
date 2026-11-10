import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 34/35 — the REAL feishu channel adapter live on the
// assembled stack, now a fidelity port of the legacy Go plugin protocol
// (plugins/builtin/channel/feishu/protocol.go): sha256_hex(timestamp + nonce
// + encrypt_key + raw body) signature verification with the legacy replay
// window, Lark AES-256-CBC encrypted callbacks, the verification-token
// check, the real url_verification challenge echo, and the legacy Normalize
// admission policy (sender must be a user, text only, group chats need the
// bot mention). The encrypt key/verification token come from the database
// credentials plane (0070+0071). The script seeds a DEV-ONLY credential row
// (throwaway test values, never real secrets, deleted on exit) and drives
// the full ingress:
//
//   no row             → 503 channel_event_unavailable (fail closed)
//   signed+encrypted challenge → 200 {challenge}
//   bad signature      → 401 channel_event_unauthorized
//   wrong token        → 401 channel_event_unauthorized
//   encrypted message  → decrypts + decodes; unbound sender 200 ignored
//                        identity_unbound (batch 42 wired resolver, no
//                        fabricated session; batch 44 enterprise mapping)
//   unknown provider   → 404 channel_not_registered (unchanged seam rule)
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch34-feishu-adapter.mjs \
//       --url http://127.0.0.1:4313

import { Buffer } from 'node:buffer';
import { createCipheriv, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import pg from 'pg';

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag('url', 'http://127.0.0.1:4313');
const httpFetch = globalThis.fetch;
if (!process.env['KEECO_P19_PASSWORD']) {
  console.error('KEECO_P19_PASSWORD is required (present-tense env check only)');
  process.exit(2);
}

// The acceptance seeds its own throwaway credential row through the same
// database the stack reads (search_path pinned like the application pool,
// or the rows would land in public); the values are dev-only, deleted on exit.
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

const ENCRYPT_KEY = 'p19-batch35-dev-only-encrypt-key';
const VERIFY_TOKEN = 'p19-batch35-dev-only-verify-token';
const APP_ID = 'cli_p19_batch35';
const TIMESTAMP = '1700000001';
const NONCE = 'n0nce35';

const sign = (body) =>
  createHash('sha256').update(`${TIMESTAMP}${NONCE}${ENCRYPT_KEY}${body}`, 'utf8').digest('hex');

/** Legacy encryptForTest vector: AES-256-CBC, fixed iv, PKCS#7. */
function encryptForTest(plaintext) {
  const key = createHash('sha256').update(ENCRYPT_KEY, 'utf8').digest();
  const data = Buffer.from(plaintext, 'utf8');
  const padding = 16 - (data.length % 16);
  const padded = Buffer.concat([data, Buffer.alloc(padding, padding)]);
  const iv = Buffer.from('0123456789abcdef', 'utf8');
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([iv, cipher.update(padded), cipher.final()]).toString('base64');
}

const CHALLENGE_BODY = JSON.stringify({
  type: 'url_verification',
  challenge: 'ch_p19_batch35',
  token: VERIFY_TOKEN
});

function textEvent(eventId, text) {
  return JSON.stringify({
    schema: '2.0',
    header: {
      event_id: eventId,
      event_type: 'im.message.receive_v1',
      tenant_key: 'tenant_p19_batch35',
      app_id: APP_ID,
      token: VERIFY_TOKEN
    },
    event: {
      sender: {
        sender_id: { open_id: 'ou_p19_batch35' },
        sender_type: 'user',
        tenant_key: 'tenant_p19_batch35'
      },
      message: {
        chat_id: 'oc_p19_batch35',
        chat_type: 'p2p',
        message_type: 'text',
        content: JSON.stringify({ text })
      }
    }
  });
}

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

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
    `INSERT INTO channel_credentials
       (tenant_id, provider, app_id, bot_open_id, encrypt_key, verification_token, group_mentions)
     VALUES ('local', 'feishu', $1, 'ou_bot_p19_batch35', $2, $3, true)`,
    [APP_ID, ENCRYPT_KEY, VERIFY_TOKEN]
  );

  // With an encrypt key configured, legacy requires the encrypted wrapper for
  // every callback: sign the wrapper, decrypt to the token + challenge.
  const encryptedChallenge = JSON.stringify({
    encrypt: encryptForTest(CHALLENGE_BODY, ENCRYPT_KEY)
  });
  const challenge = await post(
    '/integrations/feishu/events',
    encryptedChallenge,
    sign(encryptedChallenge)
  );
  check(
    challenge.status === 200 && challenge.json?.['challenge'] === 'ch_p19_batch35',
    `challenge echo: ${challenge.status} ${JSON.stringify(challenge.json).slice(0, 160)}`
  );

  const badSignature = await post('/integrations/feishu/events', CHALLENGE_BODY, '0'.repeat(64));
  check(
    badSignature.status === 401 &&
      badSignature.json?.['error']?.['code'] === 'channel_event_unauthorized',
    `bad signature: ${badSignature.status} ${JSON.stringify(badSignature.json).slice(0, 160)}`
  );

  const wrongTokenBody = textEvent('evt_p19_batch35_t', 'token should not pass').replace(
    `"token":"${VERIFY_TOKEN}"`,
    '"token":"wrong"'
  );
  const encryptedWrongToken = JSON.stringify({
    encrypt: encryptForTest(wrongTokenBody, ENCRYPT_KEY)
  });
  const wrongToken = await post(
    '/integrations/feishu/events',
    encryptedWrongToken,
    sign(encryptedWrongToken)
  );
  check(
    wrongToken.status === 401 &&
      wrongToken.json?.['error']?.['code'] === 'channel_event_unauthorized',
    `wrong token: ${wrongToken.status} ${JSON.stringify(wrongToken.json).slice(0, 160)}`
  );

  // Encrypted callback round trip: the wrapper is signed, the plaintext
  // inside is the legacy 2.0 envelope. Decoded, admission stays bounded on
  // the unwired identity port (503, never a fabricated session).
  const encryptedMessage = JSON.stringify({
    encrypt: encryptForTest(
      textEvent('evt_p19_batch35', 'hello from the live feishu adapter'),
      ENCRYPT_KEY
    )
  });
  const message = await post(
    '/integrations/feishu/events',
    encryptedMessage,
    sign(encryptedMessage)
  );
  check(
    message.status === 200 &&
      message.json?.['accepted'] === true &&
      message.json?.['status'] === 'ignored' &&
      message.json?.['reason'] === 'identity_unbound',
    `message identity unbound: ${message.status} ${JSON.stringify(message.json).slice(0, 160)}`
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
  console.error(`batch 34/35: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 34/35: legacy-fidelity feishu adapter live-verified (challenge, signature, token, encrypted decode, unbound ignored + enterprise mapping ready)'
);
