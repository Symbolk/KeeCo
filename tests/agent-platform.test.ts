import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentAuthoringService,
  AgentPlatformError,
  InMemoryAgentPlatformStore,
  PgAgentPlatformStore,
  emptyEditorDocument,
  fingerprintSpec,
  parseAgentSpec,
  type AgentPlatformStore,
  type AgentSpec
} from '@keeco/agent-platform';

/**
 * P12a core: authoring semantics ported from the legacy Go domain — create
 * idempotency fingerprint pairs, draft/editor CAS, zoom floor, draft-tolerant
 * fingerprinting vs strict canonicalization, immutable revision pins, and
 * total tenant isolation. Runs the identical contract against the in-memory
 * and PostgreSQL adapters.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const validSpec = (name = 'Support Bot'): AgentSpec =>
  parseAgentSpec({
    apiVersion: 'agent.tlaic.io/v1alpha1',
    kind: 'Agent',
    metadata: { key: 'support-bot', name, tags: ['b', 'a'] },
    instructions: { system: 'You help users.' },
    graph: {
      nodes: [{ id: 'start', kind: 'llm', name: 'Start' }],
      controlEdges: []
    },
    triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
  });

interface Harness {
  service: AgentAuthoringService;
  store: AgentPlatformStore;
}

function contractSuite(label: string, make: () => Promise<Harness>): void {
  describe(`agent platform core (${label})`, () => {
    it('creates the agent + draft + editor trio with a fingerprinted draft', async () => {
      const { service } = await make();
      const { agent, replayed } = await service.createAgent({
        tenantId: 't1',
        name: 'Support Bot',
        actor: 'user-1'
      });
      expect(replayed).toBe(false);
      expect(agent.version).toBe(1);
      const draft = await service.getDraft('t1', agent.id);
      expect(draft.spec.apiVersion).toBe('agent.tlaic.io/v1alpha1');
      expect(draft.digest).toMatch(/^sha256:[0-9a-f]{64}$/);
      const editor = await service.getEditorDocument('t1', agent.id);
      expect(editor.viewVersion).toBe(1);
      expect(editor.document.viewport.zoom).toBe(1);
    });

    it('replays create idempotency by fingerprint and conflicts on divergence', async () => {
      const { service } = await make();
      const first = await service.createAgent({
        tenantId: 't1',
        name: 'Bot',
        actor: 'user-1',
        spec: validSpec('Bot'),
        idempotencyKey: 'create-1'
      });
      const replay = await service.createAgent({
        tenantId: 't1',
        name: 'Bot',
        actor: 'user-1',
        spec: validSpec('Bot'),
        idempotencyKey: 'create-1'
      });
      expect(replay.replayed).toBe(true);
      expect(replay.agent.id).toBe(first.agent.id);
      await expect(
        service.createAgent({
          tenantId: 't1',
          name: 'Bot',
          actor: 'user-1',
          spec: validSpec('Different Bot'),
          idempotencyKey: 'create-1'
        })
      ).rejects.toMatchObject({ code: 'agent_idempotency_conflict' });
      // A key alone without its fingerprint pair is rejected up front.
      await expect(
        service.createAgent({
          tenantId: 't1',
          name: 'Bot',
          actor: 'user-1',
          spec: validSpec(),
          idempotencyKey: 'bad	key'
        })
      ).rejects.toMatchObject({ code: 'agent_invalid' });
    });

    it('updates drafts under CAS and re-fingerprints the digest', async () => {
      const { service } = await make();
      const { agent } = await service.createAgent({
        tenantId: 't1',
        name: 'Bot',
        actor: 'user-1',
        spec: validSpec()
      });
      const draft = await service.getDraft('t1', agent.id);
      await expect(
        service.updateDraft({
          tenantId: 't1',
          agentId: agent.id,
          expectedVersion: 99,
          spec: validSpec('V2'),
          actor: 'user-1'
        })
      ).rejects.toMatchObject({ code: 'agent_version_conflict' });
      const updated = await service.updateDraft({
        tenantId: 't1',
        agentId: agent.id,
        expectedVersion: draft.version,
        spec: validSpec('V2'),
        actor: 'user-2'
      });
      expect(updated.version).toBe(draft.version + 1);
      expect(updated.updatedBy).toBe('user-2');
      expect(updated.digest).not.toBe(draft.digest);
    });

    it('saves incomplete drafts but refuses identity violations', async () => {
      const { service } = await make();
      // Dangling edge: fingerprint path (save) must accept, validation reports.
      const incomplete = parseAgentSpec({
        apiVersion: 'agent.tlaic.io/v1alpha1',
        kind: 'Agent',
        metadata: { key: 'wip', name: 'WIP' },
        graph: { nodes: [], controlEdges: [{ from: 'ghost', to: 'nowhere' }] }
      });
      const { agent } = await service.createAgent({
        tenantId: 't1',
        name: 'WIP',
        actor: 'user-1',
        spec: incomplete
      });
      const issues = await service.validateDraft('t1', agent.id);
      expect(issues.some((i) => i.code === 'edge_from_dangling' && i.severity === 'error')).toBe(
        true
      );
      await expect(
        service.createAgent({
          tenantId: 't1',
          name: 'Bad',
          actor: 'user-1',
          spec: { apiVersion: 'v9', kind: 'Robot', metadata: { key: 'x', name: 'x' } }
        })
      ).rejects.toMatchObject({ code: 'agent_invalid' });
    });

    it('enforces the editor zoom floor and view CAS', async () => {
      const { service } = await make();
      const { agent } = await service.createAgent({
        tenantId: 't1',
        name: 'Bot',
        actor: 'user-1'
      });
      const editor = await service.getEditorDocument('t1', agent.id);
      const document = emptyEditorDocument();
      const tooSmall = {
        ...document,
        viewport: { ...document.viewport, zoom: 0.001 }
      };
      await expect(
        service.updateEditorDocument({
          tenantId: 't1',
          agentId: agent.id,
          expectedViewVersion: 1,
          document: tooSmall,
          actor: 'user-1'
        })
      ).rejects.toMatchObject({ code: 'agent_invalid' });
      const moved = {
        ...document,
        nodeViews: [{ nodeId: 'start', x: 10, y: 20, width: 200, height: 80 }]
      };
      const saved = await service.updateEditorDocument({
        tenantId: 't1',
        agentId: agent.id,
        expectedViewVersion: editor.viewVersion,
        document: moved,
        actor: 'user-1'
      });
      expect(saved.viewVersion).toBe(2);
      expect(saved.viewDigest).not.toBe(editor.viewDigest);
      await expect(
        service.updateEditorDocument({
          tenantId: 't1',
          agentId: agent.id,
          expectedViewVersion: 1,
          document: moved,
          actor: 'user-1'
        })
      ).rejects.toMatchObject({ code: 'agent_version_conflict' });
    });

    it('pins immutable revisions only from valid specs, idempotently', async () => {
      const { service } = await make();
      const invalid = await service.createAgent({
        tenantId: 't1',
        name: 'Broken',
        actor: 'user-1',
        spec: parseAgentSpec({
          apiVersion: 'agent.tlaic.io/v1alpha1',
          kind: 'Agent',
          metadata: { key: '', name: '' },
          graph: { nodes: [], controlEdges: [{ from: 'x', to: 'y' }] }
        })
      });
      await expect(
        service.pinRevision({ tenantId: 't1', agentId: invalid.agent.id, actor: 'user-1' })
      ).rejects.toMatchObject({ code: 'agent_spec_not_valid' });

      const { agent } = await service.createAgent({
        tenantId: 't1',
        name: 'Bot',
        actor: 'user-1',
        spec: validSpec()
      });
      const pinned = await service.pinRevision({ tenantId: 't1', agentId: agent.id, actor: 'u' });
      expect(pinned.revisionDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(pinned.candidateId).toBeNull();
      const again = await service.pinRevision({ tenantId: 't1', agentId: agent.id, actor: 'u' });
      expect(again.id).toBe(pinned.id);

      // Later draft edits never touch the pinned revision's snapshot.
      await service.updateDraft({
        tenantId: 't1',
        agentId: agent.id,
        expectedVersion: 1,
        spec: validSpec('Renamed Bot'),
        actor: 'user-1'
      });
      const reread = await service.getRevision('t1', pinned.id);
      expect(reread.canonicalSpec.metadata.name).toBe('Support Bot');
      expect(reread.createdAt).toEqual(pinned.createdAt);
    });

    it('closes every read to foreign tenants', async () => {
      const { service } = await make();
      const { agent } = await service.createAgent({
        tenantId: 't1',
        name: 'Bot',
        actor: 'user-1'
      });
      await expect(service.getAgent('t2', agent.id)).rejects.toMatchObject({
        code: 'agent_not_found'
      });
      await expect(service.getDraft('t2', agent.id)).rejects.toMatchObject({
        code: 'agent_not_found'
      });
      expect(await service.listAgents('t2')).toEqual([]);
    });

    it('normalization makes digests collection-order independent', async () => {
      const a = validSpec();
      const b = structuredClone(validSpec());
      b.metadata.tags = ['a', 'b'];
      expect(a.metadata.tags).toEqual(['b', 'a']);
      expect(fingerprintSpec(a).digest).toBe(fingerprintSpec(b).digest);
      expect(fingerprintSpec(a).digest.startsWith('sha256:')).toBe(true);
    });
  });
}

contractSuite('memory', () => {
  const store = new InMemoryAgentPlatformStore();
  return Promise.resolve({ service: new AgentAuthoringService(store), store });
});

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent platform core (PostgreSQL)', () => {
  async function makePg(): Promise<Harness> {
    const fileConfig = await loadConfig(databaseConfig);
    if (!fileConfig.database) throw new Error('Integration database is not configured');
    const pool = createPool(fileConfig.database, () => {});
    cleanup.push(() => pool.end());
    await migrate(pool, resolve('migrations'), fileConfig.database.schema);
    await pool.query(
      `TRUNCATE workflow_plugin_resolutions, agent_installation_configurations, agent_evidence, agent_candidate_configuration_resolutions, plugin_resolutions, plugin_provider_revisions, plugin_definitions,
       agent_candidate_artifacts, agent_construction_artifacts,
       agent_artifact_revisions, agent_candidate_sources,
       agent_construction_step_evidence, agent_construction_resolution_items,
       agent_construction_outputs, agent_construction_inputs,
       agent_construction_runs, agent_source_snapshots, agent_installations, agent_release_revocations, agent_releases,
       agent_admission_decisions, agent_candidates, agent_revisions,
       agent_editor_documents, agent_drafts, agent_runtime_package_drafts, agents`
    );
    const store = new PgAgentPlatformStore(pool);
    return { service: new AgentAuthoringService(store), store };
  }

  // The full contract runs against PostgreSQL too.
  contractSuite('pg', makePg);

  it('enforces the one-draft-per-agent invariant at the database level', async () => {
    const { service, store } = await makePg();
    const { agent } = await service.createAgent({
      tenantId: 't1',
      name: 'Bot',
      actor: 'user-1'
    });
    const draft = await service.getDraft('t1', agent.id);
    await expect(
      store.createAgent(agent, draft, {
        ...(await service.getEditorDocument('t1', agent.id))
      })
    ).rejects.toThrow();
  });

  it('maps AgentPlatformError codes stably', () => {
    const error = new AgentPlatformError('agent_version_conflict', 'x');
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('agent_version_conflict');
  });
});
