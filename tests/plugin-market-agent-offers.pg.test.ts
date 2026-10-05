import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { expect, it } from 'vitest';
import { PgAgentPlatformStore } from '@keeco/agent-platform';
import type {
  AgentPluginView,
  CandidatePluginResolutionService,
  PluginCatalog,
  PluginProviderSelectionInput
} from '@keeco/agent-platform';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import { registerPluginMarketOffers } from '../apps/api/src/plugin-market-offers.js';
import type { MarketPolicySource } from '../apps/api/src/plugin-market-policies.js';
import { registerAgentPluginResolutionRoutes } from '../apps/api/src/agent-plugin-resolutions.js';
import { registerWorkflowPluginResolutionRoutes } from '../apps/api/src/workflow-plugin-resolutions.js';
import { digestOf } from '../apps/api/src/plugin-market-shared.js';

const configPath = resolve('.local/test-database.yaml');

it.skipIf(!existsSync(configPath))(
  'projects only live actor-scoped Agent providers into market offers and fences stale selections',
  async () => {
    const config = await loadConfig(configPath);
    if (!config.database) throw new Error('Test database is unavailable');
    const schema = `market_agent_offer_${randomUUID().replaceAll('-', '')}`;
    const pool = createPool({ ...config.database, schema, maxConnections: 1 }, () => undefined);
    const view: AgentPluginView = {
      installationHandle: 'installation-1',
      packageKey: 'package-1',
      packageVersion: '1.0.0',
      pluginKey: 'search',
      displayName: 'Search',
      description: 'Find information',
      projectionDigest: `sha256:${'1'.repeat(64)}`,
      policyReceiptDigest: `sha256:${'2'.repeat(64)}`,
      componentKey: 'search-component',
      componentKind: 'mcp_server',
      definitionRevisionDigest: `sha256:${'3'.repeat(64)}`,
      interfaceSchemaDigest: `sha256:${'4'.repeat(64)}`,
      operations: ['search'],
      protocol: 'mcp'
    };
    let active = true;
    let extraView: AgentPluginView | null = null;
    let draftDigest = `sha256:${'5'.repeat(64)}`;
    const catalog: PluginCatalog = {
      async listPlugins(audience) {
        await pool.query('SELECT 1');
        return active && audience.userId === 'alice'
          ? [view, ...(extraView ? [extraView] : [])]
          : [];
      }
    };
    const app = Fastify();
    let submitted: PluginProviderSelectionInput[] | null = null;
    let workflowSubmitted: PluginProviderSelectionInput[] | null = null;
    try {
      await migrate(pool, resolve('migrations'), schema);
      registerPluginMarketOffers(app, {
        pool,
        pluginCatalog: catalog,
        policySource: {
          async getDraft(_tenantId, agentId, options) {
            if (options?.client && options.lock !== 'share')
              throw new Error('Selection must lock the Agent draft');
            await (options?.client ?? pool).query('SELECT 1');
            if (agentId !== 'agent-1') return null;
            return {
              id: 'draft-1',
              digest: draftDigest,
              spec: {
                pluginBindings: [
                  { id: 'tools', pluginDependencyId: 'search', operations: ['search'] }
                ],
                dependencyRequirements: [
                  { id: 'search', kind: 'plugin', revisionDigest: view.definitionRevisionDigest }
                ]
              }
            } as Awaited<ReturnType<MarketPolicySource['getDraft']>>;
          },
          async getWorkflowDraft(_tenantId, workflowId, options) {
            if (options?.client && options.lock !== 'share')
              throw new Error('Selection must lock the Workflow draft');
            await (options?.client ?? pool).query('SELECT 1');
            if (workflowId !== 'workflow-1') return null;
            return {
              id: 'workflow-draft-1',
              digest: draftDigest,
              spec: {
                pluginBindings: [
                  { id: 'workflow-tools', pluginDependencyId: 'search', operations: ['search'] }
                ],
                dependencyRequirements: [
                  { id: 'search', kind: 'plugin', revisionDigest: view.definitionRevisionDigest }
                ]
              }
            } as Awaited<ReturnType<MarketPolicySource['getWorkflowDraft']>>;
          }
        },
        authorize: async () => true,
        resolveActor: (request) => ({
          tenantId: 'tenant-1',
          userId: String(request.headers['x-test-user'] ?? 'alice')
        })
      });
      registerAgentPluginResolutionRoutes(app, {
        pool,
        pluginCatalog: catalog,
        resolutions: {
          async resolveCandidatePlugins(
            _actor: unknown,
            command: { selections: PluginProviderSelectionInput[] }
          ) {
            submitted = command.selections;
            return [];
          }
        } as unknown as CandidatePluginResolutionService,
        authorize: async () => true,
        resolveActor: (request) => ({
          tenantId: 'tenant-1',
          userId: String(request.headers['x-test-user'] ?? 'alice'),
          admin: false
        })
      });
      registerWorkflowPluginResolutionRoutes(app, {
        pool,
        pluginCatalog: catalog,
        resolutions: {
          async resolveWorkflowCandidatePlugins(
            _actor: unknown,
            command: { selections: PluginProviderSelectionInput[] }
          ) {
            workflowSubmitted = command.selections;
            return [];
          }
        } as unknown as CandidatePluginResolutionService,
        authorize: async () => true,
        resolveActor: (request) => ({
          tenantId: 'tenant-1',
          userId: String(request.headers['x-test-user'] ?? 'alice')
        })
      });
      await app.ready();
      const alice = { 'x-test-user': 'alice' };
      const bob = { 'x-test-user': 'bob' };
      const listed = await app.inject({ url: '/api/v1/plugin-market/offers', headers: alice });
      expect(listed.statusCode).toBe(200);
      const offers = listed.json<{ items: { latestKnown: Record<string, string> }[] }>().items;
      expect(offers).toHaveLength(1);
      expect(listed.json().items[0].availability.status).toBe('available');
      expect(listed.json().items[0].assemblyClass).toBe('execution_extension');
      const ref = offers[0]!.latestKnown;
      const otherUser = await app.inject({ url: '/api/v1/plugin-market/offers', headers: bob });
      expect(otherUser.json().items).toHaveLength(0);
      const detailUrl = `/api/v1/plugin-market/offers/detail?offerId=${ref['offerId']}&revisionId=${ref['revisionId']}&digest=${ref['digest']}`;
      expect((await app.inject({ url: detailUrl, headers: bob })).statusCode).toBe(404);
      const detail = await app.inject({ url: detailUrl, headers: alice });
      expect(detail.statusCode).toBe(200);
      expect(detail.json().offer.dependencies).toEqual([]);
      expect(detail.json().offer.contributions).toEqual([]);
      expect(detail.json().offer.runtimeProvider.definitionRevisionDigest).toBe(
        view.definitionRevisionDigest
      );

      const policyResponse = await app.inject({
        url: '/api/v1/plugin-market/policies/detail?subjectKind=agent&subjectId=agent-1',
        headers: alice
      });
      expect(policyResponse.statusCode).toBe(200);
      const policy = policyResponse.json();
      expect(policy.slots).toEqual([
        expect.objectContaining({
          slotId: 'tools',
          contract: 'harness.tool.v1',
          assemblyClass: 'execution_extension',
          minSelections: 1,
          maxSelections: 1,
          requiredOperations: ['search'],
          definitionRevisionDigest: view.definitionRevisionDigest
        })
      ]);
      const selection = {
        subject: { kind: 'agent', id: 'agent-1' },
        policy: policy.ref,
        slots: [{ slotId: 'tools', mode: 'explicit', offers: [ref] }]
      };
      const prepared = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/selections/preview',
        headers: alice,
        payload: selection
      });
      expect(prepared.statusCode).toBe(200);
      expect(digestOf(prepared.json().selection.slots)).toMatch(/^sha256:[0-9a-f]{64}$/);

      const workflowPolicyResponse = await app.inject({
        url: '/api/v1/plugin-market/policies/detail?subjectKind=workflow&subjectId=workflow-1',
        headers: alice
      });
      expect(workflowPolicyResponse.statusCode).toBe(200);
      const workflowPolicy = workflowPolicyResponse.json();
      expect(workflowPolicy.slots[0].slotId).toBe('workflow-tools');
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections/preview',
            headers: alice,
            payload: {
              subject: { kind: 'workflow', id: 'workflow-1' },
              policy: workflowPolicy.ref,
              slots: [{ slotId: 'workflow-tools', mode: 'explicit', offers: [ref] }]
            }
          })
        ).statusCode
      ).toBe(200);

      const workflowSave = {
        subject: { kind: 'workflow', id: 'workflow-1' },
        policy: workflowPolicy.ref,
        slots: [{ slotId: 'workflow-tools', mode: 'explicit', offers: [ref] }],
        expectedSubjectVersion: 0
      };
      const concurrent = await Promise.all(
        ['workflow-save-a', 'workflow-save-a'].map((key) =>
          app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections',
            headers: { ...alice, 'idempotency-key': key },
            payload: workflowSave
          })
        )
      );
      expect(concurrent.map((result) => result.statusCode).sort()).toEqual([200, 201]);
      expect(concurrent[0]!.json().selection).toEqual(concurrent[1]!.json().selection);
      const workflowSavedRef = concurrent[0]!.json().selection;
      const workflowResolved = await app.inject({
        method: 'POST',
        url: '/api/v1/workflows/candidates/plugin-resolutions/from-market?workflowId=workflow-1&candidateId=workflow-candidate-1',
        headers: alice,
        payload: { selection: workflowSavedRef }
      });
      expect(workflowResolved.statusCode, workflowResolved.body).toBe(201);
      expect(workflowSubmitted).toEqual([
        {
          bindingId: 'workflow-tools',
          package: {
            installationHandle: view.installationHandle,
            projectionDigest: view.projectionDigest,
            componentKey: view.componentKey,
            definitionRevisionDigest: view.definitionRevisionDigest
          }
        }
      ]);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/workflows/candidates/plugin-resolutions/from-market?workflowId=workflow-other&candidateId=workflow-candidate-1',
            headers: alice,
            payload: { selection: workflowSavedRef }
          })
        ).statusCode
      ).toBe(404);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections',
            headers: { ...alice, 'idempotency-key': 'workflow-save-b' },
            payload: workflowSave
          })
        ).statusCode
      ).toBe(409);
      expect(
        (
          await pool.query(
            `SELECT generation FROM plugin_market_subject_bindings
         WHERE tenant_id=$1 AND subject_kind='workflow' AND subject_id=$2`,
            ['tenant-1', 'workflow-1']
          )
        ).rows[0]?.['generation']
      ).toBe('1');
      expect(
        (
          await pool.query(
            `SELECT 1 FROM plugin_market_selection_requests
         WHERE tenant_id=$1 AND subject_kind='workflow' AND subject_id=$2`,
            ['tenant-1', 'workflow-1']
          )
        ).rowCount
      ).toBe(1);

      const savePayload = { ...selection, expectedSubjectVersion: 0 };
      const saved = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/selections',
        headers: { ...alice, 'idempotency-key': 'market-agent-offer-1' },
        payload: savePayload
      });
      expect(saved.statusCode).toBe(201);
      const savedRef = saved.json().selection;
      const replay = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/selections',
        headers: { ...alice, 'idempotency-key': 'market-agent-offer-1' },
        payload: savePayload
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json()).toMatchObject({
        selection: savedRef,
        binding: { generation: 1 },
        createdRevision: false,
        replay: true,
        currentlyBound: true
      });
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections',
            headers: { ...alice, 'idempotency-key': 'market-agent-offer-1' },
            payload: { ...savePayload, expectedSubjectVersion: 1 }
          })
        ).statusCode
      ).toBe(409);

      const rebound = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/selections',
        headers: { ...alice, 'idempotency-key': 'market-agent-offer-3' },
        payload: { ...selection, expectedSubjectVersion: 1 }
      });
      expect(rebound.statusCode).toBe(201);
      expect(rebound.json().binding.generation).toBe(2);
      expect(
        (
          await pool.query(
            `SELECT 1 FROM plugin_market_selections
         WHERE tenant_id=$1 AND subject_kind='agent' AND subject_id=$2`,
            ['tenant-1', 'agent-1']
          )
        ).rowCount
      ).toBe(2);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections',
            headers: { ...alice, 'idempotency-key': 'market-agent-offer-1' },
            payload: savePayload
          })
        ).json().currentlyBound
      ).toBe(false);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections',
            headers: { ...alice, 'idempotency-key': 'market-agent-offer-2' },
            payload: savePayload
          })
        ).statusCode
      ).toBe(409);
      const resolveFromMarket = () =>
        app.inject({
          method: 'POST',
          url: '/api/v1/agents/candidates/plugin-resolutions/from-market?agentId=agent-1&candidateId=candidate-1',
          headers: alice,
          payload: { selection: savedRef }
        });
      const resolvedMarket = await resolveFromMarket();
      expect(resolvedMarket.statusCode, resolvedMarket.body).toBe(201);
      expect(submitted).toEqual([
        {
          bindingId: 'tools',
          package: {
            installationHandle: view.installationHandle,
            projectionDigest: view.projectionDigest,
            componentKey: view.componentKey,
            definitionRevisionDigest: view.definitionRevisionDigest
          }
        }
      ]);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/agents/candidates/plugin-resolutions/from-market?agentId=agent-1&candidateId=candidate-1',
            headers: bob,
            payload: { selection: savedRef }
          })
        ).statusCode
      ).toBe(409);

      extraView = {
        ...view,
        installationHandle: 'installation-wrong',
        componentKey: 'wrong-component',
        definitionRevisionDigest: `sha256:${'7'.repeat(64)}`
      };
      const withWrongOffer = await app.inject({
        url: '/api/v1/plugin-market/offers',
        headers: alice
      });
      const wrongRef = withWrongOffer
        .json()
        .items.find(
          (item: { latestKnown: { offerId: string } }) =>
            item.latestKnown.offerId !== ref['offerId']
        )?.latestKnown;
      expect(wrongRef).toBeDefined();
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections/preview',
            headers: alice,
            payload: {
              ...selection,
              slots: [{ slotId: 'tools', mode: 'explicit', offers: [wrongRef] }]
            }
          })
        ).statusCode
      ).toBe(422);
      extraView = null;

      active = false;
      const retiredReplay = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/selections',
        headers: { ...alice, 'idempotency-key': 'market-agent-offer-1' },
        payload: savePayload
      });
      expect(retiredReplay.statusCode).toBe(200);
      expect(retiredReplay.json().selection).toEqual(savedRef);
      expect(
        (await app.inject({ url: '/api/v1/plugin-market/offers', headers: alice })).json().items
      ).toHaveLength(0);
      const stale = await app.inject({
        method: 'POST',
        url: '/api/v1/plugin-market/selections/preview',
        headers: alice,
        payload: selection
      });
      expect(stale.statusCode).toBe(422);
      expect((await resolveFromMarket()).statusCode).toBe(409);
      draftDigest = `sha256:${'6'.repeat(64)}`;
      const changedPolicy = await app.inject({
        url: '/api/v1/plugin-market/policies/detail?subjectKind=agent&subjectId=agent-1',
        headers: alice
      });
      expect(changedPolicy.json().ref.digest).not.toBe(policy.ref.digest);
      expect(
        (
          await app.inject({
            method: 'POST',
            url: '/api/v1/plugin-market/selections/preview',
            headers: alice,
            payload: selection
          })
        ).statusCode
      ).toBe(409);
      expect(
        (
          await pool.query(
            'SELECT 1 FROM plugin_market_offer_revisions WHERE tenant_id=$1 AND offer_id=$2',
            ['tenant-1', ref['offerId']]
          )
        ).rowCount
      ).toBe(1);
      expect(
        (
          await pool.query(
            'SELECT 1 FROM plugin_market_offers WHERE tenant_id=$1 AND offer_id=$2',
            ['tenant-1', ref['offerId']]
          )
        ).rowCount
      ).toBe(0);
    } finally {
      await app.close();
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  }
);

it.skipIf(!existsSync(configPath))(
  'holds Agent and Workflow draft revisions while a selection transaction reads them',
  async () => {
    const config = await loadConfig(configPath);
    if (!config.database) throw new Error('Test database is unavailable');
    const schema = `market_draft_lock_${randomUUID().replaceAll('-', '')}`;
    const pool = createPool({ ...config.database, schema, maxConnections: 2 }, () => undefined);
    try {
      await migrate(pool, resolve('migrations'), schema);
      await pool.query(
        `INSERT INTO agents (id, tenant_id, name, created_by, updated_by)
         VALUES ('agent-1','tenant-1','Agent','alice','alice')`
      );
      await pool.query(
        `INSERT INTO agent_drafts
         (id, tenant_id, agent_id, spec, digest, created_by, updated_by)
         VALUES ('agent-draft-1','tenant-1','agent-1','{}',$1,'alice','alice')`,
        [`sha256:${'a'.repeat(64)}`]
      );
      await pool.query(
        `INSERT INTO workflows (id, tenant_id, name, created_by, updated_by)
         VALUES ('workflow-1','tenant-1','Workflow','alice','alice')`
      );
      await pool.query(
        `INSERT INTO workflow_drafts
         (id, tenant_id, workflow_id, spec, digest, created_by, updated_by)
         VALUES ('workflow-draft-1','tenant-1','workflow-1','{}',$1,'alice','alice')`,
        [`sha256:${'b'.repeat(64)}`]
      );
      const store = new PgAgentPlatformStore(pool);
      for (const [kind, table] of [
        ['agent', 'agent_drafts'],
        ['workflow', 'workflow_drafts']
      ] as const) {
        const reader = await pool.connect();
        const writer = await pool.connect();
        try {
          await reader.query('BEGIN');
          await writer.query('BEGIN');
          await writer.query("SET LOCAL lock_timeout = '100ms'");
          const draft =
            kind === 'agent'
              ? await store.getDraft('tenant-1', 'agent-1', { client: reader, lock: 'share' })
              : await store.getWorkflowDraft('tenant-1', 'workflow-1', {
                  client: reader,
                  lock: 'share'
                });
          if (!draft) throw new Error(`${kind} draft was not found`);
          expect(draft.id).toBe(`${kind}-draft-1`);
          await expect(
            writer.query(`UPDATE ${table} SET digest=$1 WHERE id=$2`, [
              `sha256:${'c'.repeat(64)}`,
              draft.id
            ])
          ).rejects.toMatchObject({ code: '55P03' });
          await writer.query('ROLLBACK');
          await reader.query('COMMIT');
          await writer.query(`UPDATE ${table} SET digest=$1 WHERE id=$2`, [
            `sha256:${'c'.repeat(64)}`,
            draft.id
          ]);
        } finally {
          await reader.query('ROLLBACK');
          reader.release();
          writer.release();
        }
      }
    } finally {
      await pool.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`);
      await pool.end();
    }
  }
);
