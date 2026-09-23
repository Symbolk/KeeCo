import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { configSchema, loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { IdentityService, InMemoryIdentityStore, LoginThrottle } from '@keeco/identity';
import { buildApp } from '../apps/api/src/app.js';

/**
 * Plugin Market one-shot port — the full-surface contract test on real
 * PostgreSQL: the offer/policy/selection engine (inherit defaults, exact
 * refs, signed cursor, publish + subject binding CAS), the enterprise
 * catalog intake (idempotent imports, display projection, exact entry
 * lookup, immutable install plans), the honest unconfigured branches
 * (community search, hub intents, runtime lifecycle, bundle verifier) with
 * the legacy error codes, and the installable projection over admitted
 * releases. Source-policy behavior lives in api-plugin-market-app.test.ts.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

describe('plugin market full surface without a database', () => {
  it('leaves every endpoint unregistered (honest 404)', async () => {
    const built = await buildApp(configSchema.parse({ logging: { level: 'silent' } }));
    cleanup.push(() => built.app.close());
    for (const [method, url] of [
      ['GET', '/api/v1/plugin-market/offers'],
      ['GET', '/api/v1/plugin-market/catalog'],
      ['POST', '/api/v1/plugin-market/imports'],
      ['GET', '/api/v1/plugin-market/installable'],
      ['POST', '/api/v1/plugin-market/activations'],
      ['GET', '/api/v1/plugin-market/remote-deployments']
    ] as const) {
      const response = await built.app.inject({ method, url });
      expect(response.statusCode).toBe(404);
    }
  });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('plugin market full surface (PostgreSQL + session identity)', () => {
  it('serves the engine, catalog intake and honest boundaries', async () => {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const runId = randomBytes(4).toString('hex');
    const setup: Pool = createPool(fileConfig.database, () => {});
    const seed: Pool = createPool(fileConfig.database, () => {});
    let adminId = '';
    try {
      await migrate(setup, resolve('migrations'), fileConfig.database.schema);
      const identity = new IdentityService({
        store: new InMemoryIdentityStore(),
        tenantId: 'local',
        sessionTtlMs: 8 * 3_600_000,
        rememberMeTtlMs: 30 * 86_400_000,
        throttle: new LoginThrottle({ maxAttempts: 5, lockoutMs: 900_000 })
      });
      const admin = await identity.createUser({
        email: `market-full-${runId}@example.com`,
        displayName: 'Market Full Admin',
        password: 'market-full-password-1'
      });
      adminId = admin.id;
      await seed.query(
        `INSERT INTO identity_users (id, tenant_id, email, display_name, status, roles, password_hash, created_at, updated_at)
         VALUES ($1, 'local', $2, 'Market Full Admin', 'active', '[]', '!', now(), now())`,
        [admin.id, `market-full-${runId}@example.com`]
      );
      await seed.query(
        `INSERT INTO identity_user_roles (user_id, role_id)
         SELECT $1, r.id FROM identity_roles r WHERE r.code = 'system_admin'`,
        [admin.id]
      );
      // Seed one offer + revision and one subject policy (the projection
      // worker is a later slice; rows are the documented producer contract).
      const offerId = `offer-${runId}`;
      const revisionId = `rev-${runId}`;
      const offerDigest = `sha256:${randomBytes(32).toString('hex')}`;
      const display = {
        name: 'Seeded Offer',
        summary: 'seeded',
        providerName: 'KeeCo',
        icon: '',
        abilities: [],
        labels: {}
      };
      const offerDocument = {
        schemaVersion: 'v1',
        ref: { offerId, revisionId, digest: offerDigest },
        source: 'system',
        visibility: { scope: 'tenant', tenantId: 'local' },
        contract: 'harness.model.v1',
        assemblyClass: 'structural',
        display,
        interface: {
          protocol: 'builtin',
          interfaceSchemaDigest: 'sha256:0',
          allowedOperations: []
        },
        binding: {
          bindingId: `bind-${runId}`,
          authority: { kind: 'platform', scopeId: 'local', grantId: 'seed' },
          resourceRef: 'seed',
          sourceRevisionId: revisionId,
          sourceRevisionDigest: offerDigest,
          configurationDigest: 'sha256:0',
          permissionProfileRef: 'seed'
        },
        provider: {
          authorityKind: 'platform',
          scopeId: 'local',
          id: 'seed',
          revisionId,
          revisionDigest: offerDigest
        },
        contributions: [],
        dependencies: []
      };
      await seed.query(
        `INSERT INTO plugin_market_offers (tenant_id, offer_id, source, contract, assembly_class, display, latest_revision_id, latest_digest)
         VALUES ('local', $1, 'system', 'harness.model.v1', 'structural', $2, $3, $4)`,
        [offerId, JSON.stringify(display), revisionId, offerDigest]
      );
      await seed.query(
        `INSERT INTO plugin_market_offer_revisions (tenant_id, offer_id, revision_id, digest, document)
         VALUES ('local', $1, $2, $3, $4)`,
        [offerId, revisionId, offerDigest, JSON.stringify(offerDocument)]
      );
      const policyId = `policy-${runId}`;
      const policyRevision = `prev-${runId}`;
      const policyDigest = `sha256:${randomBytes(32).toString('hex')}`;
      const policyDocument = {
        schemaVersion: 'v1',
        ref: { policyId, revisionId: policyRevision, digest: policyDigest },
        consumerKind: 'agent',
        slots: [
          {
            slotId: 'model',
            contract: 'harness.model.v1',
            assemblyClass: 'structural',
            minSelections: 1,
            maxSelections: 1,
            defaults: [{ offerId, revisionId, digest: offerDigest }],
            runtimeAttachable: true
          }
        ],
        conflictRules: [],
        dependencyRules: []
      };
      await seed.query(
        `INSERT INTO plugin_market_policies (tenant_id, subject_kind, subject_id, policy_id, revision_id, digest, document)
         VALUES ('local', 'agent', $1, $2, $3, $4, $5)`,
        [`agent-${runId}`, policyId, policyRevision, policyDigest, JSON.stringify(policyDocument)]
      );

      const config = configSchema.parse({
        logging: { level: 'silent' },
        database: fileConfig.database
      });
      const built = await buildApp(config, { identity });
      const app = built.app;
      cleanup.push(async () => {
        await app.close();
        const purge = createPool(fileConfig.database!, () => {});
        try {
          await purge.query(`DELETE FROM plugin_market_subject_bindings WHERE subject_id = $1`, [
            `agent-${runId}`
          ]);
          await purge.query(`DELETE FROM plugin_market_subject_bindings WHERE subject_id = $1`, [
            `none-${runId}`
          ]);
          await purge.query(`DELETE FROM plugin_market_selections WHERE subject_id = $1`, [
            `agent-${runId}`
          ]);
          await purge.query(`DELETE FROM plugin_market_selections WHERE subject_id = $1`, [
            `none-${runId}`
          ]);
          await purge.query(`DELETE FROM plugin_market_offer_revisions WHERE offer_id = $1`, [
            offerId
          ]);
          await purge.query(`DELETE FROM plugin_market_offers WHERE offer_id = $1`, [offerId]);
          await purge.query(`DELETE FROM plugin_market_policies WHERE policy_id = $1`, [policyId]);
          await purge.query(`DELETE FROM plugin_market_install_plans WHERE package_key = $1`, [
            `pkg-${runId}`
          ]);
          await purge.query(`DELETE FROM plugin_market_releases WHERE package_key = $1`, [
            `pkg-${runId}`
          ]);
          await purge.query(`DELETE FROM plugin_market_imports WHERE idempotency_key = $1`, [
            `imp-${runId}`
          ]);
          await purge.query(`DELETE FROM plugin_market_catalog_entries WHERE package_key = $1`, [
            `pkg-${runId}`
          ]);
          await purge.query(
            `DELETE FROM plugin_market_catalog_entries WHERE source_namespace = $1`,
            [`page-${runId}`]
          );
          await purge.query(`DELETE FROM identity_user_roles WHERE user_id = $1`, [adminId]);
          await purge.query(`DELETE FROM identity_users WHERE id = $1`, [adminId]);
        } finally {
          await purge.end();
        }
      });
      const login = await identity.login({
        email: `market-full-${runId}@example.com`,
        password: 'market-full-password-1',
        ip: null,
        userAgent: null
      });
      if (!login.ok) throw new Error('test login failed');
      const cookie = `${config.identity.cookieName}=${login.sessionToken}`;
      const call = async (
        method: 'GET' | 'POST',
        url: string,
        payload?: unknown,
        headers: Record<string, string> = {}
      ) => {
        const response = await app.inject({
          method,
          url,
          headers: { cookie, ...headers },
          ...(payload === undefined ? {} : { payload: payload as object })
        });
        return { status: response.statusCode, body: response.json() as Record<string, unknown> };
      };

      // ---- offers engine
      const offers = await call('GET', '/api/v1/plugin-market/offers');
      if (offers.status !== 200)
        console.log('OFFERS-FAIL', JSON.stringify(offers.body).slice(0, 300));
      expect(offers.status).toBe(200);
      expect(offers.body['nextCursor']).toBe('');
      const item = (offers.body['items'] as Array<Record<string, unknown>>)[0]!;
      expect(item['latestKnown']).toEqual({ offerId, revisionId, digest: offerDigest });
      const detail = await call(
        'GET',
        `/api/v1/plugin-market/offers/detail?offerId=${offerId}&revisionId=${revisionId}&digest=${offerDigest}`
      );
      expect(detail.status).toBe(200);
      expect((detail.body['offer'] as Record<string, unknown>)['ref']).toEqual({
        offerId,
        revisionId,
        digest: offerDigest
      });
      const missing = await call(
        'GET',
        `/api/v1/plugin-market/offers/detail?offerId=${offerId}&revisionId=${revisionId}&digest=sha256:${'0'.repeat(64)}`
      );
      expect(missing.status).toBe(404);
      expect(missing.body['code']).toBe('plugin_market_not_found');
      const badCursor = await call('GET', '/api/v1/plugin-market/offers?cursor=eyJbIjFdfQ.7273742');
      expect(badCursor.status).toBe(400);
      expect(badCursor.body['code']).toBe('plugin_market_cursor_invalid');

      // ---- policies / selections engine
      const noPolicy = await call(
        'GET',
        `/api/v1/plugin-market/policies/detail?subjectKind=agent&subjectId=none-${runId}`
      );
      expect(noPolicy.status).toBe(200);
      expect(noPolicy.body['slots']).toEqual([]);
      const defaultPreview = await call('POST', '/api/v1/plugin-market/selections/preview', {
        subject: { kind: 'agent', id: `none-${runId}` },
        policy: noPolicy.body['ref'],
        slots: []
      });
      expect(defaultPreview.status).toBe(200);
      const defaultPublished = await call(
        'POST',
        '/api/v1/plugin-market/selections',
        {
          subject: { kind: 'agent', id: `none-${runId}` },
          policy: noPolicy.body['ref'],
          slots: []
        },
        { 'idempotency-key': `empty-${runId}` }
      );
      expect(defaultPublished.status).toBe(201);
      const policy = await call(
        'GET',
        `/api/v1/plugin-market/policies/detail?subjectKind=agent&subjectId=agent-${runId}`
      );
      expect(policy.status).toBe(200);
      expect((policy.body['slots'] as unknown[]).length).toBe(1);
      const bypass = await call('POST', '/api/v1/plugin-market/selections/preview', {
        subject: { kind: 'agent', id: `agent-${runId}` },
        policy: noPolicy.body['ref'],
        slots: []
      });
      expect(bypass.status).toBe(404);

      const preview = await call('POST', '/api/v1/plugin-market/selections/preview', {
        subject: { kind: 'agent', id: `agent-${runId}` },
        policy: { policyId, revisionId: policyRevision, digest: policyDigest },
        slots: []
      });
      expect(preview.status).toBe(200);
      const previewSelection = preview.body['selection'] as Record<string, unknown>;
      const previewSlots = previewSelection['slots'] as Array<Record<string, unknown>>;
      expect(previewSlots[0]!['mode']).toBe('inherit');
      const firstSelection = (previewSlots[0]!['selections'] as Array<Record<string, unknown>>)[0]!;
      expect(firstSelection['reason']).toBe('default');

      const rejected = await call('POST', '/api/v1/plugin-market/selections/preview', {
        subject: { kind: 'agent', id: `agent-${runId}` },
        policy: { policyId, revisionId: policyRevision, digest: policyDigest },
        slots: [
          {
            slotId: 'model',
            mode: 'explicit',
            offers: [{ offerId: 'ghost', revisionId: 'r', digest: `sha256:${'0'.repeat(64)}` }]
          }
        ]
      });
      expect(rejected.status).toBe(422);
      expect(rejected.body['code']).toBe('plugin_selection_rejected');
      expect(Array.isArray(rejected.body['violations'])).toBe(true);

      const published = await call(
        'POST',
        '/api/v1/plugin-market/selections',
        {
          subject: { kind: 'agent', id: `agent-${runId}` },
          policy: { policyId, revisionId: policyRevision, digest: policyDigest },
          slots: []
        },
        { 'idempotency-key': `sel-${runId}` }
      );
      expect(published.status).toBe(201);
      expect((published.body['binding'] as Record<string, unknown>)['generation']).toBe(1);

      const stale = await call(
        'POST',
        '/api/v1/plugin-market/selections',
        {
          subject: { kind: 'agent', id: `agent-${runId}` },
          policy: { policyId, revisionId: policyRevision, digest: policyDigest },
          slots: [],
          expectedSubjectVersion: 999
        },
        { 'idempotency-key': `sel2-${runId}` }
      );
      expect(stale.status).toBe(409);

      const current = await call(
        'GET',
        `/api/v1/plugin-market/selections/detail?subjectKind=agent&subjectId=agent-${runId}`
      );
      expect(current.status).toBe(200);
      expect((current.body['binding'] as Record<string, unknown>)['generation']).toBe(1);

      const composition = await call('POST', '/api/v1/plugin-market/compositions/preview', {
        subject: { kind: 'agent', id: `agent-${runId}` },
        selection: published.body['selection']
      });
      expect(composition.status).toBe(200);
      expect(typeof composition.body['compositionDigest']).toBe('string');
      expect(composition.body['violations']).toEqual([]);

      // ---- catalog intake
      const noKey = await call('POST', '/api/v1/plugin-market/imports', {
        release: { schemaVersion: 'v1', product: { packageKey: `pkg-${runId}` } }
      });
      expect(noKey.status).toBe(400);
      expect(noKey.body['code']).toBe('idempotency_key_required');
      const releasePayload = {
        schemaVersion: 'tlaic.plugin.release/v1',
        version: '1.0.0',
        product: { packageKey: `pkg-${runId}`, name: 'Seeded Package', summary: 'seeded' }
      };
      const imported = await call(
        'POST',
        '/api/v1/plugin-market/imports',
        {
          release: releasePayload,
          sourceNamespace: 'enterprise',
          admit: true
        },
        { 'idempotency-key': `imp-${runId}` }
      );
      expect(imported.status).toBe(200);
      expect(imported.body['decision']).toBe('approved');
      expect(String(imported.body['releaseDigest'])).toMatch(/^sha256:[0-9a-f]{64}$/);
      const replayed = await call(
        'POST',
        '/api/v1/plugin-market/imports',
        {
          release: releasePayload,
          sourceNamespace: 'enterprise',
          admit: true
        },
        { 'idempotency-key': `imp-${runId}` }
      );
      expect(replayed.body['requestId']).toBe(imported.body['requestId']);
      const diverged = await call(
        'POST',
        '/api/v1/plugin-market/imports',
        {
          release: { ...releasePayload, version: '2.0.0' },
          sourceNamespace: 'enterprise',
          admit: true
        },
        { 'idempotency-key': `imp-${runId}` }
      );
      expect(diverged.status).toBe(409);

      // A rolling-upgrade row may still advertise a runnable install even
      // though no standard package bytes or binding have ever been verified.
      const saved = (
        await seed.query<{ display: Record<string, unknown> }>(
          `SELECT display FROM plugin_market_catalog_entries
           WHERE tenant_id='local' AND source_namespace='enterprise' AND package_key=$1`,
          [`pkg-${runId}`]
        )
      ).rows[0]?.display;
      if (!saved) throw new Error('Imported catalog entry is missing');
      expect((saved['release'] as Record<string, unknown>)['catalogOnly']).toBe(true);
      await seed.query(
        `UPDATE plugin_market_catalog_entries SET display=$2
         WHERE tenant_id='local' AND source_namespace='enterprise' AND package_key=$1`,
        [
          `pkg-${runId}`,
          JSON.stringify({
            ...saved,
            release: { ...(saved['release'] as Record<string, unknown>), catalogOnly: false },
            actions: [{ code: 'install', executable: true, blockers: [] }]
          })
        ]
      );

      const catalog = await call('GET', '/api/v1/plugin-market/catalog?tenantId=local');
      expect(catalog.status).toBe(200);
      expect(
        (await call('GET', '/api/v1/plugin-market/catalog?tenantId=other-tenant')).status
      ).toBe(403);
      const catalogItems = catalog.body['items'] as Array<Record<string, unknown>>;
      const seededEntry = catalogItems.find(
        (doc) => (doc['product'] as Record<string, unknown>)['packageKey'] === `pkg-${runId}`
      );
      expect(seededEntry).toBeDefined();
      expect((seededEntry!['context'] as Record<string, unknown>)['kind']).toBe('enterprise');
      expect((seededEntry!['release'] as Record<string, unknown>)['catalogOnly']).toBe(true);
      expect(seededEntry!['actions']).toMatchObject([
        {
          code: 'install',
          executable: false,
          blockers: ['standard_package_binding_unavailable']
        }
      ]);
      const entry = await call(
        'GET',
        `/api/v1/plugin-market/catalog/entry?sourceNamespace=enterprise&packageKey=pkg-${runId}`
      );
      expect(entry.body['found']).toBe(true);
      expect((entry.body['document'] as Record<string, unknown>)['actions']).toMatchObject([
        {
          code: 'install',
          executable: false,
          blockers: ['standard_package_binding_unavailable']
        }
      ]);
      const unchanged = (
        await seed.query<{ display: Record<string, unknown> }>(
          `SELECT display FROM plugin_market_catalog_entries
           WHERE tenant_id='local' AND source_namespace='enterprise' AND package_key=$1`,
          [`pkg-${runId}`]
        )
      ).rows[0]?.display;
      expect((unchanged?.['release'] as Record<string, unknown>)['catalogOnly']).toBe(false);

      // The old cursor encoded a composite key with NUL. Accept it at the
      // boundary, but compare the two SQL columns separately and emit v2.
      const pageNamespace = `page-${runId}`;
      for (const packageKey of ['a', 'b', 'c']) {
        await seed.query(
          `INSERT INTO plugin_market_catalog_entries
           (tenant_id, source_namespace, package_key, release_id, release_digest, version, display)
           VALUES ('local', $1, $2, $3, $4, '1', $5)`,
          [
            pageNamespace,
            packageKey,
            `release-page-${runId}-${packageKey}`,
            imported.body['releaseDigest'],
            JSON.stringify({
              ...saved,
              product: {
                ...(saved['product'] as Record<string, unknown>),
                sourceNamespace: pageNamespace,
                packageKey
              }
            })
          ]
        );
      }
      let pageCursor = Buffer.from(
        JSON.stringify({ version: 'v1', after: `${pageNamespace}\u00000` })
      ).toString('base64url');
      for (const packageKey of ['a', 'b', 'c']) {
        const page = await call(
          'GET',
          `/api/v1/plugin-market/catalog?pageSize=1&cursor=${encodeURIComponent(pageCursor)}`
        );
        expect(page.status).toBe(200);
        expect(
          (page.body['items'] as Array<Record<string, unknown>>).map(
            (item) => (item['product'] as Record<string, unknown>)['packageKey']
          )
        ).toEqual([packageKey]);
        pageCursor = String(page.body['nextCursor'] ?? '');
        if (packageKey !== 'c') expect(pageCursor).not.toBe('');
      }
      const malformedCursor = Buffer.from(
        JSON.stringify({ version: 'v2', sourceNamespace: pageNamespace, packageKey: '' })
      ).toString('base64url');
      expect(
        (
          await call(
            'GET',
            `/api/v1/plugin-market/catalog?pageSize=1&cursor=${encodeURIComponent(malformedCursor)}`
          )
        ).status
      ).toBe(400);

      const wrongNs = await call(
        'GET',
        `/api/v1/plugin-market/catalog/entry?sourceNamespace=community&packageKey=pkg-${runId}`
      );
      expect(wrongNs.body['found']).toBe(false);

      const plan = await call('POST', '/api/v1/plugin-market/install-previews', {
        sourceNamespace: 'enterprise',
        packageKey: `pkg-${runId}`,
        releaseDigest: imported.body['releaseDigest']
      });
      expect(plan.status).toBe(200);
      expect(String(plan.body['planRef'])).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7/);
      expect((plan.body['dependencyLocks'] as unknown[]).length).toBe(1);
      expect(plan.body['blockers']).toEqual(['standard_package_binding_unavailable']);
      const mismatch = await call('POST', '/api/v1/plugin-market/install-previews', {
        sourceNamespace: 'enterprise',
        packageKey: `pkg-${runId}`,
        releaseDigest: `sha256:${'1'.repeat(64)}`
      });
      expect(mismatch.status).toBe(422);
      const install = await call(
        'POST',
        '/api/v1/plugin-market/installations',
        {
          planRef: plan.body['planRef'],
          planDigest: plan.body['planDigest']
        },
        { 'idempotency-key': `inst-${runId}` }
      );
      expect(install.status).toBe(503);
      expect(install.body['code']).toBe('plugin_market_not_configured');

      // ---- honest unconfigured boundaries with the legacy codes
      const search = await call('GET', '/api/v1/plugin-market/community/search?q=seed');
      expect(search.status).toBe(200);
      expect(search.body['sourceStatus']).toBe('unconfigured');
      const hub = await call(
        'GET',
        `/api/v1/plugin-market/hub-intents?sourceId=community&releaseId=r1&digest=sha256:${'2'.repeat(64)}`
      );
      expect(hub.body['sourceStatus']).toBe('unconfigured');
      const contracts = await call('GET', '/api/v1/plugin-market/contracts');
      expect((contracts.body['documents'] as unknown[]).length).toBeGreaterThan(0);
      const contract = await call(
        'GET',
        '/api/v1/plugin-market/contracts/detail?id=harness.model.v1'
      );
      expect(contract.status).toBe(200);
      expect(contract.body['document']).toBeDefined();

      const installable = await call('GET', '/api/v1/plugin-market/installable');
      expect(installable.status).toBe(200);
      expect(
        (installable.body['data'] as Array<Record<string, unknown>>).some(
          (row) => row['packageKey'] === `pkg-${runId}`
        )
      ).toBe(false);

      const packages = await call('GET', '/api/v1/plugin-market/packages');
      expect(packages.status).toBe(503);
      expect(packages.body['code']).toBe('plugin_runtime_not_configured');
      const activation = await call('POST', '/api/v1/plugin-market/activations', {
        installationHandle: 'inst-x'
      });
      expect(activation.body['code']).toBe('plugin_activation_not_configured');
      const configuration = await call('GET', '/api/v1/plugin-market/configurations?pluginKey=p');
      expect(configuration.body['code']).toBe('plugin_configuration_unavailable');
      const selfConfiguration = await call('GET', '/api/self/v1/plugin/configurations?pluginKey=p');
      expect(selfConfiguration.body['code']).toBe('plugin_configuration_unavailable');
      const remote = await call('GET', '/api/v1/plugin-market/remote-deployments');
      expect(remote.status).toBe(200);
      expect(remote.body['items']).toEqual([]);
      const binding = await call('POST', '/api/v1/plugin-market/remote-bindings', {
        operationHandle: 'op-none',
        endpoint: 'https://example.test'
      });
      expect(binding.status).toBe(404);
      const opDetail = await call(
        'GET',
        '/api/v1/plugin-market/installations/operations/detail?operationHandle=op-none'
      );
      expect(opDetail.status).toBe(404);
      const runtimeOp = await call(
        'GET',
        '/api/v1/plugin-market/installations/operations/detail?operationHandle=abc'
      );
      expect(runtimeOp.status).toBe(503);
      // Deterministic lifecycle branches (literal coverage + behavior).
      const uninstallsCall = await call('POST', '/api/v1/plugin-market/uninstalls', {
        operationHandle: 'op-none'
      });
      expect(uninstallsCall.status).toBe(404);
      const rollbackCall = await call('POST', '/api/v1/plugin-market/rollback-previews', {
        operationHandle: 'op-none'
      });
      expect(rollbackCall.status).toBe(404);
      const changeCall = await call('POST', '/api/v1/plugin-market/change-previews', {
        operationHandle: 'op-none',
        releaseDigest: `sha256:${'0'.repeat(64)}`
      });
      expect(changeCall.status).toBe(404);
      const observeCall = await call('POST', '/api/v1/plugin-market/remote-deployments/observe', {
        operationHandle: 'op-none'
      });
      expect(observeCall.status).toBe(404);
      const packageDetailCall = await call(
        'GET',
        '/api/v1/plugin-market/packages/detail?installationHandle=inst-x'
      );
      expect(packageDetailCall.status).toBe(503);
      expect(packageDetailCall.body['code']).toBe('plugin_runtime_not_configured');
      const retirementCall = await call('POST', '/api/v1/plugin-market/installations/retirements', {
        installationHandle: 'inst-x',
        expectedControlDigest: `sha256:${'0'.repeat(64)}`
      });
      expect(retirementCall.status).toBe(503);
      expect(retirementCall.body['code']).toBe('plugin_installation_retirement_unavailable');
      const eventsCall = await call(
        'GET',
        '/api/v1/plugin-market/installations/operations/events?operationHandle=abc&after=0'
      );
      expect(eventsCall.status).toBe(503);
      expect(eventsCall.body['code']).toBe('plugin_installation_operation_unavailable');
      const revocationCall = await call('POST', '/api/v1/plugin-market/activations/revocations', {
        leaseHandle: 'lease-x',
        expectedRecordDigest: `sha256:${'0'.repeat(64)}`,
        reason: 'test'
      });
      expect(revocationCall.status).toBe(503);
      expect(revocationCall.body['code']).toBe('plugin_activation_operation_unavailable');
      const activationDetailCall = await call(
        'GET',
        '/api/v1/plugin-market/activations/operations/detail?operationHandle=abc'
      );
      expect(activationDetailCall.status).toBe(503);
      expect(activationDetailCall.body['code']).toBe('plugin_activation_operation_unavailable');
      const bundle = await call(
        'POST',
        '/api/v1/plugin-market/bundle-imports?admit=false',
        {},
        {
          'content-type': 'text/plain',
          'idempotency-key': `bundle-${runId}`
        }
      );
      expect(bundle.status).toBe(400);
      expect(bundle.body['code']).toBe('plugin_bundle_invalid');
    } finally {
      await setup.end();
      await seed.end();
    }
  });
});
