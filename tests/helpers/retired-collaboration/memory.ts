import { newEntityId } from '@keeco/ids';
import type { CollaborationWork } from '@keeco/contracts';
import {
  CollaborationWorkError,
  decideWork,
  workActor,
  workEvent,
  workMutationDigest,
  workRequestKey,
  type CollaborationWorkActor,
  type WorkMutation,
  type WorkMutationResult
} from './work.js';
import type {
  CollaborationEventRow,
  CollaborationRecord,
  EntryPlanRecord,
  MessageRecord,
  OuterRunRecord,
  OuterRunWaiting,
  ParticipantRecord
} from './domain.js';
import {
  MAIN_THREAD_ID,
  participantStatusOnAdd,
  canAppendEntryPlan,
  entryPlanDigest
} from './domain.js';
import type {
  AdmitEntryPlanInput,
  AdmitEntryPlanResult,
  CreateOuterRunInput,
  CreateOuterRunResult,
  AddParticipantResult,
  BindSessionResult,
  CollaborationStore,
  CollabScope,
  CreateCollaborationInput,
  EventsPage,
  OuterPatch,
  PostMessageResult,
  RenameCollaborationResult
} from './store.js';
import { assertMutableOuter, assertOuterTransition } from './store.js';
import {
  contextItemsOf,
  contextSnapshot,
  type CollaborationContextSnapshot,
  type CollaborationContextProjection
} from './context.js';

/**
 * Single-process collaboration store. Fine for one local node without a
 * database; never a multi-replica source of truth (same contract as
 * InMemoryRunStore). All mutations clone in and out so callers can never
 * alias internal state.
 */
export class InMemoryCollaborationStore implements CollaborationStore {
  private works = new Map<string, CollaborationWork>();
  private workReceipts = new Map<string, { digest: string; work: CollaborationWork }>();

  async acceptWorkParticipation(
    actor: CollaborationWorkActor,
    collaborationId: string,
    now: Date
  ): Promise<ParticipantRecord> {
    const member = workActor(
      actor,
      collaborationId,
      this.collaborations.get(collaborationId) ?? null,
      [...this.participants.values()],
      true
    );
    if (member.status === 'invited') {
      member.membershipVersion = (member.membershipVersion ?? 1) + 1;
      member.status = 'active';
      member.updatedAt = now;
      this.emit(
        collaborationId,
        'participant.accepted',
        { participantId: member.id, principalId: actor.userId },
        now
      );
    }
    return structuredClone(member);
  }

  async readWorks(
    actor: CollaborationWorkActor,
    collaborationId: string,
    afterId: string | null,
    limit: number
  ): Promise<CollaborationWork[]> {
    workActor(actor, collaborationId, this.collaborations.get(collaborationId) ?? null, [
      ...this.participants.values()
    ]);
    return structuredClone(
      [...this.works.values()]
        .filter(
          (work) =>
            work.collaborationId === collaborationId && (afterId === null || work.id > afterId)
        )
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limit)
    );
  }

  async mutateWork(input: WorkMutation): Promise<WorkMutationResult> {
    // No await in this critical section: state, receipt and event become visible together.
    const collaboration = this.collaborations.get(input.collaborationId) ?? null;
    const participants = [...this.participants.values()];
    workActor(input.actor, input.collaborationId, collaboration, participants);
    const key = workRequestKey(input);
    const digest = workMutationDigest(input);
    const prior = this.workReceipts.get(key);
    if (prior) {
      if (prior.digest !== digest) throw new CollaborationWorkError('work_conflict');
      return { duplicate: true, work: structuredClone(prior.work) };
    }
    const evidence = 'evidence' in input.input ? input.input.evidence : undefined;
    const work = decideWork(input, {
      collaboration,
      participants,
      current: this.works.get(input.workId) ?? null,
      dependencies: [...this.works.values()],
      evidenceRun: evidence ? (this.runs.get(evidence.runId) ?? null) : null
    });
    this.works.set(work.id, structuredClone(work));
    this.workReceipts.set(key, { digest, work: structuredClone(work) });
    const event = workEvent(input, work);
    this.emit(input.collaborationId, event.type, event.payload, input.now);
    return { duplicate: false, work: structuredClone(work) };
  }

  private contexts = new Map<string, CollaborationContextSnapshot>();
  private contextProjections = new Map<string, CollaborationContextProjection>();
  private collaborations = new Map<string, CollaborationRecord>();
  private initialRequests = new Map<
    string,
    { id: string; tenantId: string; workspaceId: string; ownerId: string }
  >();
  private pendingInitialRequests = new Map<
    string,
    {
      claim: Promise<{ record: CollaborationRecord; created: boolean }>;
      tenantId: string;
      workspaceId: string;
      ownerId: string;
    }
  >();
  private participants = new Map<string, ParticipantRecord>();
  private messages = new Map<string, MessageRecord>();
  private events = new Map<string, CollaborationEventRow[]>();
  private listeners = new Map<
    string,
    Set<{ cursor: number; listener: (events: CollaborationEventRow[]) => void }>
  >();
  private runs = new Map<string, OuterRunRecord>();
  private plans = new Map<string, EntryPlanRecord>();
  private eventSeq = new Map<string, number>();
  private threadSeq = new Map<string, number>();

  private emit(
    collaborationId: string,
    type: string,
    payload: Record<string, unknown>,
    now: Date
  ): CollaborationEventRow {
    const seq = (this.eventSeq.get(collaborationId) ?? 0) + 1;
    this.eventSeq.set(collaborationId, seq);
    const row: CollaborationEventRow = {
      collaborationId,
      seq,
      type,
      occurredAt: now,
      payload: structuredClone(payload)
    };
    const log = this.events.get(collaborationId) ?? [];
    log.push(row);
    this.events.set(collaborationId, log);
    this.notify(collaborationId, row);
    return structuredClone(row);
  }

  /** Delivers an appended event to subscribers after the current mutation completes. */
  private notify(collaborationId: string, row: CollaborationEventRow): void {
    const subscribers = this.listeners.get(collaborationId);
    if (!subscribers?.size) return;
    queueMicrotask(() => {
      for (const subscription of [...subscribers]) {
        if (row.seq <= subscription.cursor) continue;
        subscription.cursor = row.seq;
        try {
          subscription.listener([structuredClone(row)]);
        } catch {
          subscribers.delete(subscription);
        }
      }
    });
  }

  private nextThreadId(collaborationId: string, threadId: string): number {
    const key = `${collaborationId}:${threadId}`;
    const seq = (this.threadSeq.get(key) ?? 0) + 1;
    this.threadSeq.set(key, seq);
    return seq;
  }

  async createCollaboration(input: CreateCollaborationInput): Promise<CollaborationRecord> {
    if (this.collaborations.has(input.collaborationId))
      throw new Error(`Collaboration already exists: ${input.collaborationId}`);
    const record: CollaborationRecord = {
      id: input.collaborationId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      kind: input.kind,
      purpose: input.purpose,
      title: input.title,
      sessionId: input.sessionId ?? null,
      version: 1,
      createdAt: input.now,
      updatedAt: input.now
    };
    this.collaborations.set(record.id, record);
    const owner: ParticipantRecord = {
      membershipVersion: 1,
      id: newEntityId(),
      collaborationId: record.id,
      principalType: 'human',
      principalId: input.ownerId,
      role: 'owner',
      participantScope: 'collaboration',
      status: 'active',
      addedBy: input.ownerId,
      reason: null,
      createdAt: input.now,
      updatedAt: input.now
    };
    this.participants.set(owner.id, owner);
    this.emit(
      record.id,
      'collaboration.created',
      { collaborationId: record.id, kind: record.kind, ownerId: input.ownerId },
      input.now
    );
    this.emit(
      record.id,
      'participant.added',
      { participantId: owner.id, principalId: input.ownerId, role: 'owner', status: 'active' },
      input.now
    );
    return structuredClone(record);
  }

  async bindSession(input: {
    collaborationId: string;
    sessionId: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<BindSessionResult> {
    const existing = this.collaborations.get(input.collaborationId);
    if (!existing) return { outcome: 'not_found' };
    if (existing.sessionId === input.sessionId)
      return { outcome: 'already_bound', record: structuredClone(existing) };
    if (existing.sessionId !== null)
      return { outcome: 'bound_elsewhere', record: structuredClone(existing) };
    const updated: CollaborationRecord = {
      ...existing,
      sessionId: input.sessionId,
      updatedAt: input.now
    };
    this.collaborations.set(updated.id, updated);
    this.emit(
      updated.id,
      'collaboration.session_bound',
      { sessionId: input.sessionId, actorType: input.actorType, actorId: input.actorId },
      input.now
    );
    return { outcome: 'bound', record: structuredClone(updated) };
  }

  async claimImplicitCollaboration(
    input: CreateCollaborationInput,
    requestDigest: string,
    legacyId: string
  ): Promise<{ record: CollaborationRecord; created: boolean }> {
    const pending = this.pendingInitialRequests.get(requestDigest);
    if (pending) {
      if (
        pending.tenantId !== input.tenantId ||
        pending.workspaceId !== input.workspaceId ||
        pending.ownerId !== input.ownerId
      )
        throw new Error('Implicit collaboration request scope conflict');
      const result = await pending.claim;
      return { record: result.record, created: false };
    }
    const claim = this.claimInitialRequest(input, requestDigest, legacyId);
    this.pendingInitialRequests.set(requestDigest, {
      claim,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      ownerId: input.ownerId
    });
    try {
      return await claim;
    } finally {
      this.pendingInitialRequests.delete(requestDigest);
    }
  }

  private async claimInitialRequest(
    input: CreateCollaborationInput,
    requestDigest: string,
    legacyId: string
  ): Promise<{ record: CollaborationRecord; created: boolean }> {
    const bound = this.initialRequests.get(requestDigest);
    if (
      bound &&
      (bound.tenantId !== input.tenantId ||
        bound.workspaceId !== input.workspaceId ||
        bound.ownerId !== input.ownerId)
    )
      throw new Error('Implicit collaboration request scope conflict');
    const existingId = bound?.id ?? legacyId;
    const existing = this.collaborations.get(existingId);
    if (existing) {
      if (existing.tenantId !== input.tenantId || existing.workspaceId !== input.workspaceId)
        throw new Error('Implicit collaboration scope conflict');
      this.initialRequests.set(requestDigest, {
        id: existing.id,
        tenantId: input.tenantId,
        workspaceId: input.workspaceId,
        ownerId: input.ownerId
      });
      return { record: structuredClone(existing), created: false };
    }
    const record = await this.createCollaboration(input);
    this.initialRequests.set(requestDigest, {
      id: record.id,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
      ownerId: input.ownerId
    });
    return { record, created: true };
  }

  async getCollaboration(collaborationId: string): Promise<CollaborationRecord | null> {
    const record = this.collaborations.get(collaborationId);
    return record ? structuredClone(record) : null;
  }

  async renameCollaboration(input: {
    collaborationId: string;
    title: string;
    expectedVersion: number;
    expectedTitle?: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<RenameCollaborationResult> {
    const current = this.collaborations.get(input.collaborationId);
    if (!current) return { outcome: 'not-found' };
    const staleVersion = current.version !== input.expectedVersion;
    const staleTitle = input.expectedTitle !== undefined && current.title !== input.expectedTitle;
    if (staleVersion || staleTitle)
      return { outcome: 'version-mismatch', record: structuredClone(current) };
    const record: CollaborationRecord = {
      ...current,
      title: input.title,
      version: current.version + 1,
      updatedAt: input.now
    };
    this.collaborations.set(record.id, record);
    const event = this.emit(
      record.id,
      'collaboration.renamed',
      {
        collaborationId: record.id,
        name: record.title,
        previousName: current.title,
        actor: { type: input.actorType, id: input.actorId }
      },
      input.now
    );
    return { outcome: 'renamed', record: structuredClone(record), event };
  }

  async listCollaborations(
    scope: CollabScope,
    options: { limit: number; afterCreatedAt?: Date; afterId?: string; memberId?: string }
  ): Promise<CollaborationRecord[]> {
    return [...this.collaborations.values()]
      .filter(
        (record) => record.tenantId === scope.tenantId && record.workspaceId === scope.workspaceId
      )
      .filter(
        (record) =>
          !options.memberId ||
          [...this.participants.values()].some(
            (p) =>
              p.collaborationId === record.id &&
              p.principalType === 'human' &&
              p.principalId === options.memberId &&
              p.status === 'active'
          )
      )
      .filter((record) => {
        if (!options.afterCreatedAt) return true;
        const compared = record.createdAt.getTime() - options.afterCreatedAt.getTime();
        if (compared > 0) return true;
        if (compared === 0 && options.afterId) return record.id > options.afterId;
        return false;
      })
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, options.limit)
      .map((record) => structuredClone(record));
  }

  async addParticipant(input: {
    collaborationId: string;
    principalType: 'human' | 'agent' | 'service';
    principalId: string;
    role: ParticipantRecord['role'];
    participantScope: ParticipantRecord['participantScope'];
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    reason?: string;
    participantId: string;
    now: Date;
  }): Promise<AddParticipantResult> {
    const collaboration = this.collaborations.get(input.collaborationId);
    if (!collaboration) return { outcome: 'rejected', reason: 'collaboration-missing' };
    for (const existing of this.participants.values()) {
      if (
        existing.collaborationId === input.collaborationId &&
        existing.principalType === input.principalType &&
        existing.principalId === input.principalId
      ) {
        if (existing.status === 'removed') {
          existing.membershipVersion = (existing.membershipVersion ?? 1) + 1;
          existing.status = participantStatusOnAdd(input.actorType);
          existing.role = input.role;
          existing.participantScope = input.participantScope;
          existing.updatedAt = input.now;
          this.emit(
            input.collaborationId,
            'participant.readded',
            {
              participantId: existing.id,
              principalId: existing.principalId,
              status: existing.status
            },
            input.now
          );
          return { outcome: 'added', participant: structuredClone(existing) };
        }
        return { outcome: 'duplicate', participant: structuredClone(existing) };
      }
    }
    const participant: ParticipantRecord = {
      membershipVersion: 1,
      id: input.participantId,
      collaborationId: input.collaborationId,
      principalType: input.principalType,
      principalId: input.principalId,
      role: input.role,
      participantScope: input.participantScope,
      status: participantStatusOnAdd(input.actorType),
      addedBy: input.actorId,
      reason: input.reason ?? null,
      createdAt: input.now,
      updatedAt: input.now
    };
    this.participants.set(participant.id, participant);
    this.emit(
      input.collaborationId,
      'participant.added',
      {
        participantId: participant.id,
        principalType: participant.principalType,
        principalId: participant.principalId,
        role: participant.role,
        status: participant.status
      },
      input.now
    );
    if (participant.status === 'invited') {
      await this.postMessage({
        messageId: newEntityId(),
        collaborationId: input.collaborationId,
        threadId: MAIN_THREAD_ID,
        type: 'system_notice',
        authorType: 'human',
        authorId: input.actorId,
        replyTo: null,
        content: `Invitation sent to ${participant.principalId} as ${participant.role}.`,
        now: input.now
      });
    }
    return { outcome: 'added', participant: structuredClone(participant) };
  }

  async removeParticipant(input: {
    collaborationId: string;
    principalType: 'human' | 'agent' | 'service';
    principalId: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<import('./domain.js').ParticipantRecord | null> {
    const record = [...this.participants.values()].find(
      (p) =>
        p.collaborationId === input.collaborationId &&
        p.principalType === input.principalType &&
        p.principalId === input.principalId &&
        p.status !== 'removed'
    );
    if (!record) return null;
    record.membershipVersion = (record.membershipVersion ?? 1) + 1;
    record.status = 'removed';
    record.updatedAt = input.now;
    return record;
  }

  async listParticipants(collaborationId: string): Promise<ParticipantRecord[]> {
    return [...this.participants.values()]
      .filter((participant) => participant.collaborationId === collaborationId)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .map((participant) => structuredClone(participant));
  }

  async postMessage(input: {
    messageId: string;
    collaborationId: string;
    threadId: string;
    type: MessageRecord['type'];
    authorType: 'human' | 'agent' | 'service';
    authorId: string;
    replyTo: string | null;
    content: string;
    now: Date;
  }): Promise<PostMessageResult> {
    if (!this.collaborations.has(input.collaborationId))
      return { outcome: 'rejected', reason: 'collaboration-missing' };
    const seq = this.nextThreadId(input.collaborationId, input.threadId);
    const message: MessageRecord = {
      id: input.messageId,
      collaborationId: input.collaborationId,
      threadId: input.threadId,
      seq,
      type: input.type,
      authorType: input.authorType,
      authorId: input.authorId,
      replyTo: input.replyTo,
      content: input.content,
      withdrawnAt: null,
      createdAt: input.now
    };
    this.messages.set(message.id, message);
    this.emit(
      input.collaborationId,
      'message.posted',
      { messageId: message.id, threadId: message.threadId, seq, type: message.type },
      input.now
    );
    return { outcome: 'posted', message: structuredClone(message) };
  }

  async withdrawMessage(
    collaborationId: string,
    messageId: string,
    now: Date
  ): Promise<MessageRecord | null> {
    const message = this.messages.get(messageId);
    if (!message || message.collaborationId !== collaborationId) return null;
    if (message.withdrawnAt) return structuredClone(message);
    message.withdrawnAt = now;
    this.emit(
      collaborationId,
      'message.withdrawn',
      { messageId, threadId: message.threadId, seq: message.seq },
      now
    );
    return structuredClone(message);
  }

  async listMessages(
    collaborationId: string,
    options: { limit: number; afterSeq?: number }
  ): Promise<MessageRecord[]> {
    return [...this.messages.values()]
      .filter((message) => message.collaborationId === collaborationId)
      .filter((message) => (options.afterSeq ? message.seq > options.afterSeq : true))
      .sort((a, b) => a.seq - b.seq)
      .slice(0, options.limit)
      .map((message) => structuredClone(message));
  }

  async createOuterRun(input: CreateOuterRunInput): Promise<CreateOuterRunResult> {
    return this.insertOuterRun(input);
  }

  private insertOuterRun(input: CreateOuterRunInput): CreateOuterRunResult {
    if (!this.collaborations.has(input.collaborationId))
      throw new Error(`Collaboration missing: ${input.collaborationId}`);
    for (const existing of this.runs.values()) {
      if (
        existing.tenantId === input.scope.tenantId &&
        existing.workspaceId === input.scope.workspaceId &&
        existing.collaborationId === input.collaborationId &&
        existing.requestKey === input.requestKey
      ) {
        return {
          outcome: existing.requestDigest === input.requestDigest ? 'duplicate' : 'conflict',
          run: structuredClone(existing)
        };
      }
    }
    const snapshot = input.captureContext
      ? contextSnapshot(
          input.contextPolicy === 'isolated' ? [] : this.contextItems(input.collaborationId),
          input.contextPolicy,
          input.officeReviews
        )
      : null;
    const run: OuterRunRecord = {
      ...(input.runtimeMode ? { runtimeMode: structuredClone(input.runtimeMode) } : {}),
      ...(input.officeReviews ? { officeReviews: structuredClone(input.officeReviews) } : {}),
      ...(input.model ? { model: structuredClone(input.model) } : {}),
      ...(snapshot
        ? { context: { kind: 'collaboration' as const, id: input.runId, digest: snapshot.digest } }
        : {}),
      id: input.runId,
      collaborationId: input.collaborationId,
      tenantId: input.scope.tenantId,
      workspaceId: input.scope.workspaceId,
      requestKey: input.requestKey,
      requestDigest: input.requestDigest,
      principal: input.principal ?? null,
      ...(input.approvalMode ? { approvalMode: input.approvalMode } : {}),
      status: 'received',
      attemptCount: 0,
      maxAttempts: input.maxAttempts,
      prompt: input.prompt,
      innerRunId: null,
      continuationRunId: null,
      branches: input.branches ? structuredClone(input.branches) : null,
      failure: null,
      waiting: null,
      version: 0,
      createdAt: input.now,
      updatedAt: input.now
    };
    this.runs.set(run.id, run);
    if (snapshot) this.contexts.set(run.id, structuredClone(snapshot));
    this.emit(
      run.collaborationId,
      'run.received',
      { runId: run.id, requestKey: run.requestKey, prompt: run.prompt },
      input.now
    );
    return { outcome: 'created', run: structuredClone(run) };
  }

  async getOuterRun(runId: string): Promise<OuterRunRecord | null> {
    const run = this.runs.get(runId);
    return run ? structuredClone(run) : null;
  }

  async getOuterRunByRequestKey(scope: CollabScope, collaborationId: string, requestKey: string) {
    const run = [...this.runs.values()].find(
      (item) =>
        item.tenantId === scope.tenantId &&
        item.workspaceId === scope.workspaceId &&
        item.collaborationId === collaborationId &&
        item.requestKey === requestKey
    );
    return structuredClone(run ?? null);
  }

  private contextItems(collaborationId: string) {
    return contextItemsOf(
      (this.events.get(collaborationId) ?? [])
        .filter((event) =>
          ['message.posted', 'run.received', 'run.succeeded', 'run.partial'].includes(event.type)
        )
        .map((event) => {
          const message = this.messages.get(String(event.payload['messageId']));
          const run = this.runs.get(String(event.payload['runId']));
          return {
            ...event,
            message_content: message && !message.withdrawnAt ? message.content : null,
            author_type: message?.authorType ?? null,
            prompt: run?.prompt ?? null
          };
        })
    );
  }
  async readContextItems(collaborationId: string) {
    return this.contextItems(collaborationId);
  }
  async getRunContext(runId: string) {
    return structuredClone(this.contexts.get(runId) ?? null);
  }
  async getContextProjection(collaborationId: string) {
    return structuredClone(this.contextProjections.get(collaborationId) ?? null);
  }
  async saveContextProjection(projection: CollaborationContextProjection) {
    if (
      contextSnapshot(this.contextItems(projection.collaborationId)).digest !==
      projection.sourceDigest
    )
      throw new Error('context_source_changed');
    const existing = this.contextProjections.get(projection.collaborationId);
    if (existing?.sourceDigest === projection.sourceDigest)
      return { projection: structuredClone(existing), created: false };
    this.contextProjections.set(projection.collaborationId, structuredClone(projection));
    if (projection.dropped.conversationTurns + projection.dropped.observations > 0) {
      for (const stage of ['started', 'completed'])
        this.emit(
          projection.collaborationId,
          'lifecycle.event',
          {
            lifecycle: 'context.compaction',
            cycleId: projection.id,
            stage,
            trigger: 'manual',
            dropped: projection.dropped,
            sourceCharacters: projection.sourceCharacters,
            projectedCharacters: projection.projectedCharacters,
            memory: { status: stage === 'started' ? 'pending' : 'unavailable' }
          },
          new Date(projection.createdAt)
        );
    }
    return { projection: structuredClone(projection), created: true };
  }

  async getApprovalInteraction(
    runId: string,
    interactionId: string
  ): Promise<OuterRunWaiting | null> {
    const run = this.runs.get(runId);
    if (!run) return null;
    const event = (this.events.get(run.collaborationId) ?? []).find(
      (row) =>
        row.type === 'run.waiting_approval' &&
        row.payload['runId'] === runId &&
        (row.payload['waiting'] as OuterRunWaiting | undefined)?.interactionId === interactionId
    );
    return event ? structuredClone(event.payload['waiting'] as OuterRunWaiting) : null;
  }

  async listOuterRuns(options: {
    statuses?: OuterRunRecord['status'][];
    collaborationId?: string;
    newestFirst?: boolean;
    limit: number;
  }): Promise<OuterRunRecord[]> {
    return [...this.runs.values()]
      .filter((run) => !options.statuses || options.statuses.includes(run.status))
      .filter((run) => !options.collaborationId || run.collaborationId === options.collaborationId)
      .sort(
        (a, b) =>
          (options.newestFirst ? -1 : 1) *
          (a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      )
      .slice(0, options.limit)
      .map((run) => structuredClone(run));
  }

  async updateOuterRun(
    runId: string,
    expectedVersion: number,
    patch: OuterPatch,
    now: Date
  ): Promise<OuterRunRecord | null> {
    const run = this.runs.get(runId);
    if (!run || run.version !== expectedVersion) return null;
    if (patch.status) {
      // The transition table alone decides: it encodes the retry rebirth edges
      // (partial/failed/cancelled → received) that reopen a terminal run.
      assertOuterTransition(run.status, patch.status);
    } else {
      // Terminal runs reject status-less mutations (settled facts).
      assertMutableOuter(run.status);
    }
    if (patch.innerRunId !== undefined) run.innerRunId = patch.innerRunId;
    if (patch.continuationRunId !== undefined) run.continuationRunId = patch.continuationRunId;
    if (patch.branches !== undefined) run.branches = structuredClone(patch.branches);
    if (patch.failure !== undefined) run.failure = patch.failure;
    if (patch.waiting !== undefined) run.waiting = patch.waiting;
    if (patch.attemptCount !== undefined) run.attemptCount = patch.attemptCount;
    if (patch.prompt !== undefined) run.prompt = patch.prompt;
    if (patch.status) run.status = patch.status;
    run.version += 1;
    run.updatedAt = now;
    if (patch.event) this.emit(run.collaborationId, patch.event.type, patch.event.payload, now);
    return structuredClone(run);
  }

  async listEvents(collaborationId: string, afterSeq: number, limit: number): Promise<EventsPage> {
    const log = (this.events.get(collaborationId) ?? []).filter((row) => row.seq > afterSeq);
    const page = log.slice(0, limit).map((row) => structuredClone(row));
    return {
      events: page,
      cursor: page.length ? page[page.length - 1]!.seq : afterSeq,
      head: this.eventSeq.get(collaborationId) ?? 0
    };
  }

  subscribeEvents(
    collaborationId: string,
    afterSeq: number,
    listener: (events: CollaborationEventRow[]) => void
  ): () => void {
    const subscription = { cursor: afterSeq, listener };
    const subscribers = this.listeners.get(collaborationId) ?? new Set<typeof subscription>();
    subscribers.add(subscription);
    this.listeners.set(collaborationId, subscribers);
    return () => subscribers.delete(subscription);
  }

  async createEntryPlan(
    plan: EntryPlanRecord
  ): Promise<{ record: EntryPlanRecord; created: boolean } | null> {
    const key = `${plan.collaborationId}:${plan.planId}:${plan.planRevision}`;
    for (const existing of this.plans.values()) {
      if (
        existing.collaborationId === plan.collaborationId &&
        existing.requestKey === plan.requestKey
      )
        return plan.requestDigest && existing.requestDigest === plan.requestDigest
          ? { record: structuredClone(existing), created: false }
          : null;
    }
    const head =
      [...this.plans.values()]
        .filter((p) => p.planId === plan.planId)
        .sort((a, b) => b.planRevision - a.planRevision)[0] ?? null;
    const collaboration = this.collaborations.get(plan.collaborationId);
    if (
      !collaboration ||
      collaboration.tenantId !== plan.tenantId ||
      collaboration.workspaceId !== plan.workspaceId ||
      !canAppendEntryPlan(plan, head)
    )
      return null;
    this.plans.set(key, structuredClone(plan));
    return { record: structuredClone(plan), created: true };
  }

  async getEntryPlanByRequestKey(
    collaborationId: string,
    requestKey: string
  ): Promise<EntryPlanRecord | null> {
    return structuredClone(
      [...this.plans.values()].find(
        (plan) => plan.collaborationId === collaborationId && plan.requestKey === requestKey
      ) ?? null
    );
  }

  async getEntryPlan(
    collaborationId: string,
    planId: string,
    planRevision?: number
  ): Promise<EntryPlanRecord | null> {
    const revisions = [...this.plans.values()]
      .filter((plan) => plan.collaborationId === collaborationId && plan.planId === planId)
      .sort((a, b) => b.planRevision - a.planRevision);
    const record =
      planRevision === undefined
        ? revisions[0]
        : revisions.find((plan) => plan.planRevision === planRevision);
    return record ? structuredClone(record) : null;
  }

  async admitEntryPlan({ ref, run: input }: AdmitEntryPlanInput): Promise<AdmitEntryPlanResult> {
    const key = `${input.collaborationId}:${ref.planId}:${ref.planRevision}`;
    const plan = this.plans.get(key);
    if (
      !plan ||
      plan.digest !== ref.digest ||
      entryPlanDigest(plan.planId, plan.planRevision, plan.content) !== plan.digest ||
      plan.tenantId !== input.scope.tenantId ||
      plan.workspaceId !== input.scope.workspaceId ||
      plan.content['goal'] !== input.prompt ||
      input.requestKey !== `plan-confirm:${plan.planId}:r${plan.planRevision}`
    )
      return { outcome: 'rejected', reason: 'plan-mismatch' };
    if (plan.confirmedRunId !== null) {
      const run = this.runs.get(plan.confirmedRunId);
      if (
        !run ||
        run.collaborationId !== plan.collaborationId ||
        run.tenantId !== plan.tenantId ||
        run.workspaceId !== plan.workspaceId ||
        run.requestKey !== input.requestKey ||
        (run.principal?.subjectKind ?? null) !== (input.principal?.subjectKind ?? null) ||
        (run.principal?.subjectId ?? null) !== (input.principal?.subjectId ?? null)
      )
        return { outcome: 'rejected', reason: 'plan-owner-mismatch' };
      return {
        outcome: 'admitted',
        plan: structuredClone(plan),
        run: structuredClone(run),
        created: false
      };
    }
    if (
      [...this.plans.values()].some(
        (candidate) =>
          candidate.planId === plan.planId && candidate.planRevision > plan.planRevision
      )
    )
      return { outcome: 'rejected', reason: 'plan-stale' };
    // No await through insertion and receipt: subscribers run after both exist.
    const result = this.insertOuterRun(input);
    if (result.outcome === 'conflict') return { outcome: 'rejected', reason: 'plan-run-conflict' };
    plan.confirmedRunId = result.run.id;
    plan.confirmedAt = input.now;
    return {
      outcome: 'admitted',
      plan: structuredClone(plan),
      run: result.run,
      created: result.outcome === 'created'
    };
  }

  async appendEvents(
    collaborationId: string,
    events: { type: string; payload: Record<string, unknown> }[],
    now: Date
  ): Promise<void> {
    if (!this.collaborations.has(collaborationId))
      throw new Error(`Collaboration missing: ${collaborationId}`);
    for (const event of events) this.emit(collaborationId, event.type, event.payload, now);
  }
}
