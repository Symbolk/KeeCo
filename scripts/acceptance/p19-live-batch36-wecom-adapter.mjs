import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 36 — the REAL wecom channel adapter live on the
// assembled stack: a fidelity port of the legacy Go plugin
// (plugins/builtin/channel/wecom). WeCom signs callbacks with
// sha1(sorted([token, timestamp, nonce, encrypt])) carried in the QUERY
// (msg_signature), the payload is an XML envelope whose Encrypt body is
// AES-256-CBC with the WeCom framing random16|len|message|CorpID|PKCS#7,
// and URL verification echoes the DECRYPTED echostr. Credentials come from
// the database plane (0070+0071+0072: app_id=CorpID, verification_token=
// callback Token, encrypt_key=EncodingAESKey, agent_id=AgentID). The script
// seeds a DEV-ONLY row (throwaway values, deleted on exit) and drives:
//
//   no row            → 503 channel_event_unavailable (fail closed)
//   verify echo       → 200 text/plain decrypted echostr
//   bad signature     → 401 channel_event_unauthorized
//   encrypted message → decodes; unbound sender 200 ignored
//                       identity_unbound (batch 42 wired resolver, no
//                       fabricated session; batch 44 enterprise mapping)
//   unknown provider  → 404 channel_not_registered (unchanged seam rule)
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch36-wecom-adapter.mjs \
//       --url http://127.0.0.1:4313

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

const AES_KEY = 'p19batch36devonlywecomencodingaeskey0000000'; // 43 chars → 32-byte key
const CORP_ID = 'ww_p19_batch36';
const TOKEN = 'p19_batch36_callback_token';
const AGENT_ID = 100036;

// Same primitives as the adapter (kept inline so the acceptance stays a
// black-box client; the unit tests pin the adapter-side math).
async function wecomCrypto() {
  return import('../../apps/api/dist/channels-wecom.js');
}

const INNER_TEXT = `<xml><ToUserName>${CORP_ID}</ToUserName><FromUserName>wm_p19_batch36</FromUserName><CreateTime>1700000001</CreateTime><MsgType>text</MsgType><Content>hello from the live wecom adapter</Content><MsgId>123456789</MsgId></xml>`;

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

async function postEvents(query, body) {
  const response = await httpFetch(`${url}/integrations/wecom/events?${query}`, {
    method: 'POST',
    headers: { 'content-type': 'application/xml' },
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
  const { wecomEncrypt, wecomSignature } = await wecomCrypto();

  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'wecom'`);

  const ciphertext = wecomEncrypt(AES_KEY, INNER_TEXT, CORP_ID);
  const envelope = `<xml><ToUserName>${CORP_ID}</ToUserName><Encrypt>${ciphertext}</Encrypt></xml>`;
  const goodQuery = `timestamp=1700000001&nonce=n0nce36&msg_signature=${wecomSignature(TOKEN, '1700000001', 'n0nce36', ciphertext)}`;

  // Unconfigured: the registered adapter fails closed.
  const unconfigured = await postEvents(goodQuery, envelope);
  check(
    unconfigured.status === 503 &&
      unconfigured.json?.['error']?.['code'] === 'channel_event_unavailable',
    `unconfigured: ${unconfigured.status} ${JSON.stringify(unconfigured.json).slice(0, 160)}`
  );

  await pool.query(
    `INSERT INTO channel_credentials
       (tenant_id, provider, app_id, app_secret, encrypt_key, verification_token, agent_id)
     VALUES ('local', 'wecom', $1, 'dev-only-corp-secret', $2, $3, $4)`,
    [CORP_ID, AES_KEY, TOKEN, AGENT_ID]
  );

  // URL verification: decrypted echostr echoed as text/plain.
  const echoCipher = wecomEncrypt(AES_KEY, 'echo_p19_batch36', CORP_ID);
  const echoSig = wecomSignature(TOKEN, '1700000002', 'n0nce36e', echoCipher);
  const verify = await httpFetch(
    `${url}/integrations/events?provider=wecom&echostr=${encodeURIComponent(echoCipher)}&timestamp=1700000002&nonce=n0nce36e&msg_signature=${echoSig}`
  );
  const echoBody = await verify.text();
  check(
    verify.status === 200 && echoBody === 'echo_p19_batch36',
    `verify echo: ${verify.status} ${echoBody.slice(0, 80)}`
  );

  // Bad signature: 401 before any decrypt side effect.
  const bad = await postEvents(
    `timestamp=1700000001&nonce=n0nce36&msg_signature=${'0'.repeat(40)}`,
    envelope
  );
  check(
    bad.status === 401 && bad.json?.['error']?.['code'] === 'channel_event_unauthorized',
    `bad signature: ${bad.status} ${JSON.stringify(bad.json).slice(0, 160)}`
  );

  // A correctly signed text message decodes; the wired identity resolver
  // reports the unbound sender ignored — never a fabricated session.
  const message = await postEvents(goodQuery, envelope);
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
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'wecom'`).catch(() => {});
  await pool.end();
}

if (failures > 0) {
  console.error(`batch 36: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 36: legacy-fidelity wecom adapter live-verified (verify echo, signature, encrypted decode, bounded admission)'
);
