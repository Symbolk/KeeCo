import { afterEach, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { configSchema, loadConfig } from '@keeco/config';
import { openMigratedTestPool, boundedTestDatabase } from './helpers/bounded-test-database.js';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { defaultCompanionSettings } from '@keeco/contracts';
import { COMPANION_GOAL_PREPARE_MAX_BYTES } from '@keeco/h2h';
import { buildApp } from '../apps/api/src/app.js';
import { accountCookie } from './helpers/account-world.js';
import { migrationSource } from './helpers/companion-migration-source.js';

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});
it.skipIf(!existsSync(process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'))(
  'transfers concurrent SQLite goals through the bounded PG plugin composition with bounded UTF-8 context',
  async () => {
    const base = await loadConfig(
      process.env.KEECO_TEST_DATABASE_CONFIG ?? '.local/test-database.yaml'
    );
    if (!base.database) throw new Error('Independent test database required');
    const pool = await openMigratedTestPool(base.database, cleanup);
    const schema = (await pool.query('SELECT current_schema() AS name')).rows[0].name;
    // The current Web composition requires a second connection for plugin
    // transition ownership; the single-connection profile omits those services.
    const database = boundedTestDatabase({ ...base.database, maxConnections: 2 }, schema);
    const directory = await mkdtemp(join(tmpdir(), 'keeco-goal-transfer-'));
    cleanup.push(() => rm(directory, { force: true, recursive: true }));
    const config = configSchema.parse({
      database,
      artifacts: { directory },
      identity: { cookieName: 'keeco_' + schema },
      logging: { level: 'silent' },
      companionWorkerAuthority: 'isolated-transfer-worker',
      secrets: { masterKey: randomBytes(32).toString('base64') }
    });
    const { app } = await buildApp(config);
    cleanup.push(() => app.close());
    const registration = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: { email: 'resident@example.test', password: 'isolated-resident-password-123' }
    });
    expect(registration.statusCode, registration.body).toBe(201);
    const headers = {
      cookie: accountCookie(registration),
      origin: 'http://localhost',
      host: 'localhost'
    };
    const post = (url: string, payload: object = {}) =>
      app.inject({ method: 'POST', url, headers, payload });
    const provider = await post('/api/v1/model-providers?scope=own', {
      providerKey: 'resident-fixture',
      name: '验收模型',
      baseUrl: 'https://model.example.test/v1',
      apiKey: 'isolated'
    });
    expect(provider.statusCode, provider.body).toBe(201);
    const selected = await post('/api/v1/models?scope=own', {
      providerId: provider.json().data.id,
      modelId: 'resident-fixture',
      name: '验收模型',
      upstreamModelId: 'fixture',
      protocol: 'openai.chat'
    });
    expect(selected.statusCode, selected.body).toBe(201);
    const settings = defaultCompanionSettings();
    settings.enabled = true;
    settings.continuous = true;
    settings.acceptMigratedGoals = true;
    settings.notifications.channels = ['in-app'];
    settings.model = { mode: 'fixed', modelId: selected.json().data.id };
    const saved = await post('/api/v1/personal-companion/settings', {
      expectedRevision: 0,
      settings
    });
    expect(saved.statusCode, saved.body).toBe(200);
    const lookup = await app.inject({ url: '/api/v1/personal-companion', headers });
    expect(lookup.json()).toEqual({ companion: null, handoffs: [] });
    expect((await pool.query('SELECT id FROM sessions')).rows).toEqual([]);
    const issued = await post('/api/v1/account/device-access');
    expect(issued.statusCode, issued.body).toBe(200);
    const code = JSON.parse(
      Buffer.from(
        issued.json().authorizationCode.slice('keeco-connect:'.length),
        'base64url'
      ).toString()
    ).code;
    const deviceKey = randomBytes(32).toString('base64url');
    const enrolled = await app.inject({
      method: 'POST',
      url: '/api/v1/connectors/devices/pairing/consume',
      payload: { code, deviceKey, metadata: { ip: null, userAgent: 'Isolated companion source' } }
    });
    expect(enrolled.statusCode, enrolled.body).toBe(200);

    const path = '/api/v1/device-resources/companion-goals';
    const deviceHeaders = {
      authorization: 'Bearer ' + deviceKey,
      'content-type': 'application/json'
    };
    const send = (action: string, data: object | string) =>
      app.inject({
        method: 'POST',
        url: path + '/' + action,
        headers: deviceHeaders,
        payload: data
      });
    const size = COMPANION_GOAL_PREPARE_MAX_BYTES;
    const oversized = JSON.stringify({ history: '中'.repeat(Math.ceil(size / 3)) });
    expect((await send('prepare', oversized)).statusCode).toBe(413);
    expect((await send('status', { history: '中'.repeat(25_000) })).statusCode).toBe(413);
    let history = '中'.repeat(400_000);
    const forward: typeof fetch = async (url, init) => {
      const action = new URL(String(url)).pathname.split('/').pop()!;
      const result = await send(action, String(init?.body));
      if (result.statusCode >= 500) throw Error(action + ' ' + result.body);
      return new Response(result.body, { status: result.statusCode });
    };
    const makeSource = async (name: string) => {
      const source = await migrationSource(
        join(directory, name + '.sqlite'),
        registration.json().accountId,
        forward,
        deviceKey,
        async () => history
      );
      cleanup.push(() => source.db.close());
      return source;
    };
    const a = await makeSource('a');
    const b = await makeSource('b');
    await expect(a.service.move(a.actor, a.input)).rejects.toThrow(
      'companion_migration_payload_too_large'
    );
    history = '旧会话记录'.repeat(15_000);
    await expect(a.service.move(a.actor, a.input)).rejects.toThrow(
      'companion_cloud_worker_offline'
    );
    expect((await a.db.query('SELECT status,revision FROM session_goals')).rows).toEqual([
      { status: 'active', revision: 0 }
    ]);
    await pool.query('INSERT INTO companion_worker_presence VALUES($1,now())', [
      config.companionWorkerAuthority
    ]);
    // Interrupt activation after the context was accepted but before the goal can be created.
    await pool.query(
      'ALTER TABLE session_goals ADD CONSTRAINT test_interrupt_activation CHECK (false) NOT VALID'
    );
    const interrupted = await Promise.allSettled(
      [a, b].map((source) => source.service.move(source.actor, source.input))
    );
    expect(interrupted.map((result) => result.status)).toEqual(['rejected', 'rejected']);
    const pending = (await pool.query('SELECT * FROM companion_goal_migrations')).rows;
    expect(pending).toHaveLength(2);
    for (const row of pending) {
      expect(row).toMatchObject({ state: 'activating', context_token: expect.any(String) });
      const conflict = await send('prepare', { ...row.manifest, history: '替换内容' });
      expect(conflict.statusCode, conflict.body).toBe(409);
      const status = await send('status', { goalId: row.goal_id, digest: row.digest });
      expect(status.json()).toMatchObject({ state: 'prepared' });
    }
    await pool.query('ALTER TABLE session_goals DROP CONSTRAINT test_interrupt_activation');
    await Promise.all([a, b].map((source) => source.service.move(source.actor, source.input)));
    const transfers = (await pool.query('SELECT * FROM companion_goal_migrations')).rows;
    expect(transfers).toHaveLength(2);
    for (const source of [a, b]) {
      const row = transfers.find((value) => value.goal_id === source.goalId)!;
      expect(row).toMatchObject({
        state: 'active',
        worker_authority: config.companionWorkerAuthority,
        manifest: { history }
      });
      expect(
        (await source.db.query('SELECT state,digest FROM companion_goal_exports')).rows
      ).toEqual([{ state: 'active', digest: row.digest }]);
      const status = await send('status', { goalId: source.goalId, digest: row.digest });
      expect(status.json()).toMatchObject({ state: 'active', goalId: source.goalId });
      await source.service.move(source.actor, source.input);
    }
    expect(
      (await pool.query("SELECT id FROM session_inputs WHERE kind='context'")).rows
    ).toHaveLength(2);
    expect((await pool.query('SELECT id FROM session_goals')).rows).toHaveLength(2);
  },
  120000
);
