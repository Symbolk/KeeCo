/**
 * Shared in-memory Matter store fake for tests/matter.test.ts and
 * tests/api-matter.test.ts. It mirrors the PostgreSQL repository semantics
 * (packages/matter/src/pg.ts): access control through membership rows, CAS
 * conflicts, capture idempotency with the legacy Go-shaped replay body, and
 * the collaboration-entry admission rules. It is a test double, never a
 * second authority: the PostgreSQL integration suite in api-matter.test.ts
 * verifies the real store against the same behaviors.
 */
import {
  MATTER_IMPACT_MAX_DEPTH,
  MatterError,
  defaultMatterWorkspaceFields,
  propagateMatterImpact,
  validateMatterFact,
  type CapturedMatter,
  type CaptureMatterSource,
  type CollaborationMatterBinding,
  type Matter,
  type MatterActor,
  type MatterCaptureStore,
  type MatterCollaborationEntry,
  type MatterCollaborationEntryStore,
  type MatterContextRecord,
  type MatterEntryTransaction,
  type MatterEvent,
  type MatterEvidenceObservation,
  type MatterEvidenceStore,
  type MatterFact,
  type MatterFactApplication,
  type MatterFactStore,
  type MatterImpact,
  type MatterMemberRecord,
  type MatterMemorySnapshot,
  type MatterMemoryView,
  type MatterQueryFilter,
  type MatterRelation,
  type MatterRelationReader,
  type MatterStats,
  type MatterStore,
  type MatterSummary,
  type MatterWorkspaceFields,
  type MatterWorkspaceFieldStore,
  type MatterWorkspaceSnapshot,
  type MatterWorkspaceStore
} from './helpers/retired-matter/index.js';

function notFound(): MatterError {
  return new MatterError('resource_not_found', 'Resource not found.');
}

function conflict(): MatterError {
  return new MatterError('matter_conflict', 'Matter changed or the relation already exists.');
}

function invalid(): MatterError {
  return new MatterError('matter_invalid', 'Invalid Matter request.');
}

function cloneMatter(item: Matter): Matter {
  return {
    ...item,
    businessObjectRefs: [...item.businessObjectRefs],
    policyRefs: [...item.policyRefs]
  };
}

function cloneFact(fact: MatterFact): MatterFact {
  return {
    ...fact,
    value: fact.value === undefined ? undefined : JSON.parse(JSON.stringify(fact.value))
  };
}

/** Mirrors the PostgreSQL sameMatterFactVersion fence (content immutable). */
function sameFactVersion(left: MatterFact, right: MatterFact): boolean {
  return (
    left.id === right.id &&
    left.tenantId === right.tenantId &&
    left.matterId === right.matterId &&
    left.kind === right.kind &&
    left.key === right.key &&
    JSON.stringify(left.value ?? null) === JSON.stringify(right.value ?? null) &&
    left.summary === right.summary &&
    left.sourceRef === right.sourceRef &&
    left.occurredAt.getTime() === right.occurredAt.getTime() &&
    left.recordedAt.getTime() === right.recordedAt.getTime() &&
    left.revision === right.revision &&
    left.supersedes === right.supersedes &&
    left.recordedBy.type === right.recordedBy.type &&
    left.recordedBy.id === right.recordedBy.id
  );
}

export class InMemoryMatterStore
  implements
    MatterStore,
    MatterWorkspaceStore,
    MatterWorkspaceFieldStore,
    MatterCaptureStore,
    MatterCollaborationEntryStore,
    MatterFactStore,
    MatterEvidenceStore,
    MatterRelationReader
{
  readonly matters = new Map<string, Matter>();
  readonly membersByMatter = new Map<string, MatterMemberRecord[]>();
  readonly eventsByMatter = new Map<string, MatterEvent[]>();
  readonly memories = new Map<string, MatterMemorySnapshot>();
  readonly workspaces = new Map<string, MatterWorkspaceFields>();
  readonly bindings = new Map<string, CollaborationMatterBinding>();
  readonly captureRequests = new Map<string, { digest: string; result: string | null }>();
  readonly entryCollaborations = new Map<
    string,
    { id: string; tenantId: string; ownerId: string; title: string }
  >();
  /** collaborationId → active human member ids (legacy collaboration_participants). */
  readonly collaborationMembers = new Map<string, Set<string>>();
  /** Known capture source runs: `${tenantId}:${runId}:${collaborationId}`. */
  readonly sourceRuns = new Set<string>();
  readonly factsByMatter = new Map<string, MatterFact[]>();
  readonly relations = new Map<string, MatterRelation>();

  /** Seeds one relation edge (relation writes land with batch 6/7c). */
  seedRelation(relation: MatterRelation): void {
    this.relations.set(relation.id, { ...relation });
  }

  joinCollaboration(collaborationId: string, userId: string): void {
    const members = this.collaborationMembers.get(collaborationId) ?? new Set<string>();
    members.add(userId);
    this.collaborationMembers.set(collaborationId, members);
  }

  addSourceRun(tenantId: string, runId: string, collaborationId: string): void {
    this.sourceRuns.add(`${tenantId}:${runId}:${collaborationId}`);
  }

  private appendEvent(event: MatterEvent): MatterEvent {
    const list = this.eventsByMatter.get(event.matterId) ?? [];
    const stored = { ...event, sequence: event.sequence || list.length + 1 };
    list.push(stored);
    this.eventsByMatter.set(event.matterId, list);
    return stored;
  }

  private activeMember(matterId: string, userId: string): MatterMemberRecord | null {
    const members = this.membersByMatter.get(matterId) ?? [];
    return (
      members.find(
        (member) =>
          member.principal.type === 'human' &&
          member.principal.id === userId &&
          member.status === 'active'
      ) ?? null
    );
  }

  private requireAccessible(actor: MatterActor, matterId: string): Matter {
    const matter = this.matters.get(matterId);
    if (!matter || matter.tenantId !== actor.tenantId) throw notFound();
    if (!this.activeMember(matterId, actor.userId)) throw notFound();
    return matter;
  }

  private requireOwned(actor: MatterActor, matterId: string): Matter {
    const matter = this.requireAccessible(actor, matterId);
    const member = this.activeMember(matterId, actor.userId);
    if (!member || member.role !== 'owner') throw notFound();
    return matter;
  }

  private summaryOf(matter: Matter): MatterSummary {
    const members = (this.membersByMatter.get(matter.id) ?? []).filter(
      (member) => member.status === 'active'
    );
    return {
      matter: cloneMatter(matter),
      ownerDisplayName: matter.accountableOwner.id,
      workspace: this.workspaces.get(matter.id) ?? defaultMatterWorkspaceFields(),
      aggregates: {
        discussionCount: 0,
        openTodoCount: 0,
        pendingDecisionCount: 0,
        memberCount: members.length,
        members: members.map((member) => ({
          id: member.principal.id,
          displayName: member.principal.id,
          role: member.role
        })),
        latestProgress: null
      }
    };
  }

  private visible(actor: MatterActor): Matter[] {
    return [...this.matters.values()]
      .filter(
        (matter) =>
          matter.tenantId === actor.tenantId && this.activeMember(matter.id, actor.userId) !== null
      )
      .sort((left, right) => {
        const byUpdated = right.updatedAt.getTime() - left.updatedAt.getTime();
        return byUpdated !== 0 ? byUpdated : right.id < left.id ? -1 : 1;
      });
  }

  async create(
    actor: MatterActor,
    item: Matter,
    owner: MatterMemberRecord,
    event: MatterEvent
  ): Promise<Matter> {
    if (this.matters.has(item.id))
      throw new MatterError('resource_conflict', 'Resource already exists.');
    this.matters.set(item.id, cloneMatter(item));
    this.membersByMatter.set(item.id, [{ ...owner }]);
    this.appendEvent(event);
    return cloneMatter(item);
  }

  async listAccessible(actor: MatterActor, limit: number): Promise<Matter[]> {
    return this.visible(actor).slice(0, limit).map(cloneMatter);
  }

  async queryAccessible(actor: MatterActor, filter: MatterQueryFilter): Promise<MatterSummary[]> {
    const keyword = filter.keyword.toLowerCase();
    return this.visible(actor)
      .filter((matter) => {
        if (filter.relationship === 'owned' && matter.accountableOwner.id !== actor.userId)
          return false;
        if (filter.relationship === 'participating' && matter.accountableOwner.id === actor.userId)
          return false;
        if (filter.state !== '' && matter.state !== filter.state) return false;
        if (
          keyword !== '' &&
          !`${matter.title}\n${matter.description}`.toLowerCase().includes(keyword)
        )
          return false;
        if (filter.after) {
          const after = filter.after;
          const sameTime = matter.updatedAt.getTime() === after.updatedAt.getTime();
          if (matter.updatedAt.getTime() > after.updatedAt.getTime()) return false;
          if (sameTime && matter.id >= after.id) return false;
        }
        return true;
      })
      .slice(0, filter.limit)
      .map((matter) => this.summaryOf(matter));
  }

  async getAccessibleSummary(actor: MatterActor, matterId: string): Promise<MatterSummary> {
    return this.summaryOf(this.requireAccessible(actor, matterId));
  }

  async getAccessible(actor: MatterActor, matterId: string): Promise<Matter> {
    return cloneMatter(this.requireAccessible(actor, matterId));
  }

  async getOwned(actor: MatterActor, matterId: string): Promise<Matter> {
    return cloneMatter(this.requireOwned(actor, matterId));
  }

  async updateOwned(
    actor: MatterActor,
    item: Matter,
    expectedRowVersion: number,
    event: MatterEvent
  ): Promise<Matter> {
    const current = this.requireOwned(actor, item.id);
    if (current.rowVersion !== expectedRowVersion) throw conflict();
    this.matters.set(item.id, cloneMatter(item));
    this.appendEvent(event);
    return cloneMatter(item);
  }

  async listMembers(actor: MatterActor, matterId: string): Promise<MatterMemberRecord[]> {
    this.requireAccessible(actor, matterId);
    return (this.membersByMatter.get(matterId) ?? [])
      .filter((member) => member.status === 'active')
      .map((member) => ({ ...member }));
  }

  async addMember(
    actor: MatterActor,
    record: MatterMemberRecord,
    event: MatterEvent
  ): Promise<MatterMemberRecord> {
    this.requireOwned(actor, record.matterId);
    if (this.activeMember(record.matterId, record.principal.id)) throw conflict();
    const members = this.membersByMatter.get(record.matterId) ?? [];
    members.push({ ...record });
    this.membersByMatter.set(record.matterId, members);
    this.appendEvent(event);
    return { ...record };
  }

  async removeMember(
    actor: MatterActor,
    record: MatterMemberRecord,
    event: MatterEvent
  ): Promise<MatterMemberRecord> {
    this.requireOwned(actor, record.matterId);
    const existing = this.activeMember(record.matterId, record.principal.id);
    if (!existing || existing.role === 'owner') throw notFound();
    existing.status = 'removed';
    existing.leftAt = record.leftAt;
    existing.rowVersion += 1;
    this.appendEvent(event);
    return { ...existing };
  }

  async bindCollaboration(
    actor: MatterActor,
    binding: CollaborationMatterBinding,
    event: MatterEvent
  ): Promise<CollaborationMatterBinding> {
    this.requireOwned(actor, binding.matterId);
    const duplicate = [...this.bindings.values()].find(
      (item) =>
        item.tenantId === binding.tenantId &&
        item.collaborationId === binding.collaborationId &&
        item.matterId === binding.matterId
    );
    if (duplicate) throw conflict();
    this.bindings.set(binding.id, { ...binding });
    this.appendEvent(event);
    return { ...binding };
  }

  async unbindCollaboration(
    actor: MatterActor,
    collaborationId: string,
    matterId: string,
    _removedAt: Date,
    event: MatterEvent
  ): Promise<CollaborationMatterBinding> {
    this.requireOwned(actor, matterId);
    const existing = [...this.bindings.values()].find(
      (item) =>
        item.tenantId === actor.tenantId &&
        item.collaborationId === collaborationId &&
        item.matterId === matterId
    );
    if (!existing) throw notFound();
    this.bindings.delete(existing.id);
    this.appendEvent(event);
    return { ...existing };
  }

  async collaborationContext(
    actor: MatterActor,
    collaborationId: string
  ): Promise<MatterContextRecord[]> {
    return [...this.bindings.values()]
      .filter(
        (binding) =>
          binding.tenantId === actor.tenantId && binding.collaborationId === collaborationId
      )
      .filter((binding) => {
        const matter = this.matters.get(binding.matterId);
        return matter !== undefined && this.activeMember(matter.id, actor.userId) !== null;
      })
      .map((binding) => {
        const summary = this.summaryOf(this.matters.get(binding.matterId)!);
        return {
          matter: summary.matter,
          binding: { ...binding },
          activeGoalBindings: 0,
          ownerDisplayName: summary.ownerDisplayName,
          workspace: summary.workspace,
          aggregates: summary.aggregates
        };
      });
  }

  async readMemory(actor: MatterActor, matterId: string): Promise<MatterMemoryView> {
    const matter = this.requireAccessible(actor, matterId);
    const member = this.activeMember(matterId, actor.userId);
    const canEdit =
      matter.state !== 'completed' &&
      matter.state !== 'cancelled' &&
      member !== null &&
      (member.role === 'owner' || member.role === 'contributor');
    const memory = this.memories.get(matterId) ?? {
      matterId,
      text: '',
      revision: 0,
      updatedBy: '',
      updatedAt: matter.createdAt
    };
    return { memory: { ...memory }, canEdit };
  }

  async saveMemory(
    actor: MatterActor,
    memory: MatterMemorySnapshot,
    expected: number,
    event: MatterEvent
  ): Promise<MatterMemoryView> {
    const view = await this.readMemory(actor, memory.matterId);
    if (!view.canEdit) {
      throw new MatterError(
        'matter_memory_edit_forbidden',
        '只有进行中事项的负责人或参与者可以编辑事项记忆。'
      );
    }
    if (view.memory.revision !== expected || memory.revision !== expected + 1) throw conflict();
    this.memories.set(memory.matterId, { ...memory });
    this.appendEvent(event);
    return { memory: { ...memory }, canEdit: true };
  }

  async complete(
    actor: MatterActor,
    matterId: string,
    expected: number,
    event: MatterEvent
  ): Promise<Matter> {
    const current = this.requireOwned(actor, matterId);
    if (
      current.rowVersion !== expected ||
      current.state === 'completed' ||
      current.state === 'cancelled'
    ) {
      throw new MatterError(
        'matter_completion_blocked',
        '事项已变化，或仍有运行/必需目标未完成。请刷新后检查目标及验收规则。'
      );
    }
    const updated: Matter = {
      ...current,
      state: 'completed',
      rowVersion: current.rowVersion + 1,
      updatedAt: event.createdAt
    };
    this.matters.set(matterId, updated);
    this.appendEvent(event);
    return cloneMatter(updated);
  }

  async events(
    actor: MatterActor,
    matterId: string,
    after: number,
    limit: number
  ): Promise<MatterEvent[]> {
    this.requireAccessible(actor, matterId);
    return (this.eventsByMatter.get(matterId) ?? [])
      .filter((event) => event.sequence > after)
      .slice(0, limit)
      .map((event) => ({ ...event }));
  }

  async readWorkspace(actor: MatterActor, matterId: string): Promise<MatterWorkspaceSnapshot> {
    const matter = this.requireAccessible(actor, matterId);
    return {
      fields: this.workspaces.get(matterId) ?? defaultMatterWorkspaceFields(),
      rowVersion: matter.rowVersion,
      state: matter.state
    };
  }

  async updateWorkspace(
    actor: MatterActor,
    matterId: string,
    expectedRowVersion: number,
    fields: MatterWorkspaceFields,
    event: MatterEvent
  ): Promise<{ fields: MatterWorkspaceFields; rowVersion: number }> {
    const matter = this.requireAccessible(actor, matterId);
    if (matter.rowVersion !== expectedRowVersion) throw conflict();
    const updated = { ...matter, rowVersion: matter.rowVersion + 1, updatedAt: event.createdAt };
    this.matters.set(matterId, updated);
    this.workspaces.set(matterId, {
      priority: fields.priority,
      external: fields.external,
      tags: [...fields.tags],
      dueAt: fields.dueAt,
      stages: fields.stages.map((stage) => ({ ...stage })),
      stageKey: fields.stageKey
    });
    this.appendEvent(event);
    return { fields: this.workspaces.get(matterId)!, rowVersion: updated.rowVersion };
  }

  async matterStats(actor: MatterActor): Promise<MatterStats> {
    const visible = this.visible(actor);
    return {
      needsAction: visible.filter((matter) => matter.state === 'draft').length,
      inProgress: visible.filter((matter) => matter.state === 'active').length,
      waiting: visible.filter((matter) => matter.state === 'blocked').length,
      completedRecent: visible.filter((matter) => matter.state === 'completed').length
    };
  }

  async capture(
    actor: MatterActor,
    key: string,
    digest: string,
    collaborationId: string,
    sourceRunId: string,
    sourceMatter: CaptureMatterSource | null,
    create: (tx: MatterStore & MatterWorkspaceStore) => Promise<CapturedMatter>
  ): Promise<CapturedMatter> {
    if (sourceMatter !== null) {
      const source = this.requireAccessible(actor, sourceMatter.matterId);
      if (
        source.rowVersion !== sourceMatter.rowVersion ||
        source.factRevision !== sourceMatter.factRevision
      ) {
        throw conflict();
      }
    }
    // Membership is checked even for a replay (legacy CAPTURE_MEMBERSHIP_SQL).
    if (!this.collaborationMembers.get(collaborationId)?.has(actor.userId)) throw notFound();
    if (
      sourceRunId !== '' &&
      !this.sourceRuns.has(`${actor.tenantId}:${sourceRunId}:${collaborationId}`)
    )
      throw notFound();
    const requestId = `${actor.tenantId}:${actor.userId}:${key}`;
    let saved = this.captureRequests.get(requestId);
    if (!saved) {
      saved = { digest, result: null };
      this.captureRequests.set(requestId, saved);
    }
    if (saved.digest !== digest) {
      throw new MatterError(
        'matter_capture_request_conflict',
        '这次提交已使用不同内容，请核对原事项。'
      );
    }
    if (saved.result !== null) {
      const body = JSON.parse(saved.result) as { Matter: { ID: string }; GoalOutcome?: string };
      return {
        matter: await this.getAccessible(actor, body.Matter.ID),
        goalOutcome: body.GoalOutcome ?? 'pending'
      };
    }
    const result = await create(this);
    // The stored replay body keeps the legacy Go field names so a migrated
    // capture table stays byte-compatible (mirrors PgMatterStore.capture).
    saved.result = JSON.stringify({
      Matter: {
        ID: result.matter.id,
        TenantID: result.matter.tenantId,
        Kind: result.matter.kind,
        Title: result.matter.title,
        Description: result.matter.description,
        FactRevision: result.matter.factRevision,
        AccountableOwner: {
          Type: result.matter.accountableOwner.type,
          ID: result.matter.accountableOwner.id
        },
        BusinessObjectRefs: result.matter.businessObjectRefs,
        PolicyRefs: result.matter.policyRefs,
        ClosurePolicyRef: result.matter.closurePolicyRef,
        State: result.matter.state,
        CreatedAt: result.matter.createdAt.toISOString(),
        UpdatedAt: result.matter.updatedAt.toISOString(),
        RowVersion: result.matter.rowVersion
      },
      GoalOutcome: result.goalOutcome
    });
    return result;
  }

  async openMatterCollaboration(
    actor: MatterActor,
    matterId: string,
    create: (tx: MatterEntryTransaction, matter: Matter) => Promise<string>
  ): Promise<MatterCollaborationEntry> {
    const matter = this.requireAccessible(actor, matterId);
    const existing = [...this.bindings.values()].find(
      (binding) =>
        binding.tenantId === actor.tenantId &&
        binding.matterId === matterId &&
        this.entryCollaborations.has(binding.collaborationId)
    );
    if (existing) {
      return {
        matter: cloneMatter(matter),
        collaborationId: existing.collaborationId,
        created: false
      };
    }
    if (matter.accountableOwner.type !== 'human' || matter.accountableOwner.id !== actor.userId) {
      throw new MatterError(
        'matter_collaboration_entry_unavailable',
        '请事项负责人将你加入关联会话，再继续处理。'
      );
    }
    const collaborationId = await create(this, cloneMatter(matter));
    return {
      matter: await this.getAccessible(actor, matterId),
      collaborationId,
      created: true
    };
  }

  async insertEntryCollaboration(input: {
    id: string;
    tenantId: string;
    workspaceId: string;
    kind: string;
    purpose: string;
    title: string;
    ownerId: string;
    now: Date;
  }): Promise<void> {
    this.entryCollaborations.set(input.id, {
      id: input.id,
      tenantId: input.tenantId,
      ownerId: input.ownerId,
      title: input.title
    });
    this.joinCollaboration(input.id, input.ownerId);
  }

  // -- facts + evidence (mirrors PgMatterStore batch 6/7b semantics) --

  async loadMatterFacts(actor: MatterActor, matterId: string): Promise<MatterFact[]> {
    this.requireAccessible(actor, matterId);
    return (this.factsByMatter.get(matterId) ?? []).map(cloneFact);
  }

  /**
   * Shared fold: validates the application against the persisted history with
   * the same fences as applyMatterFactsLocked (content immutability, id
   * uniqueness, retained priors, optimistic validity guard).
   */
  private applyFactsLocked(
    actor: MatterActor,
    matterId: string,
    apply: (current: MatterFact[]) => MatterFactApplication
  ): MatterFact[] {
    const matter = this.requireAccessible(actor, matterId);
    const current = (this.factsByMatter.get(matterId) ?? []).map(cloneFact);
    const prior = new Map<string, MatterFact>();
    for (const fact of current) prior.set(fact.id, cloneFact(fact));
    const application = apply(current);
    if (
      application.facts.length === 0 &&
      !(prior.size === 0 && application.eventType === 'evidence_observed')
    ) {
      throw invalid();
    }
    const seen = new Set<string>();
    let changes = 0;
    for (const fact of application.facts) {
      if (
        !validateMatterFact(fact) ||
        fact.tenantId !== actor.tenantId ||
        fact.matterId !== matterId
      ) {
        throw invalid();
      }
      if (seen.has(fact.id)) throw invalid();
      seen.add(fact.id);
      const original = prior.get(fact.id);
      if (original !== undefined) {
        if (!sameFactVersion(original, fact)) throw conflict();
        if (original.validity !== fact.validity) changes += 1;
        continue;
      }
      changes += 1;
    }
    for (const id of prior.keys()) {
      if (!seen.has(id)) throw conflict();
    }
    // Replaying evidence that already made these facts pending is a no-op.
    if (changes === 0) return application.facts.map(cloneFact);
    this.factsByMatter.set(matterId, application.facts.map(cloneFact));
    let { sourceRef, occurredAt, recordedAt } = application;
    if (sourceRef === '') {
      for (const fact of application.facts) {
        if (fact.id === application.factId) {
          sourceRef = fact.sourceRef;
          occurredAt = fact.occurredAt;
          recordedAt = fact.recordedAt;
          break;
        }
      }
    }
    if (
      sourceRef === '' ||
      Number.isNaN(occurredAt.getTime()) ||
      Number.isNaN(recordedAt.getTime())
    ) {
      throw invalid();
    }
    const evidence: Record<string, unknown> = {
      factId: application.factId,
      eventType: application.eventType,
      sourceRef,
      occurredAt: occurredAt.toISOString(),
      recordedAt: recordedAt.toISOString(),
      affectedKeys: application.affectedKeys
    };
    if (application.evidenceEventId !== '') {
      evidence['evidenceEventId'] = application.evidenceEventId;
      evidence['sourceMatterId'] = application.sourceMatterId;
    }
    this.matters.set(matterId, {
      ...matter,
      factRevision: matter.factRevision + 1,
      rowVersion: matter.rowVersion + 1,
      updatedAt: recordedAt
    });
    this.appendEvent({
      id: `matter-fact-event-${(this.eventsByMatter.get(matterId) ?? []).length + 1}-${application.factId}`,
      matterId,
      type: 'fact_recorded',
      sequence: 0,
      actor: { type: 'human', id: actor.userId },
      payload: JSON.stringify(evidence),
      createdAt: recordedAt
    });
    return application.facts.map(cloneFact);
  }

  async applyMatterFacts(
    actor: MatterActor,
    matterId: string,
    apply: (current: MatterFact[]) => MatterFactApplication
  ): Promise<MatterFact[]> {
    return this.applyFactsLocked(actor, matterId, apply);
  }

  async applyMatterEvidence(
    actor: MatterActor,
    matterId: string,
    observation: MatterEvidenceObservation,
    apply: (
      matterId: string,
      current: MatterFact[],
      impact: MatterImpact | null
    ) => MatterFactApplication
  ): Promise<MatterFact[]> {
    if (
      actor.tenantId === '' ||
      actor.userId === '' ||
      matterId === '' ||
      observation.eventId === '' ||
      observation.journalId === '' ||
      observation.requestDigest.length !== 64 ||
      observation.sourceRef === '' ||
      observation.affectedKeys.length === 0 ||
      Number.isNaN(observation.occurredAt.getTime()) ||
      Number.isNaN(observation.recordedAt.getTime())
    ) {
      throw invalid();
    }
    this.requireAccessible(actor, matterId);
    const receipt = (this.eventsByMatter.get(matterId) ?? []).find(
      (event) => event.id === observation.journalId && event.type === 'matter.evidence_received'
    );
    if (receipt) {
      const payload = JSON.parse(receipt.payload) as { requestDigest?: string };
      if (payload.requestDigest !== observation.requestDigest) throw conflict();
      return this.loadMatterFacts(actor, matterId);
    }
    const relations = await this.listAccessibleMatterRelations(actor, matterId);
    const impacts = propagateMatterImpact(relations, matterId, observation.affectedKeys);
    const byMatter = new Map<string, MatterImpact>();
    const scope = [matterId];
    for (const impact of impacts) {
      scope.push(impact.matterId);
      byMatter.set(impact.matterId, impact);
    }
    scope.sort();
    let sourceFacts: MatterFact[] = [];
    const applications: Record<string, unknown>[] = [];
    for (const targetId of scope) {
      const changedIds: string[] = [];
      let application: MatterFactApplication | null = null;
      const facts = this.applyFactsLocked(actor, targetId, (current) => {
        const priorValidity = new Map<string, MatterFact['validity']>();
        for (const fact of current) priorValidity.set(fact.id, fact.validity);
        application = apply(targetId, current, byMatter.get(targetId) ?? null);
        for (const fact of application.facts) {
          if (priorValidity.get(fact.id) !== fact.validity) changedIds.push(fact.id);
        }
        return application;
      });
      if (targetId === matterId) sourceFacts = facts;
      changedIds.sort();
      const reasons: Record<string, unknown>[] = [];
      let depth = 0;
      const impact = byMatter.get(targetId);
      if (impact !== undefined) {
        depth = impact.depth;
        for (const reason of impact.reasons) {
          reasons.push({
            relationId: reason.relationId,
            relationVersion: this.relations.get(reason.relationId)?.version ?? 0,
            kind: reason.kind,
            fromMatter: reason.fromMatter,
            toMatter: reason.toMatter,
            affectedKey: reason.affectedKey
          });
        }
      }
      if (application === null) throw invalid();
      const applied: MatterFactApplication = application;
      applications.push({
        matterId: targetId,
        depth,
        affectedKeys: applied.affectedKeys,
        changedFactIds: changedIds,
        reasons
      });
    }
    this.appendEvent({
      id: observation.journalId,
      matterId,
      type: 'matter.evidence_received',
      sequence: 0,
      actor: { type: 'human', id: actor.userId },
      payload: JSON.stringify({
        eventId: observation.eventId,
        requestDigest: observation.requestDigest,
        sourceRef: observation.sourceRef,
        affectedKeys: observation.affectedKeys,
        occurredAt: observation.occurredAt.toISOString(),
        recordedAt: observation.recordedAt.toISOString(),
        applications
      }),
      createdAt: observation.recordedAt
    });
    return sourceFacts;
  }

  /**
   * Mirrors the recursive visible-relations SQL: both endpoints must be
   * active-member visible, traversal walks out and in edges from the node
   * within the domain depth, result is distinct and id-ordered.
   */
  async listAccessibleMatterRelations(
    actor: MatterActor,
    matterId: string
  ): Promise<MatterRelation[]> {
    const visibleRelations = [...this.relations.values()].filter(
      (relation) =>
        relation.tenantId === actor.tenantId &&
        this.activeMember(relation.fromMatter, actor.userId) !== null &&
        this.activeMember(relation.toMatter, actor.userId) !== null
    );
    const reached = new Map<string, number>([[matterId, 0]]);
    let frontier = [matterId];
    const edgeIds = new Set<string>();
    for (let depth = 0; depth < MATTER_IMPACT_MAX_DEPTH && frontier.length > 0; depth += 1) {
      const next: string[] = [];
      for (const node of frontier) {
        for (const relation of visibleRelations) {
          let neighbor: string | null = null;
          if (relation.fromMatter === node) neighbor = relation.toMatter;
          if (relation.toMatter === node) neighbor = relation.fromMatter;
          if (neighbor === null) continue;
          edgeIds.add(relation.id);
          if (!reached.has(neighbor)) {
            reached.set(neighbor, depth + 1);
            next.push(neighbor);
          }
        }
      }
      frontier = next;
    }
    return visibleRelations
      .filter((relation) => edgeIds.has(relation.id))
      .sort((left, right) => (left.id < right.id ? -1 : 1))
      .map((relation) => ({ ...relation }));
  }
}
