import { createHash } from 'node:crypto';
import {
  assertEditorDocument,
  assertVersion,
  editorViewDigest,
  emptyEditorDocument,
  newAgentId,
  newDraftId,
  newEditorDocumentId,
  newRevisionId,
  parseAuthoringSpec,
  requireValues,
  validateCreateIdempotency
} from './authoring.js';
import {
  canonicalizeSpec,
  defaultAgentSpec,
  fingerprintSpec,
  isAgentSpecIdentity,
  parseAgentSpec,
  validateAgentSpec,
  type ValidationIssue
} from './spec.js';
import type { AgentPlatformStore } from './store.js';
import {
  AgentPlatformError,
  type AgentDraftRecord,
  type AgentRecord,
  type AgentRevisionRecord,
  type DraftEditorDocumentRecord,
  type EditorDocument
} from './types.js';

/**
 * Authoring service (P12a): agent creation with legacy idempotency replay,
 * draft/editor CAS updates, spec validation, and immutable revision pins.
 * Tenant isolation is total: every lookup is (tenantId, id) and a foreign
 * tenant observes `agent_not_found`, never the row.
 */
export class AgentAuthoringService {
  constructor(
    private readonly store: AgentPlatformStore,
    private readonly now: () => Date = () => new Date()
  ) {}

  /** Idempotent create: same key + same fingerprint replays; mismatch 409s. */
  async createAgent(input: {
    tenantId: string;
    name: string;
    actor: string;
    spec?: unknown;
    idempotencyKey?: string;
  }): Promise<{ agent: AgentRecord; replayed: boolean }> {
    requireValues(input.tenantId, input.actor);
    const name = input.name.trim();
    if (name === '') throw new AgentPlatformError('agent_invalid', 'name is required');
    const spec =
      input.spec !== undefined
        ? parseAuthoringSpec(input.spec, parseAgentSpec)
        : defaultAgentSpec(name);
    if (!isAgentSpecIdentity(spec))
      throw new AgentPlatformError(
        'agent_invalid',
        `spec identity must be agent.tlaic.io/v1alpha1 / Agent`
      );
    const fingerprint = fingerprintSpec(spec).digest;
    const key = input.idempotencyKey?.trim() || null;
    validateCreateIdempotency(key, key === null ? null : fingerprint);
    if (key !== null) {
      const existing = await this.store.findAgentByIdempotencyKey(input.tenantId, key);
      if (existing) {
        if (existing.createFingerprint !== fingerprint)
          throw new AgentPlatformError(
            'agent_idempotency_conflict',
            'idempotency key was used with a different specification'
          );
        return { agent: existing, replayed: true };
      }
    }
    const now = this.now();
    const agent: AgentRecord = {
      id: newAgentId(),
      tenantId: input.tenantId,
      name,
      boundWorkflowId: null,
      version: 1,
      idempotencyKey: key,
      createFingerprint: key === null ? null : fingerprint,
      createdBy: input.actor,
      updatedBy: input.actor,
      createdAt: now,
      updatedAt: now
    };
    const draft: AgentDraftRecord = {
      id: newDraftId(),
      tenantId: input.tenantId,
      agentId: agent.id,
      spec,
      digest: fingerprint,
      version: 1,
      createdBy: input.actor,
      updatedBy: input.actor,
      createdAt: now,
      updatedAt: now
    };
    const document = emptyEditorDocument();
    const editor: DraftEditorDocumentRecord = {
      id: newEditorDocumentId(),
      tenantId: input.tenantId,
      agentId: agent.id,
      draftId: draft.id,
      document,
      viewDigest: editorViewDigest(document),
      viewVersion: 1,
      createdBy: input.actor,
      updatedBy: input.actor,
      createdAt: now,
      updatedAt: now
    };
    await this.store.createAgent(agent, draft, editor);
    return { agent, replayed: false };
  }

  async getAgent(tenantId: string, id: string): Promise<AgentRecord> {
    const agent = await this.store.getAgent(tenantId, id);
    if (!agent) throw new AgentPlatformError('agent_not_found', 'agent not found');
    return agent;
  }

  listAgents(tenantId: string, options: { limit?: number } = {}): Promise<AgentRecord[]> {
    return this.store.listAgents(tenantId, options);
  }

  async getDraft(tenantId: string, agentId: string): Promise<AgentDraftRecord> {
    await this.getAgent(tenantId, agentId);
    const draft = await this.store.getDraft(tenantId, agentId);
    if (!draft) throw new AgentPlatformError('agent_draft_not_found', 'draft not found');
    return draft;
  }

  /** CAS update: expectedVersion must match; digest re-fingerprinted. */
  async updateDraft(input: {
    tenantId: string;
    agentId: string;
    expectedVersion: number;
    spec: unknown;
    actor: string;
  }): Promise<AgentDraftRecord> {
    requireValues(input.actor);
    const current = await this.getDraft(input.tenantId, input.agentId);
    assertVersion(input.expectedVersion, current.version);
    const spec = parseAuthoringSpec(input.spec, parseAgentSpec);
    if (!isAgentSpecIdentity(spec))
      throw new AgentPlatformError(
        'agent_invalid',
        `spec identity must be agent.tlaic.io/v1alpha1 / Agent`
      );
    const next: AgentDraftRecord = {
      ...current,
      spec,
      digest: fingerprintSpec(spec).digest,
      version: current.version + 1,
      updatedBy: input.actor,
      updatedAt: this.now()
    };
    await this.store.saveDraft(next, current.version);
    return next;
  }

  async getEditorDocument(tenantId: string, agentId: string): Promise<DraftEditorDocumentRecord> {
    await this.getAgent(tenantId, agentId);
    const editor = await this.store.getEditorDocument(tenantId, agentId);
    if (!editor)
      throw new AgentPlatformError('agent_editor_document_not_found', 'editor document not found');
    return editor;
  }

  async updateEditorDocument(input: {
    tenantId: string;
    agentId: string;
    expectedViewVersion: number;
    document: EditorDocument;
    actor: string;
  }): Promise<DraftEditorDocumentRecord> {
    requireValues(input.actor);
    const current = await this.getEditorDocument(input.tenantId, input.agentId);
    assertVersion(input.expectedViewVersion, current.viewVersion);
    assertEditorDocument(input.document);
    const document = structuredClone(input.document);
    const next: DraftEditorDocumentRecord = {
      ...current,
      document,
      viewDigest: editorViewDigest(document),
      viewVersion: current.viewVersion + 1,
      updatedBy: input.actor,
      updatedAt: this.now()
    };
    await this.store.saveEditorDocument(next, current.viewVersion);
    return next;
  }

  /** Structural validation report; drafts stay savable with errors present. */
  async validateDraft(tenantId: string, agentId: string): Promise<ValidationIssue[]> {
    const draft = await this.getDraft(tenantId, agentId);
    return validateAgentSpec(draft.spec);
  }

  /**
   * Pin an immutable authoring revision from the current draft. Requires the
   * spec to validate clean (canonical, not just fingerprinted). Revision
   * digest = sha256 over behavior digest + agent binding — the P12b admission
   * chain will extend this with candidate/decision provenance.
   */
  async pinRevision(input: {
    tenantId: string;
    agentId: string;
    actor: string;
  }): Promise<AgentRevisionRecord> {
    requireValues(input.actor);
    const draft = await this.getDraft(input.tenantId, input.agentId);
    let canonical;
    try {
      canonical = canonicalizeSpec(draft.spec);
    } catch {
      throw new AgentPlatformError(
        'agent_spec_not_valid',
        'draft spec has validation errors; resolve them before pinning a revision'
      );
    }
    const revisionDigest = `sha256:${createHash('sha256')
      .update(`${draft.agentId}:${canonical.digest}`, 'utf8')
      .digest('hex')}`;
    const existing = await this.store.listRevisions(input.tenantId, input.agentId, { limit: 200 });
    const duplicate = existing.find((revision) => revision.revisionDigest === revisionDigest);
    if (duplicate) return duplicate;
    const revision: AgentRevisionRecord = {
      id: newRevisionId(),
      tenantId: input.tenantId,
      agentId: input.agentId,
      canonicalSpec: structuredClone(draft.spec),
      behaviorDigest: canonical.digest,
      revisionDigest,
      candidateId: null,
      decisionId: null,
      createdBy: input.actor,
      createdAt: this.now()
    };
    await this.store.insertRevision(revision);
    return revision;
  }

  async getRevision(tenantId: string, id: string): Promise<AgentRevisionRecord> {
    const revision = await this.store.getRevision(tenantId, id);
    if (!revision) throw new AgentPlatformError('agent_revision_not_found', 'revision not found');
    return revision;
  }

  listRevisions(
    tenantId: string,
    agentId: string,
    options: { limit?: number } = {}
  ): Promise<AgentRevisionRecord[]> {
    return this.store.listRevisions(tenantId, agentId, options);
  }
}
