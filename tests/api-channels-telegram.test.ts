import { afterEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 39: the telegram adapter is a fidelity port of the legacy Go
 * plugin (decode + send; no URL-verification surface). This PG test drives
 * the wired stack: fail-closed without rows, the unsigned JSON ingress over
 * the real seam (legacy verifies nothing), the bounded binding boundary
 * (P01 gap), the honest bounded admission on the unwired identity port, and
 * the absent verifier (admin-console echo stays 404 for telegram).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

const BOT_TOKEN = 'p19_batch39_dev_only_telegram_bot_token';

function updateBody(document: Record<string, unknown>): string {
  return JSON.stringify({ update_id: 4200, ...document });
}

describePg(
  'telegram channel adapter — legacy fidelity over the credentials plane (PostgreSQL)',
  () => {
    it('fails closed unconfigured; decodes unsigned; binds bounded; admits bounded; no verifier', async () => {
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
      await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`);

      const message = updateBody({
        message: {
          message_id: 1,
          from: { id: 71, is_bot: false },
          chat: { id: 71, type: 'private' },
          text: 'hello from telegram'
        }
      });

      // Unconfigured: the registered adapter fails closed.
      const unconfigured = await built.app.inject({
        method: 'POST',
        url: '/integrations/telegram/events',
        headers: { 'content-type': 'application/json' },
        payload: message
      });
      expect(unconfigured.statusCode).toBe(503);
      expect((unconfigured.json() as { error: { code: string } }).error.code).toBe(
        'channel_event_unavailable'
      );

      await pool.query(
        `INSERT INTO channel_credentials
         (tenant_id, provider, app_id)
       VALUES ('local', 'telegram', $1)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET app_id = EXCLUDED.app_id`,
        [BOT_TOKEN]
      );

      // A plain private message decodes (legacy verifies nothing); the wired
      // identity plane finds no binding — 200 ignored identity_unbound.
      const admitted = await built.app.inject({
        method: 'POST',
        url: '/integrations/telegram/events',
        headers: { 'content-type': 'application/json' },
        payload: message
      });
      expect(admitted.statusCode).toBe(200);
      expect(admitted.json()).toMatchObject({
        accepted: true,
        status: 'ignored',
        reason: 'identity_unbound'
      });

      // A binding code is detected and reported bounded — the test profile
      // has no Redis, so the code store (and with it the binder) is unwired
      // and the branch keeps its legacy 503 (never acknowledged as bound).
      const binding = await built.app.inject({
        method: 'POST',
        url: '/integrations/telegram/events',
        headers: { 'content-type': 'application/json' },
        payload: updateBody({
          message: {
            message_id: 2,
            from: { id: 71, is_bot: false },
            chat: { id: 71, type: 'private' },
            text: '/start abcd'
          }
        })
      });
      expect(binding.statusCode).toBe(503);
      expect((binding.json() as { error: { code: string } }).error.code).toBe(
        'channel_binding_unavailable'
      );

      // A bot sender is ignored per legacy policy.
      const bot = await built.app.inject({
        method: 'POST',
        url: '/integrations/telegram/events',
        headers: { 'content-type': 'application/json' },
        payload: updateBody({
          message: {
            message_id: 3,
            from: { id: 72, is_bot: true },
            chat: { id: 72, type: 'private' },
            text: 'echo'
          }
        })
      });
      expect(bot.statusCode).toBe(200);
      expect(bot.json()).toMatchObject({
        accepted: true,
        status: 'ignored',
        reason: 'unsupported_update'
      });

      // Telegram has no console URL-verification surface in legacy: the echo
      // route stays 404 channel_not_registered.
      const verify = await built.app.inject({
        method: 'GET',
        url: '/integrations/events?provider=telegram'
      });
      expect(verify.statusCode).toBe(404);
      expect((verify.json() as { error: { code: string } }).error.code).toBe(
        'channel_not_registered'
      );

      await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`);
    });
  }
);
