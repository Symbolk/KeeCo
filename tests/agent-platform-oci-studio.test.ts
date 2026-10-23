import { describe, expect, it } from 'vitest';
import {
  AgentAuthoringService,
  AgentLifecycleService,
  baselinePackageManifestYaml,
  ConstructionService,
  InMemoryAgentPlatformStore,
  InProcessConstructionCoordinator,
  OciStudioService,
  parseAgentSpec,
  projectOciStudioSnapshot,
  RuntimePackageDraftService,
  type AgentDraftRecord,
  type AgentRecord,
  type ArtifactRevision,
  type ConstructionRun,
  type OciStudioProjectionInput
} from '@keeco/agent-platform';

/**
 * P12c batch 6 b-2: OCI Studio stage projection. The pure projection covers
 * every legacy stage branch; the service test proves assembly over the real
 * store. Runtime package draft (b-3) and candidate configuration resolution
 * stay fail-closed on the legacy "not persisted" branches.
 */

const DIGEST_A = `sha256:${'a'.repeat(64)}`;
const DIGEST_B = `sha256:${'b'.repeat(64)}`;
const NOW = new Date('2026-09-18T01:00:00.000Z');

const agent: AgentRecord = {
  id: 'agent-1',
  tenantId: 't1',
  name: { zh: 'OCI Agent' },
  boundWorkflowId: null,
  avatarRef: null,
  a2aDisabled: false,
  version: 3,
  idempotencyKey: null,
  createFingerprint: null,
  createdBy: 'author-1',
  updatedBy: 'author-1',
  createdAt: NOW,
  updatedAt: NOW
};

const draft: AgentDraftRecord = {
  id: 'draft-1',
  tenantId: 't1',
  agentId: 'agent-1',
  spec: parseAgentSpec({
    apiVersion: 'agent.tlaic.io/v1alpha1',
    kind: 'Agent',
    metadata: { key: 'oci-agent', name: 'OCI Agent' }
  }),
  digest: DIGEST_A,
  version: 2,
  createdBy: 'author-1',
  updatedBy: 'author-1',
  createdAt: NOW,
  updatedAt: NOW
};

function makeRun(overrides: Partial<ConstructionRun> = {}): ConstructionRun {
  return {
    id: 'run-1',
    tenantId: 't1',
    agentId: 'agent-1',
    status: 'succeeded',
    candidateId: null,
    attemptCount: 1,
    nextAttemptAt: NOW,
    fenceToken: 1,
    lastErrorCode: null,
    sourceSnapshotId: null,
    idempotencyKey: null,
    idempotencyFingerprint: null,
    version: 5,
    createdBy: 'author-1',
    updatedBy: 'author-1',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides
  };
}

const PASSED_CHECKS = [
  'digest',
  'source-trust',
  'vulnerability',
  'sbom',
  'license',
  'configuration',
  'signature',
  'attestation',
  'oci-evidence'
].map((key) => ({
  key,
  result: 'passed' as const,
  outcome: 'passed' as const,
  reasonCode: '',
  executor: 'sandbox-1',
  evidenceDigest: DIGEST_B,
  findingCount: 0,
  metricKind: '',
  metricValue: 0,
  summary: 'ok'
}));

function makeArtifact(overrides: Partial<ArtifactRevision> = {}): ArtifactRevision {
  return {
    id: 'arev-1',
    tenantId: 't1',
    agentId: 'agent-1',
    sourceKind: 'oci',
    sourceRevision: DIGEST_A,
    sourceDigest: DIGEST_A,
    buildRequestDigest: DIGEST_A,
    buildPlanDigest: DIGEST_A,
    artifactReference: `registry.example.com/team/agent@${DIGEST_A}`,
    artifactDigest: DIGEST_A,
    runtimeManifest: '{}',
    manifestDigest: DIGEST_B,
    evidence: {
      sbom: DIGEST_B,
      provenance: DIGEST_B,
      signature: DIGEST_B,
      vulnerability: DIGEST_B,
      license: DIGEST_B,
      conformance: DIGEST_B
    },
    inspectionChecks: PASSED_CHECKS,
    policyRevision: 'policy/2026-09',
    environmentFingerprint: 'sandbox-local',
    builderIdentity: 'builder-1',
    revisionDigest: DIGEST_B,
    createdBy: 'api-direct',
    createdAt: NOW,
    ...overrides
  };
}

function inputOf(overrides: Partial<OciStudioProjectionInput> = {}): OciStudioProjectionInput {
  return {
    agent,
    draft,
    runtime: null,
    run: null,
    candidate: null,
    artifact: null,
    configuration: null,
    admissible: null,
    revisions: [],
    releases: [],
    ...overrides
  };
}

function stageMap(snapshot: ReturnType<typeof projectOciStudioSnapshot>) {
  return new Map(snapshot.stages.map((stage) => [stage.key, stage]));
}

describe('oci studio projection', () => {
  it('projects the cold start: no run, runtime draft never persisted', () => {
    const snapshot = projectOciStudioSnapshot(inputOf());
    expect(snapshot.agentId).toBe('agent-1');
    expect(snapshot.activeConstructionRunId).toBeUndefined();
    expect(snapshot.candidateId).toBeUndefined();
    expect(snapshot.version).toMatch(/^sha256:[0-9a-f]{64}$/);
    const stages = stageMap(snapshot);
    expect(stages.get('source')).toMatchObject({
      status: 'needs_resolution',
      reasonCode: 'runtime_package_draft_not_persisted'
    });
    expect(stages.get('source')?.sources.map((source) => source.kind)).toEqual([
      'agent',
      'agent_draft'
    ]);
    expect(stages.get('preparation')).toMatchObject({
      status: 'not_started',
      reasonCode: 'preparation_not_started'
    });
    expect(stages.get('plugins')).toMatchObject({
      status: 'blocked',
      reasonCode: 'preparation_not_passed'
    });
    expect(stages.get('validation')).toMatchObject({
      status: 'not_started',
      reasonCode: 'candidate_not_created'
    });
    expect(stages.get('activation')).toMatchObject({
      status: 'blocked',
      reasonCode: 'validation_not_passed'
    });
    expect(stages.get('operations')).toMatchObject({
      status: 'blocked',
      reasonCode: 'activation_not_completed'
    });
  });

  it('projects a running construction as preparation running', () => {
    const snapshot = projectOciStudioSnapshot(
      inputOf({ run: makeRun({ status: 'building_artifacts' }) })
    );
    expect(snapshot.activeConstructionRunId).toBe('run-1');
    expect(stageMap(snapshot).get('preparation')).toMatchObject({
      status: 'running',
      reasonCode: 'preparation_running'
    });
  });

  it('fails preparation when the inspection report is missing or incomplete', () => {
    const missing = projectOciStudioSnapshot(inputOf({ run: makeRun() }));
    expect(stageMap(missing).get('preparation')).toMatchObject({
      status: 'failed',
      reasonCode: 'inspection_report_missing'
    });

    const incomplete = projectOciStudioSnapshot(
      inputOf({
        run: makeRun(),
        artifact: makeArtifact({ inspectionChecks: PASSED_CHECKS.slice(0, 4) })
      })
    );
    expect(stageMap(incomplete).get('preparation')).toMatchObject({
      status: 'failed',
      reasonCode: 'inspection_report_incomplete'
    });
  });

  it('maps failed checks to policy-blocked or execution-failed', () => {
    const policy = projectOciStudioSnapshot(
      inputOf({
        run: makeRun(),
        artifact: makeArtifact({
          inspectionChecks: PASSED_CHECKS.map((check) =>
            check.key === 'vulnerability'
              ? { ...check, result: 'failed' as const, outcome: 'policy_failed' as const }
              : check
          )
        })
      })
    );
    expect(stageMap(policy).get('preparation')).toMatchObject({
      status: 'blocked',
      reasonCode: 'inspection_policy_failed'
    });

    const crashed = projectOciStudioSnapshot(
      inputOf({
        run: makeRun(),
        artifact: makeArtifact({
          inspectionChecks: PASSED_CHECKS.map((check) =>
            check.key === 'sbom'
              ? { ...check, result: 'failed' as const, outcome: 'execution_failed' as const }
              : check
          )
        })
      })
    );
    expect(stageMap(crashed).get('preparation')).toMatchObject({
      status: 'failed',
      reasonCode: 'inspection_execution_failed'
    });
  });

  it('needs runtime authority after preparation passes (b-3 fail-closed)', () => {
    const snapshot = projectOciStudioSnapshot(
      inputOf({ run: makeRun(), artifact: makeArtifact() })
    );
    const stages = stageMap(snapshot);
    expect(stages.get('preparation')).toMatchObject({
      status: 'passed',
      reasonCode: 'preparation_verified'
    });
    expect(stages.get('plugins')).toMatchObject({
      status: 'needs_resolution',
      reasonCode: 'runtime_authority_missing'
    });
  });

  it('reports configuration authority as not persisted once a candidate exists', () => {
    const candidate = {
      id: 'cand-1',
      tenantId: 't1',
      agentId: 'agent-1',
      canonicalSpec: draft.spec,
      behaviorDigest: DIGEST_A,
      candidateDigest: DIGEST_B,
      compilerVersion: 'agent-compiler/1',
      requiredSuites: ['workflow-static'],
      createdBy: 'author-1',
      createdAt: NOW
    };
    // b-3 runtime draft supplied with a matching manifest digest so the
    // projection reaches the configuration branch.
    const snapshot = projectOciStudioSnapshot(
      inputOf({
        runtime: { digest: DIGEST_B, version: 1 },
        run: makeRun({ candidateId: 'cand-1' }),
        candidate,
        artifact: makeArtifact()
      })
    );
    expect(snapshot.candidateId).toBe('cand-1');
    const stages = stageMap(snapshot);
    expect(stages.get('source')).toMatchObject({
      status: 'passed',
      reasonCode: 'source_persisted'
    });
    const plugins = stages.get('plugins');
    expect(plugins).toMatchObject({
      status: 'needs_resolution',
      reasonCode: 'configuration_authority_not_persisted'
    });
    expect(plugins?.sources.map((source) => source.kind)).toEqual(['revision_candidate']);
  });

  it('fails plugins on a runtime manifest digest mismatch', () => {
    const snapshot = projectOciStudioSnapshot(
      inputOf({
        runtime: { digest: DIGEST_A, version: 1 },
        run: makeRun(),
        artifact: makeArtifact()
      })
    );
    expect(stageMap(snapshot).get('plugins')).toMatchObject({
      status: 'failed',
      reasonCode: 'runtime_manifest_digest_mismatch'
    });
  });

  it('resolves plugins when the configuration authority matches', () => {
    const candidate = {
      id: 'cand-1',
      tenantId: 't1',
      agentId: 'agent-1',
      canonicalSpec: draft.spec,
      behaviorDigest: DIGEST_A,
      candidateDigest: DIGEST_B,
      compilerVersion: 'agent-compiler/1',
      requiredSuites: ['workflow-static'],
      createdBy: 'author-1',
      createdAt: NOW
    };
    const configuration = {
      id: 'cfg-1',
      agentId: 'agent-1',
      candidateId: 'cand-1',
      candidateDigest: DIGEST_B,
      artifactRevisionId: 'arev-1',
      artifactRevisionDigest: DIGEST_B,
      closureDigest: DIGEST_A
    };
    const resolved = projectOciStudioSnapshot(
      inputOf({
        runtime: { digest: DIGEST_B, version: 1 },
        run: makeRun({ candidateId: 'cand-1' }),
        candidate,
        artifact: makeArtifact(),
        configuration
      })
    );
    expect(stageMap(resolved).get('plugins')).toMatchObject({
      status: 'passed',
      reasonCode: 'plugin_configuration_resolved'
    });

    const mismatched = projectOciStudioSnapshot(
      inputOf({
        runtime: { digest: DIGEST_B, version: 1 },
        run: makeRun({ candidateId: 'cand-1' }),
        candidate,
        artifact: makeArtifact(),
        configuration: { ...configuration, candidateDigest: DIGEST_A }
      })
    );
    expect(stageMap(mismatched).get('plugins')).toMatchObject({
      status: 'failed',
      reasonCode: 'configuration_authority_mismatch'
    });
  });

  it('passes validation with an admission revision and needs a release to activate', () => {
    const revision = {
      id: 'rev-1',
      tenantId: 't1',
      agentId: 'agent-1',
      canonicalSpec: draft.spec,
      behaviorDigest: DIGEST_A,
      revisionDigest: DIGEST_B,
      candidateId: 'cand-1',
      decisionId: 'dec-1',
      createdBy: 'approver-1',
      createdAt: NOW
    };
    const snapshot = projectOciStudioSnapshot(
      inputOf({ run: makeRun({ candidateId: 'cand-1' }), revisions: [revision] })
    );
    const stages = stageMap(snapshot);
    expect(stages.get('validation')).toMatchObject({
      status: 'passed',
      reasonCode: 'admission_revision_persisted'
    });
    expect(stages.get('activation')).toMatchObject({
      status: 'needs_resolution',
      reasonCode: 'release_required'
    });

    const released = projectOciStudioSnapshot(
      inputOf({
        run: makeRun({ candidateId: 'cand-1' }),
        revisions: [revision],
        releases: [
          {
            id: 'rel-1',
            tenantId: 't1',
            agentId: 'agent-1',
            revisionId: 'rev-1',
            revisionDigest: DIGEST_B,
            channel: 'stable' as const,
            audience: 'personal',
            releaseNotes: '',
            rolloutConstraints: [],
            releaseDigest: DIGEST_A,
            createdBy: 'publisher-1',
            createdAt: NOW
          }
        ]
      })
    );
    const releasedStages = stageMap(released);
    expect(releasedStages.get('activation')).toMatchObject({
      status: 'passed',
      reasonCode: 'release_activated'
    });
    expect(releasedStages.get('operations')).toMatchObject({
      status: 'needs_resolution',
      reasonCode: 'authorization_required'
    });
  });

  it('is deterministic: identical inputs produce identical versions', () => {
    const a = projectOciStudioSnapshot(inputOf({ run: makeRun() }));
    const b = projectOciStudioSnapshot(inputOf({ run: makeRun() }));
    expect(a.version).toBe(b.version);
  });
});

describe('oci studio service assembly', () => {
  it('assembles the snapshot over the real store (memory)', async () => {
    const store = new InMemoryAgentPlatformStore();
    const authoring = new AgentAuthoringService(store);
    const lifecycle = new AgentLifecycleService(store);
    const construction = new ConstructionService(store, {
      coordinator: new InProcessConstructionCoordinator()
    });
    const studio = new OciStudioService(store, lifecycle);

    const { agent: created } = await authoring.createAgent({
      tenantId: 't1',
      name: 'OCI Agent',
      actor: 'author-1',
      spec: {
        apiVersion: 'agent.tlaic.io/v1alpha1',
        kind: 'Agent',
        metadata: { key: 'oci-agent', name: 'OCI Agent' },
        instructions: { system: 'x' },
        graph: { nodes: [{ id: 'start', kind: 'llm', name: 'Start' }], controlEdges: [] },
        triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
      }
    });

    // Cold start: no construction run yet.
    const cold = await studio.getSnapshot('t1', created.id);
    expect(cold.activeConstructionRunId).toBeUndefined();
    expect(cold.stages).toHaveLength(6);

    // A native construction mints a candidate; the oci-scoped projection
    // still lists no OCI run, so the snapshot stays at the cold branches.
    const { run } = await construction.startConstruction(
      { tenantId: 't1', userId: 'author-1' },
      {
        agentId: created.id,
        expectedDraftVersion: 1,
        idempotencyKey: 'native-1',
        source: { kind: 'native', version: 'native/v1', native: {} }
      }
    );
    await construction.executeConstruction('t1', run.id);
    expect((await construction.getConstruction('t1', created.id, run.id)).status).toBe('succeeded');

    const after = await studio.getSnapshot('t1', created.id);
    expect(after.activeConstructionRunId).toBeUndefined();
    expect(after.version).not.toBe('');
    await expect(studio.getSnapshot('t1', 'missing')).rejects.toMatchObject({
      code: 'agent_not_found'
    });
    await expect(studio.getSnapshot('t2', created.id)).rejects.toMatchObject({
      code: 'agent_not_found'
    });
  });

  it('feeds a persisted runtime package draft into the source stage (b-3c)', async () => {
    const store = new InMemoryAgentPlatformStore();
    const authoring = new AgentAuthoringService(store);
    const lifecycle = new AgentLifecycleService(store);
    const studio = new OciStudioService(store, lifecycle);
    const drafts = new RuntimePackageDraftService(store);
    const baseline = baselinePackageManifestYaml('tl-claw');
    if (baseline === null) throw new Error('embedded baseline tl-claw is missing');

    const { agent: created } = await authoring.createAgent({
      tenantId: 't1',
      name: 'Claw Bot',
      actor: 'author-1',
      spec: {
        apiVersion: 'agent.tlaic.io/v1alpha1',
        kind: 'Agent',
        metadata: { key: 'tl-claw', name: 'Claw Bot' },
        instructions: { system: 'x' },
        graph: { nodes: [{ id: 'start', kind: 'llm', name: 'Start' }], controlEdges: [] },
        triggerContract: { triggers: [{ id: 't1', kind: 'conversation' }] }
      }
    });

    // Baseline-only (no draft row): the source stage stays "not persisted".
    const baselineOnly = await studio.getSnapshot('t1', created.id);
    const baselineSource = baselineOnly.stages.find((stage) => stage.key === 'source');
    expect(baselineSource).toMatchObject({
      status: 'needs_resolution',
      reasonCode: 'runtime_package_draft_not_persisted'
    });

    // A persisted draft row flips the source stage to passed and is listed as
    // a runtime_package_draft authority source with its digest + version.
    const saved = await drafts.upsertDraft(
      { tenantId: 't1', userId: 'author-1' },
      { agentId: created.id, expectedVersion: 0, manifest: baseline }
    );
    const withDraft = await studio.getSnapshot('t1', created.id);
    const source = withDraft.stages.find((stage) => stage.key === 'source');
    expect(source).toMatchObject({ status: 'passed', reasonCode: 'source_persisted' });
    expect(
      source?.sources.some(
        (item) =>
          item.kind === 'runtime_package_draft' &&
          item.digest === saved.digest &&
          item.revision === '1'
      )
    ).toBe(true);
  });
});
