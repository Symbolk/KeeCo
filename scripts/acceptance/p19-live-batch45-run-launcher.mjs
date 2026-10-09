import './retired-shared-live-acceptance.mjs';

// P19 acceptance batch 45 — the channel run launcher (legacy
// CollaborationChannelDriver port) with real completion write-back, exercised
// live over the assembled stack:
//
//   bound telegram message → 200 admitted (P12: run is the conversation id)
//   drive loop             → outer run converges to a terminal state
//   completion             → exactly one durable outbox reply (final_reply on
//                            success, failure_notice on a failed run — the
//                            launcher/reply path is identical either way)
//   reconciler             → the admission-registered route goes 'completed'
//                            (restart-recovery machinery verified live)
//   redelivery             → 200 created=false (exact replay), outbox reply
//                            count unchanged (delivery_key dedupe), route
//                            stays completed (no double reply)
//
// Seeding is the batch 42 direct-binding shape (DEV-ONLY telegram credentials
// row, throwaway identity, deleted on exit). The sender id 427145 is unique
// to this script.
//
// Exit 0 = every assertion held.
//
//   KEECO_P19_PASSWORD=<dev system admin password> \
//     node scripts/acceptance/p19-live-batch45-run-launcher.mjs \
//       --url http://127.0.0.1:4313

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

const BOT_TOKEN = 'p19_batch45_dev_only_telegram_bot_token_live';
const SENDER_ID = 427145;
const USER_ID = 'p19-b45-user';
const USER_EMAIL = 'p19-b45@keeco.local';

let failures = 0;
const fail = (message) => {
  failures += 1;
  console.error(`FAIL ${message}`);
};
const check = (condition, message) => {
  if (!condition) fail(message);
};

const sleep = (ms) => new Promise((resolve) => globalThis.setTimeout(resolve, ms));

async function poll(queryFn, timeoutMs, intervalMs = 1500) {
  const start = Date.now();
  for (;;) {
    const value = await queryFn();
    if (value) return value;
    if (Date.now() - start > timeoutMs) return null;
    await sleep(intervalMs);
  }
}

function updateBody(document) {
  return JSON.stringify({ update_id: 4500, ...document });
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

const message = (messageId, text) =>
  updateBody({
    message: {
      message_id: messageId,
      from: { id: SENDER_ID, is_bot: false },
      chat: { id: SENDER_ID, type: 'private' },
      text
    }
  });

let sessionId = '';
let runId = '';

try {
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`);

  // Direct binding seed (batch 42 shape): an active local user bound to the
  // telegram sender id, plus DEV-ONLY telegram credentials.
  await pool.query(
    `INSERT INTO identity_users
       (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
     VALUES ($1, 'local', $2, 'P19 Batch 45 Member', 'active', '[]'::jsonb, 'pbkdf2$sha256$1$61$ab$cd', now(), now())
     ON CONFLICT (id) DO NOTHING`,
    [USER_ID, USER_EMAIL]
  );
  await pool.query(
    `INSERT INTO identity_external_identities
       (id, identity_user_id, legacy_user_id, provider, open_id, union_id, email_snapshot,
        display_name_snapshot, external_org_id, bound_at)
     VALUES ('p19-b45-binding', $1, '', 'telegram', $2, '', $3, 'batch 45 member', '', now())
     ON CONFLICT (provider, open_id) DO UPDATE SET identity_user_id = EXCLUDED.identity_user_id`,
    [USER_ID, String(SENDER_ID), USER_EMAIL]
  );
  await pool.query(
    `INSERT INTO channel_credentials (tenant_id, provider, app_id) VALUES ('local', 'telegram', $1)`,
    [BOT_TOKEN]
  );

  // Admission (re-runnable: a previous run may replay with created=false —
  // the durable machinery below holds for whichever run owns the event).
  const admitted = await postEvents(message(4, 'hello from the run launcher batch'));
  check(
    admitted.status === 200 &&
      admitted.json?.['accepted'] === true &&
      admitted.json?.['status'] === 'admitted' &&
      typeof admitted.json?.['sessionId'] === 'string' &&
      typeof admitted.json?.['conversationId'] === 'string',
    `admission: ${admitted.status} ${JSON.stringify(admitted.json).slice(0, 200)}`
  );
  sessionId = admitted.json?.['sessionId'] ?? '';
  runId = admitted.json?.['conversationId'] ?? '';

  if (runId !== '') {
    // Drive loop + execution pump: the outer run converges to a durable
    // boundary (echo adapter → succeeded; an unreachable configured provider
    // → failed — either terminal state exercises the same reply path).
    const terminal = await poll(async () => {
      const result = await pool.query(`SELECT status FROM collaboration_runs WHERE id = $1`, [
        runId
      ]);
      const status = result.rows[0]?.['status'];
      return ['succeeded', 'partial', 'failed', 'cancelled'].includes(status) ? status : null;
    }, 90_000);
    check(terminal !== null, `run ${runId} reached a terminal state within 90s`);
    console.log(`  run ${runId} terminal state: ${terminal ?? 'TIMEOUT'}`);

    // Exactly one durable reply lands in the outbox for this run.
    const reply = await poll(async () => {
      const result = await pool.query(
        `SELECT kind, state FROM channel_outbound_messages
          WHERE run_id = $1 AND kind IN ('final_reply', 'failure_notice') ORDER BY created_at`,
        [runId]
      );
      return result.rows.length > 0 ? result.rows : null;
    }, 30_000);
    check(
      reply !== null &&
        reply.length === 1 &&
        ['final_reply', 'failure_notice'].includes(reply[0]['kind']),
      `one outbox reply for run ${runId}: ${JSON.stringify(reply)}`
    );
    console.log(`  outbox reply: kind=${reply?.[0]?.['kind']} state=${reply?.[0]?.['state']}`);

    // The admission-registered completion route is drained by the reconciler.
    const route = await poll(async () => {
      const result = await pool.query(
        `SELECT state FROM channel_run_completion_routes WHERE run_id = $1`,
        [runId]
      );
      return result.rows[0]?.['state'] === 'completed' ? 'completed' : null;
    }, 30_000);
    check(route === 'completed', `completion route for run ${runId} reached 'completed'`);

    // Provider redelivery: exact replay, no duplicate reply, route untouched.
    const redelivery = await postEvents(message(4, 'hello from the run launcher batch'));
    check(
      redelivery.status === 200 &&
        redelivery.json?.['status'] === 'admitted' &&
        redelivery.json?.['created'] === false &&
        redelivery.json?.['conversationId'] === runId,
      `redelivery replay: ${redelivery.status} ${JSON.stringify(redelivery.json).slice(0, 200)}`
    );
    await sleep(6000);
    const afterReplay = await pool.query(
      `SELECT count(*)::int AS n FROM channel_outbound_messages
        WHERE run_id = $1 AND kind IN ('final_reply', 'failure_notice')`,
      [runId]
    );
    check(afterReplay.rows[0]?.['n'] === 1, `outbox reply count stays 1 after redelivery`);
    const routeAfterReplay = await pool.query(
      `SELECT state FROM channel_run_completion_routes WHERE run_id = $1`,
      [runId]
    );
    check(
      routeAfterReplay.rows[0]?.['state'] === 'completed',
      `route stays completed after redelivery: ${routeAfterReplay.rows[0]?.['state']}`
    );
  }
} finally {
  if (runId !== '') {
    await pool
      .query(`DELETE FROM channel_outbound_messages WHERE run_id = $1`, [runId])
      .catch(() => {});
    await pool
      .query(`DELETE FROM channel_run_completion_routes WHERE run_id = $1`, [runId])
      .catch(() => {});
    await pool
      .query(`DELETE FROM collaboration_events WHERE collaboration_id = $1`, [sessionId])
      .catch(() => {});
    await pool
      .query(`DELETE FROM collaboration_messages WHERE collaboration_id = $1`, [sessionId])
      .catch(() => {});
    await pool
      .query(`DELETE FROM collaboration_participants WHERE collaboration_id = $1`, [sessionId])
      .catch(() => {});
    await pool.query(`DELETE FROM collaboration_runs WHERE id = $1`, [runId]).catch(() => {});
    await pool.query(`DELETE FROM collaborations WHERE id = $1`, [sessionId]).catch(() => {});
  }
  await pool
    .query(
      `DELETE FROM identity_external_identities WHERE provider = 'telegram' AND open_id = '${SENDER_ID}'`
    )
    .catch(() => {});
  await pool.query(`DELETE FROM identity_sessions WHERE user_id = '${USER_ID}'`).catch(() => {});
  await pool.query(`DELETE FROM identity_users WHERE id = '${USER_ID}'`).catch(() => {});
  await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`).catch(() => {});
  await pool.end();
}

if (failures > 0) {
  console.error(`batch 45: ${failures} failure(s)`);
  process.exit(1);
}
console.log(
  'batch 45: channel run launcher live-verified (admission → drive to terminal → exactly-once outbox reply → route completed → redelivery replay without duplicate reply)'
);
