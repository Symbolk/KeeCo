import { randomUUID } from 'node:crypto';
import {
  AGENT_DEBUG_DEFAULT_TTL_MS,
  agentDebugExecutionModeOf,
  agentDebugMemoryConfiguredOf,
  agentDebugPlanDigest,
  agentDebugRevisionDigest,
  agentDebugTriggersOf,
  newAgentDebugRevisionId,
  type AgentAuthoringSnapshotRecord,
  type AgentDebugRuntimeRevisionRecord,
  type AgentDebugTrigger
} from './agent-debug.js';
import { canonicalizeSpec, type AgentSpec } from './spec.js';
import { editorViewDigest, emptyEditorDocument } from './authoring.js';
import type { AgentPlatformStore } from './store.js';
import { AgentPlatformError } from './types.js';

/**
 * Agent debug compile service (P19 batch 26). Legacy endpoints:
 * `POST …/debug-snapshots` mints a purpose='debug' snapshot of the current
 * draft; `POST …/debug-snapshots/runtime-revisions` compiles the pinned
 * snapshot into a debug runtime revision (real digests, TTL, manual/http
 * triggers, execution mode + memory projections). Compile binds to the
 * snapshot's pinned spec — a draft that moved on after snapshotting does not
 * leak into the compile. Triggering a debug execution records a real tracked
 * execution row (runtime authority 'debug'); the row stays 'pending' until a
 * runtime adapter picks it up, exactly like the production admission plane.
 */

export const newAgentSnapshotId = () => `asnap_${randomUUID().replace(/-/g, '').slice(0, 24)}`;

const MIN_TTL_SECONDS = 60;
const MAX_TTL_SECONDS = 7 * 24 * 3600;

export class AgentDebugService {
  constructor(
    private readonly store: AgentPlatformStore,
    private readonly now: () => Date = () => new Date()
  ) {}

  /** Mint (or replay) a debug snapshot of the current draft + editor view. */
  async createDebugSnapshot(input: {
    tenantId: string;
    agentId: string;
    actor: string;
  }): Promise<{ snapshot: AgentAuthoringSnapshotRecord; created: boolean }> {
    if (input.actor.trim() === '')
      throw new AgentPlatformError('agent_invalid', 'actor is required');
    const agent = await this.store.getAgent(input.tenantId, input.agentId);
    if (!agent) throw new AgentPlatformError('agent_not_found', 'agent not found');
    const draft = await this.store.getDraft(input.tenantId, input.agentId);
    if (!draft) throw new AgentPlatformError('agent_draft_not_found', 'draft not found');
    let canonical;
    try {
      canonical = canonicalizeSpec(draft.spec);
    } catch {
      throw new AgentPlatformError(
        'agent_spec_not_valid',
        'draft spec has validation errors; resolve them before snapshotting'
      );
    }
    const editor = await this.store.getEditorDocument(input.tenantId, input.agentId);
    const viewDigest = editor ? editor.viewDigest : editorViewDigest(emptyEditorDocument());

    const existing = await this.store.findAgentSnapshot(
      input.tenantId,
      input.agentId,
      'debug',
      canonical.digest,
      viewDigest
    );
    if (existing) return { snapshot: existing, created: false };
    const snapshot: AgentAuthoringSnapshotRecord = {
      id: newAgentSnapshotId(),
      tenantId: input.tenantId,
      agentId: input.agentId,
      purpose: 'debug',
      behaviorDigest: canonical.digest,
      // Unbound debug snapshots carry no admission identity: the authority
      // digest equals the behavior digest (legacy AgentAuthoringSnapshot).
      authorityDigest: canonical.digest,
      workflowBindings: [],
      viewDigest,
      canonicalSpec: structuredClone(draft.spec),
      createdBy: input.actor.trim(),
      createdAt: this.now()
    };
    await this.store.insertAgentSnapshot(snapshot);
    return { snapshot, created: true };
  }

  /**
   * Compile a debug runtime revision from a pinned snapshot. Idempotent by
   * revision digest: recompiling an unchanged snapshot replays the same row.
   * An optional candidateId must bind to the same behavior digest — compiling
   * against a different candidate is a conflict, not a silent re-pin.
   */
  async compileDebugRuntimeRevision(input: {
    tenantId: string;
    agentId: string;
    snapshotId: string;
    environmentId?: string;
    ttlSeconds?: number;
    candidateId?: string;
    actor: string;
  }): Promise<{ revision: AgentDebugRuntimeRevisionRecord; created: boolean }> {
    if (input.actor.trim() === '')
      throw new AgentPlatformError('agent_invalid', 'actor is required');
    const agent = await this.store.getAgent(input.tenantId, input.agentId);
    if (!agent) throw new AgentPlatformError('agent_not_found', 'agent not found');
    const snapshot = await this.store.getAgentSnapshot(input.tenantId, input.snapshotId);
    if (!snapshot || snapshot.agentId !== input.agentId)
      throw new AgentPlatformError('agent_snapshot_not_found', 'snapshot not found');
    if (snapshot.canonicalSpec === undefined || snapshot.canonicalSpec === null)
      throw new AgentPlatformError(
        'agent_version_conflict',
        'snapshot predates spec pinning; create a fresh snapshot before compiling'
      );
    if (input.candidateId !== undefined && input.candidateId.trim() !== '') {
      const candidate = await this.store.getCandidate(input.tenantId, input.candidateId.trim());
      if (!candidate || candidate.agentId !== input.agentId)
        throw new AgentPlatformError('agent_candidate_not_found', 'candidate not found');
      if (candidate.behaviorDigest !== snapshot.behaviorDigest)
        throw new AgentPlatformError(
          'agent_version_conflict',
          'candidate behavior digest does not match the pinned snapshot'
        );
    }
    const ttlSeconds = input.ttlSeconds;
    if (
      ttlSeconds !== undefined &&
      (!Number.isInteger(ttlSeconds) ||
        ttlSeconds < MIN_TTL_SECONDS ||
        ttlSeconds > MAX_TTL_SECONDS)
    )
      throw new AgentPlatformError(
        'agent_invalid',
        `ttlSeconds must be ${MIN_TTL_SECONDS}..${MAX_TTL_SECONDS}`
      );

    const spec = snapshot.canonicalSpec as AgentSpec;
    const triggers: AgentDebugTrigger[] = agentDebugTriggersOf(spec);
    const executionMode = agentDebugExecutionModeOf(spec);
    const memoryConfigured = agentDebugMemoryConfiguredOf(spec);
    const environmentId = input.environmentId?.trim() ?? '';
    const planDigest = agentDebugPlanDigest(snapshot.behaviorDigest, triggers);
    const revisionDigest = agentDebugRevisionDigest({
      tenantId: input.tenantId,
      agentId: input.agentId,
      snapshotId: snapshot.id,
      behaviorDigest: snapshot.behaviorDigest,
      planDigest,
      executionMode,
      memoryConfigured,
      environmentId
    });
    const existing = await this.store.findAgentDebugRevisionByDigest(
      input.tenantId,
      revisionDigest
    );
    if (existing) return { revision: existing, created: false };
    const createdAt = this.now();
    const ttlMs = ttlSeconds !== undefined ? ttlSeconds * 1000 : AGENT_DEBUG_DEFAULT_TTL_MS;
    const revision: AgentDebugRuntimeRevisionRecord = {
      id: newAgentDebugRevisionId(),
      tenantId: input.tenantId,
      agentId: input.agentId,
      snapshotId: snapshot.id,
      behaviorDigest: snapshot.behaviorDigest,
      revisionDigest,
      planDigest,
      executionMode,
      memoryConfigured,
      triggers,
      environmentId,
      createdBy: input.actor.trim(),
      createdAt,
      expiresAt: new Date(createdAt.getTime() + ttlMs)
    };
    await this.store.insertAgentDebugRevision(revision);
    return { revision, created: true };
  }

  async getDebugRuntimeRevision(
    tenantId: string,
    id: string
  ): Promise<AgentDebugRuntimeRevisionRecord> {
    const revision = await this.store.getAgentDebugRevision(tenantId, id);
    if (!revision)
      throw new AgentPlatformError(
        'agent_debug_revision_not_found',
        'debug runtime revision not found'
      );
    return revision;
  }
}
