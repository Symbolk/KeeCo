import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { newEntityId } from '@keeco/ids';
import { PgAccountIdentityStore, LoginThrottle } from '@keeco/identity';
import { SecretsBox } from '@keeco/secrets';
import {
  PgModelCatalogStore,
  ModelCatalogService,
  ProviderCredentialResolver,
  ProviderProbe,
  resolveDefaultModelIdentifier,
  TenantScopeModelAccessPolicy
} from '@keeco/model-gateway';
import { buildApp } from '../apps/api/src/app.js';
import { MatterService, PgMatterStore } from './helpers/retired-matter/index.js';

const suite = existsSync('.local/test-database.yaml') ? describe : describe.skip;
suite('account model defaults and historical retirement (isolated TEST)', () => {
  it('migrates owner preferences without rewriting evidence, binds Session/companion defaults, preserves read-only matter records', async () => {
    const loaded = await loadConfig('.local/test-database.yaml');
    if (!loaded.database) throw new Error('Independent TEST database required');
    const schema = 'model_defaults_' + randomBytes(8).toString('hex');
    const directory = mkdtempSync(resolve(tmpdir(), 'keeco-defaults-'));
    const connection = new URL(loaded.database.connectionString);
    connection.searchParams.set('options', `-c search_path=${schema} -c transaction_timeout=30s`);
    const database = { ...loaded.database, schema, connectionString: connection.toString() };
    const pool = createPool(database, () => {});
    const config = configSchema.parse({
      database,
      artifacts: { directory },
      identity: {
        mode: 'local-default',
        localOrigin: 'http://127.0.0.1:4310',
        cookieName: 'test_' + schema
      },
      runtime: { tenantId: newEntityId() },
      secrets: { masterKey: randomBytes(32).toString('base64') },
      logging: { level: 'silent' }
    });
    let app: Awaited<ReturnType<typeof buildApp>>['app'] | undefined;
    try {
      await migrate(pool, resolve('migrations'), schema, { throughVersion: '0253' });
      // Seed the pre-0254 world through the account/catalog ports. Starting the
      // latest application on an intentionally historical schema needs unrelated
      // future tables and prevents this migration test from reaching its assertions.
      const accounts = new PgAccountIdentityStore(pool, {
        sessionTtlMs: 3600000,
        rememberMeTtlMs: 3600000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 60000 })
      });
      const { login } = await accounts.localDefault({ ip: null, userAgent: 'isolated-migration' });
      const headers = {
        host: '127.0.0.1:4310',
        cookie: config.identity.cookieName + '=' + login.token
      };
      const request = async (method: 'GET' | 'POST', url: string, payload?: unknown) => {
        const response = await app!.inject({
          method,
          url,
          headers,
          ...(payload === undefined ? {} : { payload: payload as object })
        });
        expect(response.statusCode, url + ': ' + response.body).toBeLessThan(300);
        return response.json();
      };
      const owner = (
        await pool.query(
          'SELECT a.owner_user_id,u.tenant_id FROM identity_accounts a JOIN identity_users u ON u.id=a.owner_user_id WHERE a.id=$1',
          [login.principal.authentication.accountId]
        )
      ).rows[0];
      const actor = {
        tenantId: owner.tenant_id as string,
        userId: owner.owner_user_id as string,
        admin: false,
        accountAuthentication: login.principal.authentication
      };
      const catalogStore = new PgModelCatalogStore(pool);
      const credentials = new ProviderCredentialResolver(
        new SecretsBox({ masterKey: config.secrets!.masterKey! })
      );
      const catalog = new ModelCatalogService(
        catalogStore,
        credentials,
        new ProviderProbe({ store: catalogStore, credentials }),
        new TenantScopeModelAccessPolicy(catalogStore)
      );
      const provider = await catalog.createProvider(actor, {
        providerKey: 'defaults-test',
        name: 'Isolated',
        baseUrl: 'http://127.0.0.1:1/v1',
        apiKey: 'isolated-secret',
        rpmLimit: null,
        tpmLimit: null
      });
      // This schema predates model name localization and immutable source revisions.
      const createModel = async (name: string) => {
        const id = newEntityId();
        await pool.query(
          `INSERT INTO models(id,tenant_id,owner_user_id,provider_id,model_id,upstream_model_id,display_name,status,created_at,updated_at)
           VALUES($1,$2,$3,$4,$5,$5,$5,'enabled',now(),now())`,
          [id, actor.tenantId, actor.userId, provider.id, name]
        );
        await pool.query(
          `INSERT INTO model_routes(id,tenant_id,model_catalog_id,provider_id,upstream_model_id,route_kind,created_at,updated_at)
           VALUES($1,$2,$3,$4,$5,'catalog_default',now(),now())`,
          [newEntityId(), actor.tenantId, id, provider.id, name]
        );
        return { id };
      };
      const first = await createModel('default-first'),
        second = await createModel('default-second');
      await pool.query(
        "INSERT INTO model_preferences(tenant_id,user_id,model_scope,default_model_id,updated_at) VALUES($1,$2,'personal',$3,now())",
        [actor.tenantId, actor.userId, first.id]
      );
      const historical = new MatterService({
        store: PgMatterStore.forPool(pool),
        ids: () => newEntityId(),
        now: () => new Date(),
        workspaceId: config.runtime.workspaceId
      });
      const record = await historical.create(actor, {
        kind: '',
        title: 'Historical record',
        description: 'Preserved original',
        businessObjectRefs: [],
        policyRefs: [],
        closurePolicyRef: '',
        state: 'active'
      });
      const linkedSession = newEntityId(),
        membershipId = newEntityId(),
        bindingId = newEntityId();
      await pool.query(
        "INSERT INTO sessions(id,tenant_id,workspace_id,owner_id,title) VALUES($1,$2,$3,$4,'Historic context')",
        [linkedSession, actor.tenantId, config.runtime.workspaceId, actor.userId]
      );
      await pool.query(
        "INSERT INTO session_memberships(id,session_id,tenant_id,principal_type,principal_id,role,status) VALUES($1,$2,$3,'human',$4,'owner','active')",
        [membershipId, linkedSession, actor.tenantId, actor.userId]
      );
      await pool.query(
        "INSERT INTO session_matter_bindings(id,tenant_id,session_id,matter_id,state,created_by_type,created_by_id,created_at) VALUES($1,$2,$3,$4,'active','human',$5,now())",
        [bindingId, actor.tenantId, linkedSession, record.id, actor.userId]
      );
      const refsBefore = (
        await pool.query('SELECT to_jsonb(b) AS row FROM session_matter_bindings b WHERE id=$1', [
          bindingId
        ])
      ).rows[0].row;
      const before = (
        await pool.query('SELECT to_jsonb(m) AS row FROM matters m WHERE id=$1', [record.id])
      ).rows[0].row;
      await migrate(pool, resolve('migrations'), schema);
      app = (await buildApp(config)).app;
      const migrated = await request('GET', '/api/self/v1/models/default');
      expect(migrated).toMatchObject({
        defaultModelId: first.id,
        effectiveModelId: first.id,
        available: true
      });
      expect(
        (
          await pool.query('SELECT default_model_id FROM model_preferences WHERE user_id=$1', [
            actor.userId
          ])
        ).rows[0].default_model_id
      ).toBe(first.id);
      await request('POST', '/api/self/v1/models/default', { defaultModelId: second.id });
      const store = new PgModelCatalogStore(pool);
      expect(
        await resolveDefaultModelIdentifier(store, new TenantScopeModelAccessPolicy(store), actor)
      ).toBe(second.id);
      // Admission is exercised without dispatching any real model requests.
      const draft = await request('POST', '/api/v1/session-drafts', {});
      const input = await request('POST', '/api/v1/session-inputs', {
        submissionToken: draft.submissionToken,
        kind: 'advance',
        text: 'Check authoritative default'
      });
      const binding = (
        await pool.query(
          'SELECT binding FROM agent_runs WHERE session_id=$1 ORDER BY created_at LIMIT 1',
          [input.sessionId]
        )
      ).rows[0]?.binding;
      expect(binding?.model?.modelCatalogId).toBe(second.id);
      const companion = (await request('POST', '/api/v1/personal-companion', {})).companion;
      await request('POST', '/api/v1/personal-companion/visit', { timeZone: 'Asia/Shanghai' });
      const greeting = (
        await pool.query(
          'SELECT binding FROM agent_runs WHERE session_id=$1 ORDER BY created_at LIMIT 1',
          [companion.sessionId]
        )
      ).rows[0]?.binding;
      expect(greeting?.model?.modelCatalogId).toBe(second.id);
      expect((await request('GET', '/api/self/v1/matter?matterId=' + record.id)).title).toBe(
        'Historical record'
      );
      for (const url of [
        '/api/self/v1/matters',
        '/api/self/v1/matters/capture',
        '/api/self/v1/matter/collaboration',
        '/api/self/v1/matter/update',
        '/api/self/v1/matter/complete',
        '/api/self/v1/matter-workspace/update',
        '/api/self/v1/matter-memory/update',
        '/api/self/v1/matter-members',
        '/api/self/v1/matter-members/remove',
        '/api/self/v1/collaboration-matter-bindings',
        '/api/self/v1/collaboration-matter-bindings/remove',
        '/api/self/v1/matter-facts',
        '/api/self/v1/matter-facts/evidence'
      ]) {
        const refused = await app.inject({
          method: 'POST',
          url,
          headers,
          payload: { matterId: record.id, title: 'wrong' }
        });
        expect(refused.statusCode, url).toBe(410);
        expect(refused.json().error.code, url).toBe('matter_retired');
      }
      await expect(
        pool.query('UPDATE matters SET title=$1 WHERE id=$2', ['wrong', record.id])
      ).rejects.toMatchObject({ code: '55000' });
      expect(
        (await pool.query('SELECT to_jsonb(m) AS row FROM matters m WHERE id=$1', [record.id]))
          .rows[0].row
      ).toEqual(before);
      expect(
        (await app.inject({ url: '/api/self/v1/collaboration-defaults', headers })).statusCode
      ).toBe(404);
      expect(
        (
          await pool.query('SELECT to_jsonb(b) AS row FROM session_matter_bindings b WHERE id=$1', [
            bindingId
          ])
        ).rows[0].row
      ).toEqual(refsBefore);
      expect(
        (
          await request(
            'GET',
            '/api/self/v1/collaboration-matter-context?collaborationId=' + linkedSession
          )
        ).matters[0].binding.bindingId
      ).toBe(bindingId);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/self/v1/matter-goal-bindings/remove',
            headers,
            payload: { bindingId: newEntityId() }
          })
        ).statusCode
      ).toBe(410);
      await request('POST', '/api/self/v1/models/default', { defaultModelId: 'auto' });
      expect((await request('GET', '/api/self/v1/models/default')).defaultModelId).toBe('auto');
    } finally {
      await app?.close();
      try {
        await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      } finally {
        await pool.end();
        rmSync(directory, { recursive: true, force: true });
      }
    }
  }, 90000);
});
