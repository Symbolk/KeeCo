import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 39 — the REAL telegram channel adapter live on the
// assembled stack: a fidelity port of the legacy Go plugin
// (plugins/builtin/channel/telegram). Telegram updates arrive as plain JSON;
// the legacy plugin verifies NOTHING on decode (real deployments rely on the
// bot-token secret path segment, which the host webhook does not expose) —
// this port keeps that behavior verbatim rather than inventing a check
// legacy never had. A binding code (/start <hex>, checked BEFORE the
// group/private policy) is detected and reported bounded (the identity
// binding plane is the P01 gap — never acknowledged as bound). Credentials
// come from the database plane (app_id = BotToken, the legacy AccountID).
// The script seeds a DEV-ONLY row (throwaway value, deleted on exit) and
// drives:
//
//   no row            → 503 channel_event_unavailable (fail closed)
//   private message   → decodes unsigned; unbound sender 200 ignored identity_unbound (batch 42)
//   bot sender        → 200 ignored unsupported_update (legacy policy)
//   group text        → 200 ignored group_requires_mention
//   binding code      → 400 channel_binding_rejected (live code store, unissued code)
//   no verifier       → 404 channel_not_registered on the echo route
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch39-telegram-adapter.mjs \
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

const BOT_TOKEN = 'p19_batch39_dev_only_telegram_bot_token_live';

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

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

  const message = updateBody({
    message: {
      message_id: 1,
      from: { id: 710, is_bot: false },
      chat: { id: 710, type: 'private' },
      text: 'hello from the live telegram adapter'
    }
  });

  // Unconfigured: the registered adapter fails closed.
  const unconfigured = await postEvents(message);
  check(
    unconfigured.status === 503 &&
      unconfigured.json?.['error']?.['code'] === 'channel_event_unavailable',
    `unconfigured: ${unconfigured.status} ${JSON.stringify(unconfigured.json).slice(0, 160)}`
  );

  await pool.query(
    `INSERT INTO channel_credentials
       (tenant_id, provider, app_id)
     VALUES ('local', 'telegram', $1)`,
    [BOT_TOKEN]
  );

  // A plain private message decodes (legacy verifies nothing); the wired
  // identity resolver reports the unbound sender as ignored (batch 42),
  // never a fabricated session.
  const admitted = await postEvents(message);
  check(
    admitted.status === 200 &&
      admitted.json?.['accepted'] === true &&
      admitted.json?.['status'] === 'ignored' &&
      admitted.json?.['reason'] === 'identity_unbound',
    `message identity unbound: ${admitted.status} ${JSON.stringify(admitted.json).slice(0, 160)}`
  );

  // A bot sender is ignored per legacy policy.
  const bot = await postEvents(
    updateBody({
      message: {
        message_id: 2,
        from: { id: 711, is_bot: true },
        chat: { id: 711, type: 'private' },
        text: 'echo'
      }
    })
  );
  check(
    bot.status === 200 &&
      bot.json?.['status'] === 'ignored' &&
      bot.json?.['reason'] === 'unsupported_update',
    `bot ignored: ${bot.status} ${JSON.stringify(bot.json).slice(0, 160)}`
  );

  // A group text without a binding code is ignored (group_requires_mention).
  const group = await postEvents(
    updateBody({
      message: {
        message_id: 3,
        from: { id: 710, is_bot: false },
        chat: { id: -100710, type: 'supergroup' },
        text: 'hello group'
      }
    })
  );
  check(
    group.status === 200 &&
      group.json?.['status'] === 'ignored' &&
      group.json?.['reason'] === 'group_requires_mention',
    `group ignored: ${group.status} ${JSON.stringify(group.json).slice(0, 160)}`
  );

  // An unissued binding code is rejected (batch 42 wired binder: the code
  // store is live on the acceptance stack, so this is a real rejection) —
  // and the binding check precedes the group policy (legacy order).
  const binding = await postEvents(
    updateBody({
      message: {
        message_id: 4,
        from: { id: 710, is_bot: false },
        chat: { id: -100710, type: 'supergroup' },
        text: '/start a1b2c3'
      }
    })
  );
  check(
    binding.status === 400 && binding.json?.['error']?.['code'] === 'channel_binding_rejected',
    `binding rejected: ${binding.status} ${JSON.stringify(binding.json).slice(0, 160)}`
  );

  // Telegram has no console URL-verification surface in legacy: the echo
  // route stays 404 channel_not_registered.
  const verify = await httpFetch(`${url}/integrations/events?provider=telegram`);
  const verifyJson = await verify.json();
  check(
    verify.status === 404 && verifyJson?.['error']?.['code'] === 'channel_not_registered',
    `no verifier: ${verify.status} ${JSON.stringify(verifyJson).slice(0, 160)}`
  );

  // Malformed JSON is an invalid event, not an admission.
  const malformed = await postEvents('{not json');
  check(
    malformed.status === 400 && malformed.json?.['error']?.['code'] === 'invalid_channel_event',
    `malformed: ${malformed.status} ${JSON.stringify(malformed.json).slice(0, 160)}`
  );
} finally {
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`).catch(() => {});
  await pool.end();
}

if (failures > 0) {
  console.error(`batch 39: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 39: legacy-fidelity telegram adapter live-verified (unsigned decode, ignored policies, unbound ignored + rejected binding, absent verifier)'
);
