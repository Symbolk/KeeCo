import { digestJSON, isTerminalConstructionStatus } from './construction.js';
import type { ArtifactRevision, ConstructionRun } from './construction.js';
import type { AgentPlatformStore } from './store.js';
import type { AgentDraftRecord, AgentRecord, AgentRevisionRecord } from './types.js';
import { AgentPlatformError } from './types.js';
import type { AgentCandidateRecord, AgentReleaseRecord } from './lifecycle.js';

/**
 * OCI Studio stage projection (P12c batch 6, b-2), ported from the legacy Go
 * `service/oci_studio.go`. The projection is pure: it reads durable rows and
 * derives the six-stage authority view the frontend renders. The runtime
 * package draft input is live since batch b-3c (a persisted draft row feeds
 * the source/plugins stages). The candidate configuration resolution input is
 * live since batch b-4c (a persisted resolution row feeds the plugins stage);
 * the stage lands on `configuration_authority_not_persisted` only while the
 * candidate has no resolved configuration yet.
 * The snapshot version is an opaque deterministic digest (frontend uses it
 * for change detection only); key order follows the new stable-stringify.
 */

export type OciStudioStageKey =
  'source' | 'preparation' | 'plugins' | 'validation' | 'activation' | 'operations';

export type OciStudioStageStatus =
  'not_started' | 'running' | 'passed' | 'failed' | 'needs_resolution' | 'blocked';

export interface OciStudioSourceReference {
  readonly kind: string;
  readonly id: string;
  readonly digest?: string;
  readonly revision?: string;
}

export interface OciStudioStageProjection {
  readonly key: OciStudioStageKey;
  readonly status: OciStudioStageStatus;
  readonly reasonCode: string;
  readonly sources: OciStudioSourceReference[];
}

export interface OciStudioSnapshot {
  readonly agentId: string;
  readonly activeConstructionRunId?: string;
  readonly candidateId?: string;
  readonly version: string;
  readonly stages: OciStudioStageProjection[];
}

/** Runtime package draft view (b-3 fills this; null = not persisted). */
export interface OciStudioRuntimeDraft {
  readonly digest: string;
  readonly version: number;
}

/** Candidate configuration resolution view (later P12c batch fills this). */
export interface OciStudioConfiguration {
  readonly id: string;
  readonly agentId: string;
  readonly candidateId: string;
  readonly candidateDigest: string;
  readonly artifactRevisionId: string;
  readonly artifactRevisionDigest: string;
  readonly closureDigest: string;
}

/** Legacy ociStudioProjectionInput. */
export interface OciStudioProjectionInput {
  readonly agent: AgentRecord;
  readonly draft: AgentDraftRecord;
  readonly runtime: OciStudioRuntimeDraft | null;
  readonly run: ConstructionRun | null;
  readonly candidate: AgentCandidateRecord | null;
  readonly artifact: ArtifactRevision | null;
  readonly configuration: OciStudioConfiguration | null;
  readonly admissible: boolean | null;
  readonly revisions: readonly AgentRevisionRecord[];
  readonly releases: readonly AgentReleaseRecord[];
}

const integerRevision = (value: number): string => (value === 0 ? '' : String(value));

function stage(
  key: OciStudioStageKey,
  status: OciStudioStageStatus,
  reasonCode: string,
  sources: readonly OciStudioSourceReference[] = []
): OciStudioStageProjection {
  return { key, status, reasonCode, sources: [...sources] };
}

function artifactSource(value: ArtifactRevision): OciStudioSourceReference {
  return {
    kind: 'artifact_revision',
    id: value.id,
    digest: value.revisionDigest,
    revision: value.manifestDigest
  };
}

const OCI_REQUIRED_INSPECTION_KEYS = [
  'digest',
  'source-trust',
  'vulnerability',
  'sbom',
  'license',
  'configuration',
  'signature',
  'attestation',
  'oci-evidence'
] as const;

/** Legacy completePersistedOCIInspection. */
export function completePersistedOciInspection(values: readonly { key: string }[]): boolean {
  const remaining = new Set<string>(OCI_REQUIRED_INSPECTION_KEYS);
  for (const value of values) remaining.delete(value.key);
  return remaining.size === 0;
}

function projectSourceStage(input: OciStudioProjectionInput): OciStudioStageProjection {
  const sources: OciStudioSourceReference[] = [
    { kind: 'agent', id: input.agent.id, revision: integerRevision(input.agent.version) },
    {
      kind: 'agent_draft',
      id: input.draft.agentId,
      revision: integerRevision(input.draft.version)
    }
  ];
  if (input.runtime !== null && input.runtime.digest !== '') {
    sources.push({
      kind: 'runtime_package_draft',
      id: input.draft.agentId,
      digest: input.runtime.digest,
      revision: integerRevision(input.runtime.version)
    });
  }
  if (input.runtime === null || input.runtime.digest === '') {
    return stage('source', 'needs_resolution', 'runtime_package_draft_not_persisted', sources);
  }
  return stage('source', 'passed', 'source_persisted', sources);
}

function projectPreparationStage(input: OciStudioProjectionInput): OciStudioStageProjection {
  if (input.run === null) {
    return stage('preparation', 'not_started', 'preparation_not_started');
  }
  const sources: OciStudioSourceReference[] = [
    {
      kind: 'construction_run',
      id: input.run.id,
      revision: integerRevision(input.run.version)
    }
  ];
  if (!isTerminalConstructionStatus(input.run.status)) {
    return stage('preparation', 'running', 'preparation_running', sources);
  }
  if (input.artifact === null) {
    return stage('preparation', 'failed', 'inspection_report_missing', sources);
  }
  sources.push(artifactSource(input.artifact));
  if (!completePersistedOciInspection(input.artifact.inspectionChecks)) {
    return stage('preparation', 'failed', 'inspection_report_incomplete', sources);
  }
  for (const check of input.artifact.inspectionChecks) {
    if (check.result !== 'failed') continue;
    if (check.outcome === 'policy_failed') {
      return stage('preparation', 'blocked', 'inspection_policy_failed', sources);
    }
    return stage('preparation', 'failed', 'inspection_execution_failed', sources);
  }
  return stage('preparation', 'passed', 'preparation_verified', sources);
}

function projectPluginsStage(
  input: OciStudioProjectionInput,
  preparation: OciStudioStageProjection
): OciStudioStageProjection {
  if (preparation.status !== 'passed') {
    return stage('plugins', 'blocked', 'preparation_not_passed', preparation.sources);
  }
  // The runtime package draft (b-3) is the authority here; while it is not
  // persisted this stage is fail-closed on the legacy branch.
  if (input.artifact === null || input.runtime === null || input.runtime.digest === '') {
    return stage('plugins', 'needs_resolution', 'runtime_authority_missing');
  }
  const sources: OciStudioSourceReference[] = [
    artifactSource(input.artifact),
    {
      kind: 'runtime_package_draft',
      id: input.draft.agentId,
      digest: input.runtime.digest,
      revision: integerRevision(input.runtime.version)
    }
  ];
  if (input.runtime.digest !== input.artifact.manifestDigest) {
    return stage('plugins', 'failed', 'runtime_manifest_digest_mismatch', sources);
  }
  if (input.run === null || input.run.candidateId === null) {
    return stage('plugins', 'needs_resolution', 'candidate_not_created', sources);
  }
  const candidateSource: OciStudioSourceReference = {
    kind: 'revision_candidate',
    id: input.run.candidateId,
    ...(input.candidate !== null ? { digest: input.candidate.candidateDigest } : {})
  };
  if (input.configuration === null) {
    return stage('plugins', 'needs_resolution', 'configuration_authority_not_persisted', [
      candidateSource
    ]);
  }
  const configuration = input.configuration;
  const configurationSource: OciStudioSourceReference = {
    kind: 'candidate_configuration',
    id: configuration.id,
    digest: configuration.closureDigest
  };
  if (
    configuration.agentId !== input.agent.id ||
    configuration.candidateId !== input.run.candidateId ||
    input.candidate === null ||
    configuration.candidateDigest !== input.candidate.candidateDigest ||
    configuration.artifactRevisionId !== input.artifact.id ||
    configuration.artifactRevisionDigest !== input.artifact.revisionDigest
  ) {
    return stage('plugins', 'failed', 'configuration_authority_mismatch', [
      candidateSource,
      configurationSource
    ]);
  }
  return stage('plugins', 'passed', 'plugin_configuration_resolved', [
    ...sources,
    candidateSource,
    configurationSource
  ]);
}

function projectValidationStage(
  input: OciStudioProjectionInput,
  plugins: OciStudioStageProjection
): OciStudioStageProjection {
  if (input.run === null || input.run.candidateId === null) {
    return stage('validation', 'not_started', 'candidate_not_created');
  }
  for (const revision of input.revisions) {
    if (revision.candidateId === input.run.candidateId) {
      return stage('validation', 'passed', 'admission_revision_persisted', [
        { kind: 'agent_revision', id: revision.id, digest: revision.revisionDigest }
      ]);
    }
  }
  if (plugins.status !== 'passed') {
    return stage('validation', 'blocked', 'plugins_not_resolved', plugins.sources);
  }
  if (input.admissible !== true) {
    return stage('validation', 'needs_resolution', 'validation_evidence_not_admissible');
  }
  return stage('validation', 'needs_resolution', 'admission_decision_required');
}

function projectActivationStage(
  input: OciStudioProjectionInput,
  validation: OciStudioStageProjection
): OciStudioStageProjection {
  if (input.run !== null) {
    for (const release of input.releases) {
      for (const revision of input.revisions) {
        if (revision.candidateId === input.run.candidateId && release.revisionId === revision.id) {
          return stage('activation', 'passed', 'release_activated', [
            {
              kind: 'agent_release',
              id: release.id,
              digest: release.revisionDigest,
              revision: release.channel
            }
          ]);
        }
      }
    }
  }
  if (validation.status === 'passed') {
    return stage('activation', 'needs_resolution', 'release_required', validation.sources);
  }
  return stage('activation', 'blocked', 'validation_not_passed', validation.sources);
}

function projectOperationsStage(activation: OciStudioStageProjection): OciStudioStageProjection {
  if (activation.status !== 'passed') {
    return stage('operations', 'blocked', 'activation_not_completed', activation.sources);
  }
  // Authorization and installation live beyond this aggregate; never claim a
  // grant or running installation the projection cannot observe.
  return stage('operations', 'needs_resolution', 'authorization_required', activation.sources);
}

/** Legacy projectOCIStudioSnapshot. */
export function projectOciStudioSnapshot(input: OciStudioProjectionInput): OciStudioSnapshot {
  const source = projectSourceStage(input);
  const preparation = projectPreparationStage(input);
  const plugins = projectPluginsStage(input, preparation);
  const validation = projectValidationStage(input, plugins);
  const activation = projectActivationStage(input, validation);
  const operations = projectOperationsStage(activation);
  const stages = [source, preparation, plugins, validation, activation, operations];
  const base = {
    agentId: input.agent.id,
    ...(input.run !== null ? { activeConstructionRunId: input.run.id } : {}),
    ...(input.run !== null && input.run.candidateId !== null
      ? { candidateId: input.run.candidateId }
      : {}),
    stages
  };
  return { ...base, version: digestJSON(base) };
}

/** Admission read port: maps the lifecycle admission state to admissible. */
export interface OciStudioAdmissionPort {
  admissionStatus(
    tenantId: string,
    candidateId: string
  ): Promise<'pending' | 'approved' | 'denied' | 'revoked'>;
}

export class OciStudioService {
  constructor(
    private readonly store: AgentPlatformStore,
    private readonly admission: OciStudioAdmissionPort
  ) {}

  /** Legacy GetOCIStudioSnapshot (runtime draft + configuration fail-closed). */
  async getSnapshot(tenantId: string, agentId: string): Promise<OciStudioSnapshot> {
    const trimmedAgentId = agentId.trim();
    const agent = await this.store.getAgent(tenantId, trimmedAgentId);
    if (!agent) throw new AgentPlatformError('agent_not_found', 'agent not found');
    const draft = await this.store.getDraft(tenantId, trimmedAgentId);
    if (!draft) throw new AgentPlatformError('agent_draft_not_found', 'draft not found');
    const runs = await this.store.listConstructionRuns(tenantId, trimmedAgentId, {
      sourceKind: 'oci',
      limit: 1
    });
    const run = runs.at(0)?.run ?? null;
    let artifact: ArtifactRevision | null = null;
    if (run !== null) {
      artifact = await this.store.getArtifactRevisionForConstruction(tenantId, run.id);
    }
    // Legacy GetRuntimePackageDraft view: only a persisted draft row counts
    // (source='draft'); the embedded baseline package is "not persisted".
    const runtimeDraft = await this.store.getRuntimePackageDraft(tenantId, trimmedAgentId);
    const revisions = await this.store.listRevisions(tenantId, trimmedAgentId);
    const releases = await this.store.listReleases(tenantId, trimmedAgentId);
    let candidate: AgentCandidateRecord | null = null;
    let admissible: boolean | null = null;
    let configuration: OciStudioConfiguration | null = null;
    if (run !== null && run.candidateId !== null && run.candidateId.trim() !== '') {
      candidate = await this.store.getCandidate(tenantId, run.candidateId);
      if (!candidate) {
        throw new AgentPlatformError('agent_candidate_not_found', 'candidate not found');
      }
      admissible = (await this.admission.admissionStatus(tenantId, candidate.id)) === 'approved';
      const configurationRow = await this.store.getCandidateConfigurationResolution(
        tenantId,
        candidate.id
      );
      if (configurationRow) {
        configuration = {
          id: configurationRow.id,
          agentId: configurationRow.agentId,
          candidateId: configurationRow.candidateId,
          candidateDigest: configurationRow.candidateDigest,
          artifactRevisionId: configurationRow.artifactRevisionId,
          artifactRevisionDigest: configurationRow.artifactRevisionDigest,
          closureDigest: configurationRow.closureDigest
        };
      }
    }
    return projectOciStudioSnapshot({
      agent,
      draft,
      runtime: runtimeDraft ? { digest: runtimeDraft.digest, version: runtimeDraft.version } : null,
      run,
      candidate,
      artifact,
      configuration,
      admissible,
      revisions,
      releases
    });
  }
}
