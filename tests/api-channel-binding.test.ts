import { afterEach, describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  ChannelBindingService,
  IdentityService,
  InMemoryChannelBindingCodeStore,
  LoginThrottle,
  PgExternalIdentityBindingRepository,
  PgIdentityStore
} from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * P19 batch 42: the P01 channel binding plane is wired end to end — issue
 * endpoint (real code over the session), webhook binding branch (real bind
 * through the decoded binding descriptor), and admission identity
 * resolution (bound sender passes the identity gate; P12 keeps the
 * conversation starter bounded). The test profile substitutes the in-memory
 * code store for the Redis one (the production composition requires Redis;
 * the Redis store itself is covered by its own integration suite).
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

const BOT_TOKEN = 'p19_batch42_dev_only_telegram_bot_token';

function updateBody(text: string): string {
  return JSON.stringify({
    update_id: 4400,
    message: {
      message_id: 1,
      from: { id: 710, is_bot: false },
      chat: { id: 710, type: 'private' },
      text
    }
  });
}

function sessionCookie(response: { headers: Record<string, unknown> }): string {
  const header = response.headers['set-cookie'];
  const value = Array.isArray(header) ? header[0] : header;
  expect(typeof value).toBe('string');
  return value as string;
}

describePg('channel identity binding plane wired end to end (PostgreSQL)', () => {
  it('issues a code, binds through the webhook, rejects replay, and admits the identity gate', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const setup = createPool(fileConfig.database, () => {});
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
    } finally {
      await setup.end();
    }
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());

    const identity = new IdentityService({
      store: new PgIdentityStore(pool),
      tenantId: 'local',
      sessionTtlMs: 8 * 3_600_000,
      rememberMeTtlMs: 30 * 86_400_000,
      throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
    });
    await identity.createUser({
      email: 'binding@example.com',
      displayName: 'Binding User',
      password: 'binding-password-1'
    });

    const credentialReader = {
      credentialById: async (tenantId: string, userId: string) => {
        const result = await pool.query(
          `SELECT id, tenant_id, status FROM identity_users WHERE id = $1 AND tenant_id = $2`,
          [userId, tenantId]
        );
        const row = result.rows[0];
        return row === undefined
          ? null
          : {
              userId: String(row['id']),
              tenantId: String(row['tenant_id']),
              status: String(row['status'])
            };
      }
    };
    const bindingService = new ChannelBindingService({
      codes: new InMemoryChannelBindingCodeStore(),
      bindings: new PgExternalIdentityBindingRepository(pool),
      users: credentialReader,
      audit: {
        record: async (entry) => {
          await pool.query(
            `INSERT INTO identity_audit_log
               (tenant_id, actor_user_id, action, resource_type, resource_id, payload, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, now())`,
            [
              entry.tenantId ?? '',
              entry.actorUserId ?? '',
              entry.action,
              entry.resourceType,
              entry.resourceId,
              JSON.stringify(entry.payload)
            ]
          );
        }
      }
    });
    const binder = {
      bindChannelIdentity: (
        provider: string,
        providerUserId: string,
        displayName: string,
        code: string
      ) => bindingService.bind(provider, providerUserId, displayName, code)
    };

    const config = configSchema.parse({
      logging: { level: 'silent' },
      database: fileConfig.database,
      // The model-gateway (credentials live encrypted in the database) — the
      // catalog routes this suite seeds through exist only with the master key.
      secrets: { masterKey: 'AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA=' }
    });
    const built = await buildApp(config, {
      identity,
      channelBinder: binder,
      channelBindingIssuer: bindingService
    });
    cleanup.push(() => built.app.close());

    await pool.query(
      `INSERT INTO channel_credentials
         (tenant_id, provider, app_id)
       VALUES ('local', 'telegram', $1)
       ON CONFLICT (tenant_id, provider) DO UPDATE SET app_id = EXCLUDED.app_id`,
      [BOT_TOKEN]
    );
    cleanup.push(async () => {
      await pool.query(`DELETE FROM channel_credentials WHERE provider = 'telegram'`);
      await pool.query(`DELETE FROM identity_external_identities WHERE provider = 'telegram'`);
      await pool.query(
        `DELETE FROM identity_sessions WHERE user_id IN (SELECT id FROM identity_users WHERE email IN ('binding@example.com', 'binding-2@example.com'))`
      );
      await pool.query(
        `DELETE FROM identity_users WHERE email IN ('binding@example.com', 'binding-2@example.com')`
      );
    });

    // Sign in through the real login flow.
    const login = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'binding@example.com', password: 'binding-password-1' }
    });
    expect(login.statusCode).toBe(200);
    const cookie = sessionCookie(login);
    const activated = await built.app.inject({
      method: 'POST',
      url: '/api/v1/auth/active',
      headers: { cookie },
      payload: { surface: 'app', tenantId: 'local' }
    });
    expect(activated.statusCode).toBe(200);

    // Unified conversation admission pins a model binding at ACCEPT time (the
    // model authority is part of admission, not just execution), and the
    // channel lane's service actor resolves the tenant-shared default — the
    // workspace default. Seed exactly that: grant the catalog-admin role this
    // seeding needs, then publish ONE ownerless enabled provider+model.
    const adminRow = await pool.query<{ id: string }>(
      `SELECT id FROM identity_users WHERE tenant_id = 'local' AND email = 'binding@example.com'`
    );
    const adminId = adminRow.rows[0]?.id;
    if (!adminId) throw new Error('binding user missing');
    await pool.query(`UPDATE identity_users SET roles = '["tenant_admin"]'::jsonb WHERE id = $1`, [
      adminId
    ]);
    await pool.query(
      `INSERT INTO identity_user_roles (user_id, role_id)
       SELECT $1, r.id FROM identity_roles r WHERE r.code = 'tenant_admin'
       ON CONFLICT DO NOTHING`,
      [adminId]
    );
    const seedProvider = await built.app.inject({
      method: 'POST',
      url: '/api/v1/model-providers',
      headers: { cookie },
      payload: {
        providerKey: 'binding-seed',
        name: 'Binding Seed',
        baseUrl: 'http://127.0.0.1:9/v1',
        apiKey: 'fixture-key'
      }
    });
    expect(seedProvider.statusCode, seedProvider.body).toBe(201);
    const seedModel = await built.app.inject({
      method: 'POST',
      url: '/api/v1/models',
      headers: { cookie },
      payload: {
        providerId: seedProvider.json().data.id,
        modelId: 'binding-default',
        upstreamModelId: 'binding-upstream',
        displayName: 'Binding Default'
      }
    });
    expect(seedModel.statusCode, seedModel.body).toBe(201);
    cleanup.push(async () => {
      await pool.query(
        `DELETE FROM model_routes WHERE provider_id IN
           (SELECT id FROM model_providers WHERE provider_key = 'binding-seed')`
      );
      await pool.query(
        `DELETE FROM models WHERE provider_id IN
           (SELECT id FROM model_providers WHERE provider_key = 'binding-seed')`
      );
      await pool.query(`DELETE FROM model_providers WHERE provider_key = 'binding-seed'`);
    });

    // Issue a single-use, ten-minute code (legacy wire contract).
    const issue = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/channel-bindings/issue',
      headers: { cookie },
      payload: { provider: 'telegram' }
    });
    expect(issue.statusCode).toBe(200);
    const issued = issue.json() as { provider: string; code: string; expiresInSeconds: number };
    expect(issued.provider).toBe('telegram');
    expect(issued.code).toMatch(/^[0-9a-f]{10}$/);
    expect(issued.expiresInSeconds).toBe(600);

    // Enterprise providers never issue codes through this surface.
    const enterprise = await built.app.inject({
      method: 'POST',
      url: '/api/self/v1/channel-bindings/issue',
      headers: { cookie },
      payload: { provider: 'feishu' }
    });
    expect(enterprise.statusCode).toBe(400);
    expect((enterprise.json() as { error: { code: string } }).error.code).toBe(
      'channel_binding_invalid'
    );

    // The unbound sender is ignored by the (now wired) identity gate.
    const unbound = await built.app.inject({
      method: 'POST',
      url: '/integrations/telegram/events',
      headers: { 'content-type': 'application/json' },
      payload: updateBody('hello before binding')
    });
    expect(unbound.statusCode).toBe(200);
    expect(unbound.json()).toMatchObject({ status: 'ignored', reason: 'identity_unbound' });

    // Send the code to the bot: the webhook binding branch binds it.
    const bound = await built.app.inject({
      method: 'POST',
      url: '/integrations/telegram/events',
      headers: { 'content-type': 'application/json' },
      payload: updateBody(`/start ${issued.code}`)
    });
    expect(bound.statusCode).toBe(200);
    expect(bound.json()).toMatchObject({ accepted: true, provider: 'telegram', status: 'bound' });

    // The code is single-use: replay is rejected, not double-bound.
    const replay = await built.app.inject({
      method: 'POST',
      url: '/integrations/telegram/events',
      headers: { 'content-type': 'application/json' },
      payload: updateBody(`/start ${issued.code}`)
    });
    expect(replay.statusCode).toBe(400);
    expect((replay.json() as { error: { code: string } }).error.code).toBe(
      'channel_binding_rejected'
    );

    // The bound sender passes the identity gate and P12 admits into a real
    // conversation: the channel session is the collaboration id, the run is
    // the conversation id, and a provider redelivery (same message id) is an
    // exact command replay — same run, created=false.
    const admitted = await built.app.inject({
      method: 'POST',
      url: '/integrations/telegram/events',
      headers: { 'content-type': 'application/json' },
      payload: updateBody('hello after binding')
    });
    expect(admitted.statusCode, admitted.body).toBe(200);
    expect(admitted.json()).toMatchObject({
      accepted: true,
      status: 'admitted',
      created: true
    });
    const admission = admitted.json() as {
      sessionId: string;
      conversationId: string;
    };
    expect(admission.sessionId.startsWith('channel-session-')).toBe(true);
    expect(admission.conversationId.length).toBeGreaterThan(0);

    const redelivery = await built.app.inject({
      method: 'POST',
      url: '/integrations/telegram/events',
      headers: { 'content-type': 'application/json' },
      payload: updateBody('hello after binding')
    });
    expect(redelivery.statusCode).toBe(200);
    expect(redelivery.json()).toMatchObject({
      accepted: true,
      status: 'admitted',
      created: false,
      sessionId: admission.sessionId,
      conversationId: admission.conversationId
    });

    // The bind was audited within the issuing tenant's scope.
    const audit = await pool.query(
      `SELECT action, tenant_id, actor_user_id FROM identity_audit_log
       WHERE action = 'identity.channel_binding.bind' AND resource_id = 'telegram:710'
       ORDER BY created_at DESC LIMIT 1`
    );
    expect(audit.rows[0]).toBeDefined();
    expect(String(audit.rows[0]['tenant_id'])).toBe('local');
  });
});
