import { revalidateSessionRun } from '../packages/agent-runtime/src/store/session-authorization.js';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { loadConfig, configSchema } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { defaultCompanionSettings } from '@keeco/contracts';
import { CompanionSettingsService } from '@keeco/h2h';
import { PersistentCompanionSettings } from '../apps/api/src/companion-settings.js';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildApp } from '../apps/api/src/app.js';
import { boundedTestDatabase, dropTestSchema } from './helpers/bounded-test-database.js';

it.skipIf(!existsSync('.local/test-database.yaml'))(
  'persists and isolates companion configuration through the real PG migration',
  async () => {
    const config = await loadConfig('.local/test-database.yaml');
    if (!config.database) throw new Error('Independent test database required');
    const schema = 'companion_settings_' + randomBytes(8).toString('hex');
    const database = boundedTestDatabase(config.database, schema);
    const pool = createPool(database, () => {}, schema);
    const directory = await mkdtemp(join(tmpdir(), 'keeco-companion-pg-'));
    let api: Awaited<ReturnType<typeof buildApp>> | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema);
      const account = newEntityId(),
        other = newEntityId();
      await pool.query('INSERT INTO identity_accounts(id) VALUES($1),($2)', [account, other]);
      const store = PersistentCompanionSettings.postgres(pool);
      const settings = defaultCompanionSettings();
      const saved = await store.save(account, { expectedRevision: 0, settings });
      expect(await PersistentCompanionSettings.postgres(pool).read(account)).toEqual(saved);
      expect((await store.read(other)).revision).toBe(0);
      const writes = await Promise.allSettled([
        store.save(account, { expectedRevision: 1, settings }),
        store.save(account, { expectedRevision: 1, settings })
      ]);
      expect(writes.filter((outcome) => outcome.status === 'fulfilled')).toHaveLength(1);
      await expect(store.save(account, { expectedRevision: 1, settings })).rejects.toMatchObject({
        code: 'companion_settings_conflict'
      });
      const beforePause = await store.read(account);
      const pauseService = new CompanionSettingsService(store, null);
      const paused = await pauseService.save(account, {
        expectedRevision: beforePause.revision,
        settings: {
          ...beforePause.settings,
          notifications: { ...beforePause.settings.notifications, paused: true }
        }
      });
      expect(paused.record.executionRevision).toBe(beforePause.executionRevision);
      expect(
        (await PersistentCompanionSettings.postgres(pool).read(account)).settings.notifications
          .paused
      ).toBe(true);
      expect((await store.read(other)).settings.notifications.paused).toBe(false);
      api = await buildApp(
        configSchema.parse({
          database,
          runtime: { authority: schema },
          artifacts: { directory },
          identity: { cookieName: 'isolated_' + schema },
          secrets: { masterKey: randomBytes(32).toString('base64') },
          logging: { level: 'silent' }
        })
      );
      const url = '/api/v1/personal-companion/settings';
      expect((await api.app.inject(url)).statusCode).toBe(401);
      const registration = await api.app.inject({
        method: 'POST',
        url: '/api/v1/auth/register',
        payload: { email: 'settings-owner@example.test', password: 'Companion-settings-test-123' }
      });
      expect(registration.statusCode, registration.body).toBe(201);
      const cookies = registration.headers['set-cookie'];
      const cookie = (Array.isArray(cookies) ? cookies[0]! : String(cookies)).split(';')[0]!;
      const headers = { cookie };
      const read = await api.app.inject({ url, headers });
      expect(read.statusCode, read.body).toBe(200);
      expect(read.json().record.accountId).not.toBe(account);
      expect(read.json().record.revision).toBe(0);
      const write = await api.app.inject({
        method: 'POST',
        url,
        headers,
        payload: { expectedRevision: 0, settings }
      });
      expect(write.statusCode, write.body).toBe(200);
      expect((await api.app.inject({ url, headers })).json().record).toEqual(write.json().record);
      const ensured = await api.app.inject({
        method: 'POST',
        url: '/api/v1/personal-companion',
        headers,
        payload: {}
      });
      expect(ensured.statusCode, ensured.body).toBe(200);
      const sessionId = ensured.json().companion.sessionId;
      const ownerAccount = write.json().record.accountId;
      const session = (
        await pool.query('SELECT tenant_id,workspace_id,owner_id FROM sessions WHERE id=$1', [
          sessionId
        ])
      ).rows[0];
      const active = await store.save(ownerAccount, {
        expectedRevision: 1,
        settings: { ...settings, enabled: true, delegatedTools: ['project.create'] }
      });
      const inputId = newEntityId(),
        runId = newEntityId();
      const principal = {
        tenantId: session.tenant_id,
        workspaceId: session.workspace_id,
        subject: { kind: 'user', id: session.owner_id },
        source: 'http-session',
        delegatedBy: null
      };
      await pool.query(
        `INSERT INTO session_inputs(id,session_id,tenant_id,input_seq,actor_type,actor_id,authority_ceiling,kind,content,status) VALUES($1,$2,$3,1,'human',$4,$5,'context','{}','processed')`,
        [
          inputId,
          sessionId,
          session.tenant_id,
          session.owner_id,
          { companionPolicy: { accountId: ownerAccount, revision: active.revision - 1 } }
        ]
      );
      await pool.query(
        `INSERT INTO session_inputs(id,session_id,tenant_id,input_seq,actor_type,actor_id,authority_ceiling,kind,content,status) VALUES($1,$2,$3,2,'human',$4,$5,'context','{}','processed')`,
        [
          newEntityId(),
          sessionId,
          session.tenant_id,
          session.owner_id,
          { companionPolicy: { accountId: ownerAccount, revision: active.revision } }
        ]
      );
      await pool.query(
        `INSERT INTO agent_runs(id,tenant_id,workspace_id,authority,idempotency_key,idempotency_digest,status,input,binding,budget,usage,lease_generation,barrier,driver_state,created_at,updated_at,run_role,execution_kind,session_id,session_stop_epoch) VALUES($1,$2,$3,'local',$1,$1,'succeeded',$4,$5,'{}','{}',0,'{}','{}',now(),now(),'root','legacy',$6,0)`,
        [
          runId,
          session.tenant_id,
          session.workspace_id,
          { principal, sessionContext: { sessionId, sourceInputSeq: 1, answeringInputSeq: 2 } },
          { tools: [{ capability: 'agent.plan' }, { capability: 'project.create' }] },
          sessionId
        ]
      );
      expect(await revalidateSessionRun(pool, runId)).toEqual({ ok: true });
      await store.save(ownerAccount, {
        expectedRevision: active.revision,
        settings: { ...settings, enabled: false }
      });
      expect(await revalidateSessionRun(pool, runId)).toMatchObject({
        ok: false,
        reason: 'companion_policy_changed'
      });
      expect(
        (await api.app.inject({ url: '/api/v1/personal-companion', headers })).json().companion
          .sessionId
      ).toBe(sessionId);
    } finally {
      try {
        await api?.app.close();
      } finally {
        try {
          await dropTestSchema(pool, schema);
        } finally {
          try {
            await pool.end();
          } finally {
            await rm(directory, { recursive: true, force: true });
          }
        }
      }
    }
  },
  120000
);
