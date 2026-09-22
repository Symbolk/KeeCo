import { afterEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';
import { wecomEncrypt, wecomSignature } from '../apps/api/src/channels-wecom.js';

/**
 * P19 batch 36: the wecom adapter is a fidelity port of the legacy Go
 * plugin (sorted-sha1 msg_signature, AES-256-CBC CorpID-trailer framing,
 * user:/chat: conversations, decrypted echostr verify). This PG test drives
 * the wired stack end to end: fail-closed without rows, the encrypted
 * callback over the real ingress with query-parameter signatures, the live
 * URL-verification echo, and the honest bounded admission on the
 * deliberately unwired identity port.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

// 43-char console-style key; decodes to 32 bytes with the appended '='.
const AES_KEY = 'p19batch36devonlywecomencodingaeskey0000000';
const CORP_ID = 'ww_p19_batch36';
const TOKEN = 'p19_batch36_callback_token';
const AGENT_ID = 100036;

const INNER_TEXT = `<xml><ToUserName>${CORP_ID}</ToUserName><FromUserName>wm_p19_batch36</FromUserName><CreateTime>1700000001</CreateTime><MsgType>text</MsgType><Content>hello from wecom</Content><MsgId>123456789</MsgId></xml>`;

function signedEnvelope(message: string): { envelope: string; query: Record<string, string> } {
  const ciphertext = wecomEncrypt(AES_KEY, message, CORP_ID);
  return {
    envelope: `<xml><ToUserName>${CORP_ID}</ToUserName><Encrypt>${ciphertext}</Encrypt></xml>`,
    query: {
      timestamp: '1700000001',
      nonce: 'n0nce36',
      msg_signature: wecomSignature(TOKEN, '1700000001', 'n0nce36', ciphertext)
    }
  };
}

describePg(
  'wecom channel adapter — legacy fidelity over the credentials plane (PostgreSQL)',
  () => {
    it('fails closed unconfigured; verifies; echoes the challenge; admits bounded', async () => {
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

      const pool = createPool(fileConfig.database, () => {});
      cleanup.push(() => pool.end());
      await pool.query(`DELETE FROM channel_credentials WHERE provider = 'wecom'`);

      const text = signedEnvelope(INNER_TEXT);

      // Unconfigured: the registered adapter fails closed on decode and verify.
      const unconfigured = await built.app.inject({
        method: 'POST',
        url: `/integrations/wecom/events?timestamp=${text.query['timestamp']}&nonce=${text.query['nonce']}&msg_signature=${text.query['msg_signature']}`,
        headers: { 'content-type': 'application/xml' },
        payload: text.envelope
      });
      expect(unconfigured.statusCode).toBe(503);
      expect((unconfigured.json() as { error: { code: string } }).error.code).toBe(
        'channel_event_unavailable'
      );

      // Seed the full legacy callback material (corp id/token/encoding key/agent).
      await pool.query(
        `INSERT INTO channel_credentials
         (tenant_id, provider, app_id, app_secret, encrypt_key, verification_token, agent_id)
       VALUES ('local', 'wecom', $1, 'dev-only-corp-secret', $2, $3, $4)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         encrypt_key = EXCLUDED.encrypt_key,
         verification_token = EXCLUDED.verification_token,
         agent_id = EXCLUDED.agent_id`,
        [CORP_ID, AES_KEY, TOKEN, AGENT_ID]
      );

      // URL verification: the decrypted echostr is echoed as text/plain.
      const echoCipher = wecomEncrypt(AES_KEY, 'echo_p19_batch36', CORP_ID);
      const echoSig = wecomSignature(TOKEN, '1700000002', 'n0nce36e', echoCipher);
      const verify = await built.app.inject({
        method: 'GET',
        url: `/integrations/events?provider=wecom&echostr=${encodeURIComponent(echoCipher)}&timestamp=1700000002&nonce=n0nce36e&msg_signature=${echoSig}`
      });
      expect(verify.statusCode).toBe(200);
      expect(verify.body).toBe('echo_p19_batch36');

      // Bad signature: 401 before any decrypt side effect.
      const bad = await built.app.inject({
        method: 'POST',
        url:
          '/integrations/wecom/events?timestamp=1700000001&nonce=n0nce36&msg_signature=' +
          '0'.repeat(40),
        headers: { 'content-type': 'application/xml' },
        payload: text.envelope
      });
      expect(bad.statusCode).toBe(401);

      // A correctly signed text message decodes; admission then fails bounded
      // on the deliberately unwired identity port (503
      // channel_admission_unavailable) — never a fabricated session.
      const message = await built.app.inject({
        method: 'POST',
        url: `/integrations/wecom/events?timestamp=${text.query['timestamp']}&nonce=${text.query['nonce']}&msg_signature=${text.query['msg_signature']}`,
        headers: { 'content-type': 'application/xml' },
        payload: text.envelope
      });
      expect(message.statusCode).toBe(503);
      expect((message.json() as { error: { code: string } }).error.code).toBe(
        'channel_admission_unavailable'
      );

      await pool.query(`DELETE FROM channel_credentials WHERE provider = 'wecom'`);
    });
  }
);
