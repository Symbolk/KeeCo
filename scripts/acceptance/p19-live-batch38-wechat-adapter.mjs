import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 38 — the REAL wechat channel adapter live on the
// assembled stack: a fidelity port of the legacy Go plugin
// (plugins/builtin/channel/wechat). WeChat callbacks carry
// sha1(sorted([token, timestamp, nonce, encrypt])) in the `signature` QUERY
// parameter; the XML envelope may be PLAINTEXT (legacy decodes it without
// any signature check) or carry an <Encrypt> body in the WeCom-style
// AES-256-CBC framing whose receive-id trailer must equal the AppID. URL
// verification echoes the DECRYPTED echostr. A binding code
// (绑定|bind|/start <hex>) is detected and reported bounded (the identity
// binding plane is the P01 gap — never acknowledged as bound). Credentials
// come from the database plane (app_id=AppID, verification_token=Token,
// encrypt_key=EncodingAESKey, app_secret=AppSecret). The script seeds a
// DEV-ONLY row (throwaway values, deleted on exit) and drives:
//
//   no row            → 503 channel_event_unavailable (fail closed)
//   verify echo       → 200 text/plain decrypted echostr
//   bad signature     → 401 channel_event_unauthorized
//   encrypted message → decodes; unbound sender 200 ignored identity_unbound (batch 42)
//   binding code      → 400 channel_binding_rejected (live code store, unissued code)
//   unknown provider  → 404 channel_not_registered (unchanged seam rule)
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch38-wechat-adapter.mjs \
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

const AES_KEY = 'p19batch38devonlywechatencodingaeskey000000'; // 43 chars
const APP_ID = 'wx_p19_batch38';
const TOKEN = 'p19_batch38_callback_token';

// Adapter-side crypto reused so the acceptance stays a black-box HTTP
// client; the unit tests pin the math itself.
const { wechatEncrypt, wechatSignature } = await import('../../apps/api/dist/channels-wechat.js');

const INNER_TEXT = `<xml><ToUserName>gh</ToUserName><FromUserName>ow_p19_batch38</FromUserName><CreateTime>1700000001</CreateTime><MsgType>text</MsgType><Content>hello from the live wechat adapter</Content><MsgId>987654321</MsgId></xml>`;

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

async function postEvents(query, body) {
  const response = await httpFetch(`${url}/integrations/wechat/events?${query}`, {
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
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'wechat'`);

  const cipher = wechatEncrypt(AES_KEY, INNER_TEXT, APP_ID);
  const envelope = `<xml><ToUserName><![CDATA[gh]]></ToUserName><Encrypt><![CDATA[${cipher}]]></Encrypt></xml>`;
  const goodQuery = `timestamp=1700000001&nonce=n0nce38&signature=${wechatSignature(TOKEN, '1700000001', 'n0nce38', cipher)}`;

  // Unconfigured: the registered adapter fails closed.
  const unconfigured = await postEvents(goodQuery, envelope);
  check(
    unconfigured.status === 503 &&
      unconfigured.json?.['error']?.['code'] === 'channel_event_unavailable',
    `unconfigured: ${unconfigured.status} ${JSON.stringify(unconfigured.json).slice(0, 160)}`
  );

  await pool.query(
    `INSERT INTO channel_credentials
       (tenant_id, provider, app_id, app_secret, encrypt_key, verification_token)
     VALUES ('local', 'wechat', $1, 'dev-only-app-secret', $2, $3)`,
    [APP_ID, AES_KEY, TOKEN]
  );

  // URL verification: decrypted echostr echoed as text/plain.
  const echoCipher = wechatEncrypt(AES_KEY, 'echo_p19_batch38', APP_ID);
  const echoSig = wechatSignature(TOKEN, '1700000002', 'n0nce38e', echoCipher);
  const verify = await httpFetch(
    `${url}/integrations/events?provider=wechat&echostr=${encodeURIComponent(echoCipher)}&timestamp=1700000002&nonce=n0nce38e&signature=${echoSig}`
  );
  const echoBody = await verify.text();
  check(
    verify.status === 200 && echoBody === 'echo_p19_batch38',
    `verify echo: ${verify.status} ${echoBody.slice(0, 80)}`
  );

  // Bad signature: 401 before any decrypt side effect.
  const bad = await postEvents(
    `timestamp=1700000001&nonce=n0nce38&signature=${'0'.repeat(40)}`,
    envelope
  );
  check(
    bad.status === 401 && bad.json?.['error']?.['code'] === 'channel_event_unauthorized',
    `bad signature: ${bad.status} ${JSON.stringify(bad.json).slice(0, 160)}`
  );

  // A correctly signed text message decodes; the wired identity resolver
  // reports the unbound sender as ignored (batch 42), never a fabricated
  // session.
  const message = await postEvents(goodQuery, envelope);
  check(
    message.status === 200 &&
      message.json?.['accepted'] === true &&
      message.json?.['status'] === 'ignored' &&
      message.json?.['reason'] === 'identity_unbound',
    `message identity unbound: ${message.status} ${JSON.stringify(message.json).slice(0, 160)}`
  );

  // An unissued binding code is rejected (batch 42 wired binder: the code
  // store is live on the acceptance stack, so this is a real rejection, not
  // a bounded 503).
  const bindingInner = INNER_TEXT.replace(
    '<Content>hello from the live wechat adapter</Content>',
    '<Content>bind a1b2c3</Content>'
  );
  const bindingCipher = wechatEncrypt(AES_KEY, bindingInner, APP_ID);
  const bindingEnvelope = `<xml><Encrypt>${bindingCipher}</Encrypt></xml>`;
  const bindingQuery = `timestamp=1700000003&nonce=n0nce38b&signature=${wechatSignature(TOKEN, '1700000003', 'n0nce38b', bindingCipher)}`;
  const binding = await postEvents(bindingQuery, bindingEnvelope);
  check(
    binding.status === 400 && binding.json?.['error']?.['code'] === 'channel_binding_rejected',
    `binding rejected: ${binding.status} ${JSON.stringify(binding.json).slice(0, 160)}`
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
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'wechat'`).catch(() => {});
  await pool.end();
}

if (failures > 0) {
  console.error(`batch 38: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 38: legacy-fidelity wechat adapter live-verified (verify echo, signature, encrypted decode, unbound ignored + rejected binding)'
);
