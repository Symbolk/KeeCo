import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '@keeco/config';
import { createPool, migrate } from '@keeco/storage';
import {
  AgentAuthoringService,
  baselinePackageManifestYaml,
  ConstructionService,
  InMemoryAgentPlatformStore,
  PgAgentPlatformStore,
  marshalConstructionSource,
  parseAgentSpec,
  RuntimePackageDraftService,
  unmarshalConstructionSource,
  type AgentPlatformStore,
  type AgentSpec,
  type ConstructionCoordinator,
  type ConstructionSource
} from '@keeco/agent-platform';

/**
 * P12c batch 6 b-1 construction (build plane) contract: the four source
 * adapters, the run state machine, idempotent start, draft-drift blocking,
 * bounded artifact-build retry and the sensitive-material gates. Runs
 * identically against the in-memory and PostgreSQL adapters. No build
 * sandbox is attached: artifact supply-chain steps must fail bounded
 * (artifact_build_unavailable + retry), never fabricate a build.
 */

const cleanup: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

const SPEC = {
  apiVersion: 'agent.tlaic.io/v1alpha1',
  kind: 'Agent',
  metadata: { key: 'support-bot', name: 'Support Bot' },
  instructions: { system: 'You help users.' },
  graph: { nodes: [{ id: 'start', kind: 'llm', name: 'Start' }], controlEdges: [] },
  triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
};

const ARTIFACT_SPEC: AgentSpec = parseAgentSpec({
  ...SPEC,
  dependencyRequirements: [
    { id: 'runtime', kind: 'artifact', revisionDigest: `sha256:${'b'.repeat(64)}` }
  ]
});

const GIT_SOURCE: ConstructionSource = {
  kind: 'git',
  version: 'git/v2',
  git: {
    repositoryUrl: 'https://git.example.com/team/agent.git',
    commitSha: 'c'.repeat(40),
    subdirectory: ''
  }
};

class ManualCoordinator implements ConstructionCoordinator {
  readonly dispatched: string[] = [];
  dispatch(key: string): void {
    this.dispatched.push(key);
  }
}

const STOP = new Error('stop-execution-loop');

interface Harness {
  authoring: AgentAuthoringService;
  construction: ConstructionService;
  coordinator: ManualCoordinator;
  store: AgentPlatformStore;
}

function makeHarness(store: AgentPlatformStore): Harness {
  const coordinator = new ManualCoordinator();
  const construction = new ConstructionService(store, {
    coordinator,
    sleep: () => Promise.reject(STOP)
  });
  return { authoring: new AgentAuthoringService(store), construction, coordinator, store };
}

async function agentWithDraft(h: Harness, spec: unknown = SPEC, tenantId = 't1') {
  const { agent } = await h.authoring.createAgent({
    tenantId,
    name: 'Support Bot',
    actor: 'author-1',
    spec
  });
  const draft = await h.authoring.getDraft(tenantId, agent.id);
  return { agent, draft };
}

const NATIVE_REQUEST = { kind: 'native', version: 'native/v1', native: {} } as const;

async function startNative(h: Harness, agentId: string, key = 'construction-1') {
  return h.construction.startConstruction(
    { tenantId: 't1', userId: 'author-1' },
    {
      agentId,
      expectedDraftVersion: 1,
      idempotencyKey: key,
      source: NATIVE_REQUEST
    }
  );
}

function contractSuite(label: string, make: () => Promise<Harness>): void {
  describe(`agent construction (${label})`, () => {
    it('runs the native chain to succeeded and mints a candidate', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      const { run, replayed } = await startNative(h, agent.id);
      expect(replayed).toBe(false);
      expect(h.coordinator.dispatched).toEqual([`construction:t1:${run.id}`]);

      await h.construction.executeConstruction('t1', run.id);

      const done = await h.construction.getConstruction('t1', agent.id, run.id);
      expect(done.status).toBe('succeeded');
      expect(done.candidateId).not.toBeNull();
      const candidate = await h.store.getCandidate('t1', done.candidateId as string);
      expect(candidate?.behaviorDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(candidate?.requiredSuites).toContain('workflow-static');
      // The candidate write CAS-bumped the draft.
      expect((await h.authoring.getDraft('t1', agent.id)).version).toBe(2);
      const items = await h.construction.listResolutionItems('t1', agent.id, run.id);
      expect(items).toEqual([]);
    });

    it('replays start by idempotency key and rejects fingerprint drift', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      const first = await startNative(h, agent.id);
      const replay = await startNative(h, agent.id);
      expect(replay.replayed).toBe(true);
      expect(replay.run.id).toBe(first.run.id);
      await expect(
        h.construction.startConstruction(
          { tenantId: 't1', userId: 'author-1' },
          {
            agentId: agent.id,
            expectedDraftVersion: 99,
            idempotencyKey: 'construction-1',
            source: NATIVE_REQUEST
          }
        )
      ).rejects.toMatchObject({ code: 'construction_idempotency_conflict' });
      // A different key never collides.
      const other = await startNative(h, agent.id, 'construction-2');
      expect(other.run.id).not.toBe(first.run.id);
    });

    it('rejects a stale expected draft version at start', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      await expect(
        h.construction.startConstruction(
          { tenantId: 't1', userId: 'author-1' },
          {
            agentId: agent.id,
            expectedDraftVersion: 7,
            idempotencyKey: 'stale-1',
            source: NATIVE_REQUEST
          }
        )
      ).rejects.toMatchObject({ code: 'construction_draft_version_conflict' });
    });

    it('blocks the run when the draft drifts mid-flight', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      const { run } = await startNative(h, agent.id);
      await h.authoring.updateDraft({
        tenantId: 't1',
        agentId: agent.id,
        expectedVersion: 1,
        spec: { ...SPEC, instructions: { system: 'Edited while building.' } },
        actor: 'author-1'
      });
      await h.construction.executeConstruction('t1', run.id);
      const done = await h.construction.getConstruction('t1', agent.id, run.id);
      expect(done.status).toBe('blocked');
      expect(done.lastErrorCode).toBe('construction_draft_version_conflict');
      expect(await h.construction.listConstructions('t1', agent.id, undefined, 10)).toHaveLength(1);
    });

    it('ends a git source without a manifest in needs_resolution', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      const { run } = await h.construction.startConstruction(
        { tenantId: 't1', userId: 'author-1' },
        {
          agentId: agent.id,
          expectedDraftVersion: 1,
          idempotencyKey: 'git-1',
          source: GIT_SOURCE
        }
      );
      await h.construction.executeConstruction('t1', run.id);
      const done = await h.construction.getConstruction('t1', agent.id, run.id);
      expect(done.status).toBe('needs_resolution');
      const items = await h.construction.listResolutionItems('t1', agent.id, run.id);
      expect(items.map((item) => item.code)).toEqual(['git_native_manifest_missing']);
    });

    it('ends an OCI source whose manifest digest disagrees in needs_resolution', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      const source: ConstructionSource = {
        kind: 'oci',
        version: 'oci/v1',
        oci: {
          reference: `registry.example.com/team/agent@sha256:${'a'.repeat(64)}`,
          inputReference: '',
          acquisition: 'registry',
          registryAuthenticationRequired: false,
          manifest: ARTIFACT_SPEC,
          manifestDraftDigest: ''
        }
      };
      const { run } = await h.construction.startConstruction(
        { tenantId: 't1', userId: 'author-1' },
        {
          agentId: agent.id,
          expectedDraftVersion: 1,
          idempotencyKey: 'oci-1',
          source
        }
      );
      await h.construction.executeConstruction('t1', run.id);
      const done = await h.construction.getConstruction('t1', agent.id, run.id);
      expect(done.status).toBe('needs_resolution');
      const items = await h.construction.listResolutionItems('t1', agent.id, run.id);
      expect(items.map((item) => item.code)).toContain('oci_artifact_digest_mismatch');
    });

    it('releases an artifact-pending git source for bounded retry without a sandbox', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      const source: ConstructionSource = {
        kind: 'git',
        version: 'git/v2',
        git: {
          repositoryUrl: 'https://git.example.com/team/agent.git',
          commitSha: 'd'.repeat(40),
          subdirectory: '',
          buildPlan: { kind: 'dockerfile', descriptorPath: 'Dockerfile' },
          manifest: ARTIFACT_SPEC as AgentSpec
        }
      };
      const { run } = await h.construction.startConstruction(
        { tenantId: 't1', userId: 'author-1' },
        {
          agentId: agent.id,
          expectedDraftVersion: 1,
          idempotencyKey: 'git-build-1',
          source
        }
      );
      await expect(h.construction.executeConstruction('t1', run.id)).rejects.toThrow(STOP);
      const pending = await h.construction.getConstruction('t1', agent.id, run.id);
      expect(pending.status).toBe('building_artifacts');
      expect(pending.lastErrorCode).toBe('artifact_build_unavailable');
      expect(pending.attemptCount).toBe(1);
      expect(pending.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
    });

    it('rejects untrusted source input at start', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h);
      await expect(
        h.construction.startConstruction(
          { tenantId: 't1', userId: 'author-1' },
          {
            agentId: agent.id,
            expectedDraftVersion: 1,
            idempotencyKey: 'evil-1',
            source: {
              kind: 'git',
              version: 'git/v2',
              git: {
                repositoryUrl: 'http://git.example.com/team/agent.git',
                commitSha: 'c'.repeat(40),
                subdirectory: ''
              }
            }
          }
        )
      ).rejects.toMatchObject({ code: 'construction_invalid' });
    });

    it('keeps the source wire round-trip byte and digest stable', async () => {
      const h = await make();
      void h;
      const source: ConstructionSource = {
        kind: 'git',
        version: 'git/v2',
        git: {
          repositoryUrl: 'https://git.example.com/team/agent.git',
          commitSha: 'e'.repeat(40),
          subdirectory: 'services/agent',
          buildPlan: { kind: 'buildpacks', descriptorPath: 'project.toml' },
          manifest: parseAgentSpec(SPEC)
        }
      };
      const body = marshalConstructionSource(source);
      const decoded = unmarshalConstructionSource(body);
      expect(marshalConstructionSource(decoded)).toBe(body);
    });

    it('rejects sensitive material embedded in the draft spec', async () => {
      const h = await make();
      const { agent } = await agentWithDraft(h, {
        ...SPEC,
        graph: {
          nodes: [{ id: 'start', kind: 'llm', name: 'Start', config: { password: 'hunter2' } }],
          controlEdges: []
        }
      });
      await expect(startNative(h, agent.id)).rejects.toMatchObject({
        code: 'construction_invalid'
      });
    });

    /**
     * P12c batch 6 b-3c: the oci.manifestDraftDigest binding to the persisted
     * runtime package draft (legacy construction.go:60-86).
     */
    describe('oci studio manifestDraftDigest binding', () => {
      const BASELINE_YAML = (() => {
        const yaml = baselinePackageManifestYaml('tl-claw');
        if (yaml === null) throw new Error('embedded baseline tl-claw is missing');
        return yaml;
      })();
      const ADMISSIBLE_YAML = BASELINE_YAML.replace(
        `sha256:${'0'.repeat(64)}`,
        `sha256:${'a'.repeat(64)}`
      );
      // OCI Studio spec: tagged, package key matches the baseline, exactly one
      // pinned model dependency (legacy resource-configuration gate).
      const OCI_STUDIO_SPEC = {
        ...SPEC,
        metadata: { key: 'tl-claw', name: 'Claw Bot', tags: ['oci-studio'] },
        dependencyRequirements: [
          { id: 'model-1', kind: 'model', revisionDigest: `sha256:${'c'.repeat(64)}` }
        ]
      };
      const ociSource = (manifestDraftDigest: string): ConstructionSource => ({
        kind: 'oci',
        version: 'oci/v1',
        oci: {
          reference: `registry.invalid/tlaic/tl-claw@sha256:${'a'.repeat(64)}`,
          inputReference: '',
          acquisition: 'registry',
          registryAuthenticationRequired: false,
          manifest: parseAgentSpec(OCI_STUDIO_SPEC),
          manifestDraftDigest
        }
      });
      function withDrafts(h: Harness): {
        construction: ConstructionService;
        drafts: RuntimePackageDraftService;
      } {
        const drafts = new RuntimePackageDraftService(h.store);
        return {
          drafts,
          construction: new ConstructionService(h.store, {
            coordinator: h.coordinator,
            sleep: () => Promise.reject(STOP),
            runtimePackageDrafts: drafts
          })
        };
      }
      const startOci = (
        construction: ConstructionService,
        agentId: string,
        digest: string,
        key = 'oci-draft-1'
      ) =>
        construction.startConstruction(
          { tenantId: 't1', userId: 'author-1' },
          {
            agentId,
            expectedDraftVersion: 1,
            idempotencyKey: key,
            source: ociSource(digest)
          }
        );

      it('still rejects an empty digest with oci_runtime_injection_missing', async () => {
        const h = await make();
        const { agent } = await agentWithDraft(h, OCI_STUDIO_SPEC);
        await expect(startOci(h.construction, agent.id, '')).rejects.toMatchObject({
          code: 'construction_invalid'
        });
        await expect(startOci(h.construction, agent.id, '', 'oci-draft-2')).rejects.toThrow(
          /oci_runtime_injection_missing/
        );
      });

      it('fails closed when the draft service is not configured', async () => {
        const h = await make();
        const { agent } = await agentWithDraft(h, OCI_STUDIO_SPEC);
        await expect(
          startOci(h.construction, agent.id, `sha256:${'d'.repeat(64)}`)
        ).rejects.toMatchObject({ code: 'construction_unavailable' });
      });

      it('rejects a pinned digest while only the baseline package exists', async () => {
        const h = await make();
        const { agent } = await agentWithDraft(h, OCI_STUDIO_SPEC);
        const { construction } = withDrafts(h);
        await expect(
          startOci(construction, agent.id, `sha256:${'d'.repeat(64)}`)
        ).rejects.toMatchObject({ code: 'oci_runtime_package_draft_mismatch' });
      });

      it('rejects a stale pinned digest after the draft moved on', async () => {
        const h = await make();
        const { agent } = await agentWithDraft(h, OCI_STUDIO_SPEC);
        const { construction, drafts } = withDrafts(h);
        await drafts.upsertDraft(
          { tenantId: 't1', userId: 'author-1' },
          { agentId: agent.id, expectedVersion: 0, manifest: ADMISSIBLE_YAML }
        );
        await expect(
          startOci(construction, agent.id, `sha256:${'f'.repeat(64)}`)
        ).rejects.toMatchObject({ code: 'oci_runtime_package_draft_mismatch' });
      });

      it('rejects a pinned draft that fails the admission decode', async () => {
        const h = await make();
        const { agent } = await agentWithDraft(h, OCI_STUDIO_SPEC);
        const { construction, drafts } = withDrafts(h);
        // Authoring-valid but admission-invalid (unresolved image digest).
        const created = await drafts.upsertDraft(
          { tenantId: 't1', userId: 'author-1' },
          { agentId: agent.id, expectedVersion: 0, manifest: BASELINE_YAML }
        );
        await expect(startOci(construction, agent.id, created.digest)).rejects.toMatchObject({
          code: 'agent_runtime_package_manifest_invalid'
        });
      });

      it('rejects a spec whose model dependency is not pinned exactly once', async () => {
        const h = await make();
        const { agent } = await agentWithDraft(h, {
          ...OCI_STUDIO_SPEC,
          dependencyRequirements: []
        });
        const { construction, drafts } = withDrafts(h);
        const created = await drafts.upsertDraft(
          { tenantId: 't1', userId: 'author-1' },
          { agentId: agent.id, expectedVersion: 0, manifest: ADMISSIBLE_YAML }
        );
        await expect(startOci(construction, agent.id, created.digest)).rejects.toThrow(
          /oci_resource_configuration_incomplete/
        );
      });

      it('admits the run when the persisted draft digest matches', async () => {
        const h = await make();
        const { agent } = await agentWithDraft(h, OCI_STUDIO_SPEC);
        const { construction, drafts } = withDrafts(h);
        const created = await drafts.upsertDraft(
          { tenantId: 't1', userId: 'author-1' },
          { agentId: agent.id, expectedVersion: 0, manifest: ADMISSIBLE_YAML }
        );
        const { run, replayed } = await startOci(construction, agent.id, created.digest);
        expect(replayed).toBe(false);
        expect(run.status).toBe('accepted');
        expect(h.coordinator.dispatched).toEqual([`construction:t1:${run.id}`]);
      });
    });
  });
}

contractSuite('memory', () => Promise.resolve(makeHarness(new InMemoryAgentPlatformStore())));

const databaseConfig = resolve('.local/test-database.yaml');
const describePg = existsSync(databaseConfig) ? describe : describe.skip;

describePg('agent construction (PostgreSQL)', () => {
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
       agent_construction_runs, agent_source_snapshots,
       agent_installations, agent_release_revocations, agent_releases,
       agent_admission_decisions, agent_candidates, agent_revisions,
       agent_editor_documents, agent_drafts, agent_runtime_package_drafts, agents`
    );
    return makeHarness(new PgAgentPlatformStore(pool));
  }

  contractSuite('pg', makePg);
});
