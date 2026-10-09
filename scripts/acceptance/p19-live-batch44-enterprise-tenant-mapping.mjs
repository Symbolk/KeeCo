import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 44 — the enterprise corp-tenant mapping for the
// channel identity plane, exercised live over the assembled stack with a
// real signed feishu event:
//
//   credentials row      → seeded DEV-ONLY feishu app (deleted on exit)
//   no enabled mapping   → 200 ignored identity_unbound (never provisioned)
//   disabled mapping     → 200 ignored identity_unbound
//   enabled corp mapping → 200 admitted (enterprise ResolveActor → P12
//                          conversation admission in the mapped tenant)
//   unknown sender       → 200 ignored identity_unbound
//   redelivery           → 200 admitted created=false (exact command replay)
//
// The local-trusted profile runs one tenant ('local'): the enterprise mapping
// is configured FOR that tenant (enterprise_auth_settings row), which is the
// honest local-profile shape of org authorization. Multi-tenant channel
// admission stays the documented per-tenant-factory boundary (unit-tested in
// batch 43).
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch44-enterprise-tenant-mapping.mjs \
//       --url http://127.0.0.1:4313

import { createCipheriv, createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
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

const ENCRYPT_KEY = 'p19-batch44-dev-only-encrypt-key';
const VERIFY_TOKEN = 'p19-batch44-dev-only-verify-token';
const APP_ID = 'cli_p19_batch44';
const BOT_OPEN_ID = 'ou_bot_p19_batch44';
const CORP_ID = 'corp_p19_b44';
const SENDER_OPEN_ID = 'ou_p19_b44_member';
const USER_ID = 'p19-b44-user';
const USER_EMAIL = 'p19-b44@keeco.local';
const TIMESTAMP = '1700000001';
const NONCE = 'n0nce44';

const sign = (body) =>
  createHash('sha256').update(`${TIMESTAMP}${NONCE}${ENCRYPT_KEY}${body}`, 'utf8').digest('hex');

/** Legacy encryptForTest vector: AES-256-CBC, fixed iv, PKCS#7 (batch 34). */
function encryptForTest(plaintext) {
  const key = createHash('sha256').update(ENCRYPT_KEY, 'utf8').digest();
  const data = Buffer.from(plaintext, 'utf8');
  const padding = 16 - (data.length % 16);
  const padded = Buffer.concat([data, Buffer.alloc(padding, padding)]);
  const iv = Buffer.from('0123456789abcdef', 'utf8');
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([iv, cipher.update(padded), cipher.final()]).toString('base64');
}

function encryptedEnvelope(plaintext) {
  return JSON.stringify({ encrypt: encryptForTest(plaintext) });
}

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

function textEvent(eventId, text) {
  return JSON.stringify({
    schema: '2.0',
    header: {
      event_id: eventId,
      event_type: 'im.message.receive_v1',
      tenant_key: CORP_ID,
      app_id: APP_ID,
      token: VERIFY_TOKEN
    },
    event: {
      sender: {
        sender_id: { open_id: SENDER_OPEN_ID },
        sender_type: 'user',
        tenant_key: CORP_ID
      },
      message: {
        chat_id: 'oc_p19_b44',
        chat_type: 'p2p',
        message_type: 'text',
        content: JSON.stringify({ text })
      }
    }
  });
}

async function post(body) {
  const response = await httpFetch(`${url}/integrations/feishu/events`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-lark-request-timestamp': TIMESTAMP,
      'x-lark-request-nonce': NONCE,
      'x-lark-signature': sign(body)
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

  // Enterprise member + durable binding in the local tenant (the
  // local-profile tenant the collaboration service is scoped to).
  await pool.query(
    `INSERT INTO identity_users
       (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
     VALUES ($1, 'local', $2, 'P19 Batch 44 Member', 'active', '[]'::jsonb, 'pbkdf2$sha256$1$61$ab$cd', now(), now())
     ON CONFLICT (id) DO NOTHING`,
    [USER_ID, USER_EMAIL]
  );
  await pool.query(
    `INSERT INTO identity_external_identities
       (id, identity_user_id, legacy_user_id, provider, open_id, union_id, email_snapshot,
        display_name_snapshot, external_org_id, bound_at)
     VALUES ('p19-b44-binding', $1, '', 'feishu', $2, '', $3, 'batch 44 member', '', now())
     ON CONFLICT (provider, open_id) DO UPDATE SET identity_user_id = EXCLUDED.identity_user_id`,
    [USER_ID, SENDER_OPEN_ID, USER_EMAIL]
  );
  await pool.query(
    `INSERT INTO channel_credentials
       (tenant_id, provider, app_id, bot_open_id, encrypt_key, verification_token, group_mentions)
     VALUES ('local', 'feishu', $1, $2, $3, $4, false)`,
    [APP_ID, BOT_OPEN_ID, ENCRYPT_KEY, VERIFY_TOKEN]
  );
  // No enterprise mapping row at all: the signed event is authentic but the
  // sender resolves to nothing — ignored, never provisioned.
  await pool.query(
    `DELETE FROM enterprise_auth_settings WHERE tenant_id = 'local' AND provider = 'feishu'`
  );

  const unmapped = await post(
    encryptedEnvelope(textEvent('evt_b44_1', 'hello before org mapping'))
  );
  check(
    unmapped.status === 200 &&
      unmapped.json?.['accepted'] === true &&
      unmapped.json?.['status'] === 'ignored' &&
      unmapped.json?.['reason'] === 'identity_unbound',
    `unmapped corp: ${unmapped.status} ${JSON.stringify(unmapped.json).slice(0, 160)}`
  );

  // Disabled mapping: still unbound.
  await pool.query(
    `INSERT INTO enterprise_auth_settings (tenant_id, provider, enabled, corp_id, client_id)
     VALUES ('local', 'feishu', false, $1, 'cli_b44')`,
    [CORP_ID]
  );
  const disabled = await post(
    encryptedEnvelope(textEvent('evt_b44_2', 'hello with disabled mapping'))
  );
  check(
    disabled.status === 200 &&
      disabled.json?.['status'] === 'ignored' &&
      disabled.json?.['reason'] === 'identity_unbound',
    `disabled mapping: ${disabled.status} ${JSON.stringify(disabled.json).slice(0, 160)}`
  );

  // Enabled mapping: the enterprise ResolveActor branch resolves the corp to
  // the tenant, confirms the binding and the active user, and P12 admits.
  await pool.query(
    `UPDATE enterprise_auth_settings SET enabled = true WHERE tenant_id = 'local' AND provider = 'feishu'`
  );
  const admitted = await post(
    encryptedEnvelope(textEvent('evt_b44_3', 'hello from the enterprise member'))
  );
  // (The script is re-runnable: the first admission may itself replay a
  // prior run with created=false; the redelivery below pins the
  // exact-replay contract — same run, created=false.)
  check(
    admitted.status === 200 &&
      admitted.json?.['accepted'] === true &&
      admitted.json?.['status'] === 'admitted' &&
      typeof admitted.json?.['sessionId'] === 'string' &&
      typeof admitted.json?.['conversationId'] === 'string',
    `admission: ${admitted.status} ${JSON.stringify(admitted.json).slice(0, 200)}`
  );

  // An authentic event from a sender with no binding is ignored, not admitted.
  const stranger = await post(
    encryptedEnvelope(
      textEvent('evt_b44_4', 'hello from a stranger').replace(SENDER_OPEN_ID, 'ou_p19_b44_stranger')
    )
  );
  check(
    stranger.status === 200 &&
      stranger.json?.['status'] === 'ignored' &&
      stranger.json?.['reason'] === 'identity_unbound',
    `unbound sender: ${stranger.status} ${JSON.stringify(stranger.json).slice(0, 160)}`
  );

  // Provider redelivery replays the command: same run, created=false.
  const redelivery = await post(
    encryptedEnvelope(textEvent('evt_b44_3', 'hello from the enterprise member'))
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
    .query(`DELETE FROM enterprise_auth_settings WHERE tenant_id = 'local' AND provider = 'feishu'`)
    .catch(() => {});
  await pool
    .query(
      `DELETE FROM identity_external_identities WHERE provider = 'feishu' AND open_id LIKE 'ou_p19_b44%'`
    )
    .catch(() => {});
  await pool.query(`DELETE FROM identity_sessions WHERE user_id = '${USER_ID}'`).catch(() => {});
  await pool.query(`DELETE FROM identity_users WHERE id = '${USER_ID}'`).catch(() => {});
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'feishu'`).catch(() => {});
  await pool.end();
}

if (failures > 0) {
  console.error(`batch 44: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 44: enterprise corp-tenant mapping live-verified (signed feishu event → enabled corp mapping → enterprise ResolveActor → P12 conversation admission + redelivery replay)'
);
