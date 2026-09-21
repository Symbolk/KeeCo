import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 34: the first REAL channel adapter on the registry seam. The
 * feishu decoder verifies the Lark callback signature
 * (sha256_hex(timestamp + nonce + encrypt_key + raw body)) against the
 * database credentials plane (0070), echoes the url_verification challenge,
 * and normalizes text messages. Without a credential row the adapter fails
 * closed (503 channel_event_unavailable) — registering the adapter never
 * widens the admitted set.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

const ENCRYPT_KEY = 'p19-batch34-test-encrypt-key';
const TIMESTAMP = '1700000000';
const NONCE = 'n0nce';

function sign(body: string): string {
  return createHash('sha256')
    .update(`${TIMESTAMP}${NONCE}${ENCRYPT_KEY}${body}`, 'utf8')
    .digest('hex');
}

const CHALLENGE_BODY = JSON.stringify({ type: 'url_verification', challenge: 'ch_batch34' });
const MESSAGE_BODY = JSON.stringify({
  type: 'im.message.receive_v1',
  uuid: 'evt_batch34',
  event: {
    sender: { sender_id: { open_id: 'ou_batch34' } },
    message: {
      message_id: 'om_batch34',
      chat_id: 'oc_batch34',
      message_type: 'text',
      content: JSON.stringify({ text: 'hello from feishu' })
    }
  }
});

describePg('feishu channel adapter over the credentials plane (PostgreSQL)', () => {
  it('fails closed without credentials, verifies signatures, echoes challenges, decodes messages', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const identity = new IdentityService({
      store: new InMemoryIdentityStore(),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'member@example.com',
      displayName: 'Member',
      password: 'member-password-1'
    });
    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database
    });
    const built = await buildApp(config, { identity });
    cleanup.push(() => built.app.close());

    const headers = (signature: string) => ({
      'x-lark-request-timestamp': TIMESTAMP,
      'x-lark-request-nonce': NONCE,
      'x-lark-signature': signature,
      'content-type': 'application/json'
    });

    // No credential row: the registered adapter fails closed.
    const unconfigured = await built.app.inject({
      method: 'POST',
      url: '/integrations/feishu/events',
      headers: headers(sign(CHALLENGE_BODY)),
      payload: CHALLENGE_BODY
    });
    expect(unconfigured.statusCode).toBe(503);
    expect((unconfigured.json() as { error: { code: string } }).error.code).toBe(
      'channel_event_unavailable'
    );

    // Seed one credential row (dev test value, never a real secret).
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await pool.query(
      `INSERT INTO channel_credentials (tenant_id, provider, app_id, bot_open_id, encrypt_key)
       VALUES ('local', 'feishu', 'cli_batch34', 'ou_bot_batch34', $1)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET encrypt_key = EXCLUDED.encrypt_key`,
      [ENCRYPT_KEY]
    );

    const challenge = await built.app.inject({
      method: 'POST',
      url: '/integrations/feishu/events',
      headers: headers(sign(CHALLENGE_BODY)),
      payload: CHALLENGE_BODY
    });
    expect(challenge.statusCode).toBe(200);
    expect(challenge.json()).toEqual({ challenge: 'ch_batch34' });

    const badSignature = await built.app.inject({
      method: 'POST',
      url: '/integrations/feishu/events',
      headers: headers('0'.repeat(64)),
      payload: CHALLENGE_BODY
    });
    expect(badSignature.statusCode).toBe(401);
    expect((badSignature.json() as { error: { code: string } }).error.code).toBe(
      'channel_event_unauthorized'
    );

    // A correctly signed text message decodes; admission then fails bounded
    // on the deliberately unwired identity port (503
    // channel_admission_unavailable) — never a fabricated session.
    const message = await built.app.inject({
      method: 'POST',
      url: '/integrations/feishu/events',
      headers: headers(sign(MESSAGE_BODY)),
      payload: MESSAGE_BODY
    });
    expect(message.statusCode).toBe(503);
    expect((message.json() as { error: { code: string } }).error.code).toBe(
      'channel_admission_unavailable'
    );

    await pool.query(`DELETE FROM channel_credentials WHERE provider = 'feishu'`);
  });
});
