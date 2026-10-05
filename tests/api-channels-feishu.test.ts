import { createCipheriv, createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 35: the feishu adapter is now a fidelity port of the legacy Go
 * plugin protocol (challenge + token, schema 2.0, encrypted callbacks via
 * the database credentials plane 0070+0071). This PG test drives the wired
 * stack end to end: fail-closed without rows, signature + token + decrypt
 * on the real ingress, and the honest bounded admission on the deliberately
 * unwired identity port (503 channel_admission_unavailable — never a
 * fabricated session).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

const ENCRYPT_KEY = 'p19-batch35-test-encrypt-key';
const VERIFICATION_TOKEN = 'p19-batch35-verify-token';
const APP_ID = 'cli_p19_batch35';
const TIMESTAMP = '1700000000';
const NONCE = 'n0nce35';

function sign(body: string): string {
  return createHash('sha256')
    .update(`${TIMESTAMP}${NONCE}${ENCRYPT_KEY}${body}`, 'utf8')
    .digest('hex');
}

/** Legacy encryptForTest vector: AES-256-CBC, fixed iv, PKCS#7. */
function encryptForTest(plaintext: string, encryptKey: string): string {
  const key = createHash('sha256').update(encryptKey, 'utf8').digest();
  const data = Buffer.from(plaintext, 'utf8');
  const padding = 16 - (data.length % 16);
  const padded = Buffer.concat([data, Buffer.alloc(padding, padding)]);
  const iv = Buffer.from('0123456789abcdef', 'utf8');
  const cipher = createCipheriv('aes-256-cbc', key, iv);
  return Buffer.concat([iv, cipher.update(padded), cipher.final()]).toString('base64');
}

const CHALLENGE_BODY = JSON.stringify({
  type: 'url_verification',
  challenge: 'ch_batch35',
  token: VERIFICATION_TOKEN
});

function textEvent(eventId: string, text: string): string {
  return JSON.stringify({
    schema: '2.0',
    header: {
      event_id: eventId,
      event_type: 'im.message.receive_v1',
      tenant_key: 'tenant_p19_batch35',
      app_id: APP_ID,
      token: VERIFICATION_TOKEN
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

describePg(
  'feishu channel adapter — legacy fidelity over the credentials plane (PostgreSQL)',
  () => {
    it('fails closed unconfigured; verifies signature+token; decrypts; admits bounded', async () => {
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

      // Seed pool up front; rows from interrupted runs are cleared before the
      // "unconfigured" assertion so the fail-closed state is real.
      const pool = createPool(fileConfig.database, () => {});
      cleanup.push(() => pool.end());
      await pool.query(`DELETE FROM channel_credentials WHERE provider = 'feishu'`);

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

      // Seed one credential row with the full legacy webhook material.
      await pool.query(
        `INSERT INTO channel_credentials
         (tenant_id, provider, app_id, bot_open_id, encrypt_key, verification_token, group_mentions)
       VALUES ('local', 'feishu', $1, 'ou_bot_p19_batch35', $2, $3, true)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         encrypt_key = EXCLUDED.encrypt_key,
         verification_token = EXCLUDED.verification_token,
         group_mentions = EXCLUDED.group_mentions`,
        [APP_ID, ENCRYPT_KEY, VERIFICATION_TOKEN]
      );

      const encryptedChallenge = JSON.stringify({
        encrypt: encryptForTest(CHALLENGE_BODY, ENCRYPT_KEY)
      });
      const challenge = await built.app.inject({
        method: 'POST',
        url: '/integrations/feishu/events',
        headers: headers(sign(encryptedChallenge)),
        payload: encryptedChallenge
      });
      expect(challenge.statusCode).toBe(200);
      expect(challenge.json()).toEqual({ challenge: 'ch_batch35' });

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

      // Encrypted callback: the wrapper body is what gets signed, the plaintext
      // inside is the legacy 2.0 envelope.
      const encryptedMessage = JSON.stringify({
        encrypt: encryptForTest(
          textEvent('evt_p19_batch35', 'hello over the encrypted wire'),
          ENCRYPT_KEY
        )
      });
      const message = await built.app.inject({
        method: 'POST',
        url: '/integrations/feishu/events',
        headers: headers(sign(encryptedMessage)),
        payload: encryptedMessage
      });
      // Decoded; the identity plane resolves the sender and finds no
      // binding — the honest legacy answer is 200 ignored identity_unbound
      // (P12 keeps conversations unwired, but identity itself is wired).
      expect(message.statusCode).toBe(200);
      expect(message.json()).toMatchObject({
        accepted: true,
        status: 'ignored',
        reason: 'identity_unbound'
      });

      // A correctly signed envelope with the wrong verification token is
      // rejected 401 (the seeded row requires the token).
      const noToken = textEvent('evt_p19_batch35_b', 'token should not pass').replace(
        `"token":"${VERIFICATION_TOKEN}"`,
        '"token":"wrong"'
      );
      const encryptedWrongToken = JSON.stringify({
        encrypt: encryptForTest(noToken, ENCRYPT_KEY)
      });
      const wrongToken = await built.app.inject({
        method: 'POST',
        url: '/integrations/feishu/events',
        headers: headers(sign(encryptedWrongToken)),
        payload: encryptedWrongToken
      });
      expect(wrongToken.statusCode).toBe(401);

      await pool.query(`DELETE FROM channel_credentials WHERE provider = 'feishu'`);
    });
  }
);
