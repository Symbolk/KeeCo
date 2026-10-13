import { newEntityId } from '@keeco/ids';
import {
  collaborationWorkCreateSchema,
  collaborationWorkCommandSchema,
  type CollaborationWork,
  type CollaborationWorkCreate,
  type CollaborationWorkCommand
} from '@keeco/contracts';
import type { CollaborationRecord, ParticipantRecord, OuterRunRecord } from './domain.js';
import { entryPlanRequestDigest } from './domain.js';
import type { CollabScope } from './store.js';

/** The authenticated HTTP principal; no actor fields are accepted in command bodies. */
export interface CollaborationWorkActor extends CollabScope {
  userId: string;
}
export class CollaborationWorkError extends Error {
  constructor(
    readonly code:
      | 'work_invalid'
      | 'work_forbidden'
      | 'work_not_found'
      | 'work_conflict'
      | 'work_dependency_pending'
      | 'work_evidence_invalid'
      | 'work_unavailable'
  ) {
    super(code);
  }
}
export interface WorkMutation {
  actor: CollaborationWorkActor;
  collaborationId: string;
  workId: string;
  input: CollaborationWorkCreate | CollaborationWorkCommand;
  kind: 'create' | 'command';
  now: Date;
}
export interface WorkMutationResult {
  duplicate: boolean;
  work: CollaborationWork;
}
export interface CollaborationWorkStore {
  acceptWorkParticipation(
    actor: CollaborationWorkActor,
    collaborationId: string,
    now: Date
  ): Promise<ParticipantRecord>;
  mutateWork(input: WorkMutation): Promise<WorkMutationResult>;
  readWorks(
    actor: CollaborationWorkActor,
    collaborationId: string,
    afterId: string | null,
    limit: number
  ): Promise<CollaborationWork[]>;
}
export interface WorkFacts {
  collaboration: CollaborationRecord | null;
  participants: ParticipantRecord[];
  current: CollaborationWork | null;
  dependencies: CollaborationWork[];
  evidenceRun: OuterRunRecord | null;
}

export function workActor(
  actor: CollaborationWorkActor,
  collaborationId: string,
  collaboration: CollaborationRecord | null,
  participants: ParticipantRecord[],
  allowInvited = false
): ParticipantRecord {
  const member = participants.find(
    (p) =>
      p.collaborationId === collaborationId &&
      p.principalType === 'human' &&
      p.principalId === actor.userId
  );
  if (
    !collaboration ||
    collaboration.id !== collaborationId ||
    collaboration.tenantId !== actor.tenantId ||
    collaboration.workspaceId !== actor.workspaceId ||
    !member ||
    member.collaborationId !== collaborationId ||
    !(member.status === 'active' || (allowInvited && member.status === 'invited'))
  ) {
    throw new CollaborationWorkError('work_forbidden');
  }
  return member;
}

export function workMutationDigest(input: WorkMutation): string {
  return entryPlanRequestDigest({
    kind: input.kind,
    collaborationId: input.collaborationId,
    actor: input.actor,
    ...(input.kind === 'command' ? { workId: input.workId } : {}),
    input: input.input
  });
}
export function workRequestKey(input: WorkMutation): string {
  return JSON.stringify([input.collaborationId, input.actor.userId, input.input.requestKey]);
}
export function workEvent(input: WorkMutation, work: CollaborationWork) {
  return {
    type: `work.${input.kind === 'create' ? 'created' : (input.input as CollaborationWorkCommand).action}`,
    payload: {
      workId: work.id,
      version: work.version,
      actorId: input.actor.userId,
      requestKey: input.input.requestKey,
      work,
      ...(input.kind === 'command' && 'reason' in input.input ? { reason: input.input.reason } : {})
    }
  };
}
const coordinator = (p: ParticipantRecord) =>
  p.participantScope === 'collaboration' && (p.role === 'owner' || p.role === 'coordinator');
const deny = (): never => {
  throw new CollaborationWorkError('work_forbidden');
};
const conflict = (): never => {
  throw new CollaborationWorkError('work_conflict');
};

/** Pure decisions. Store invokes this while membership, command receipt and state are serialized. */
export function decideWork(input: WorkMutation, facts: WorkFacts): CollaborationWork {
  const member = workActor(
    input.actor,
    input.collaborationId,
    facts.collaboration,
    facts.participants
  );
  const eligible = (id: string, reviewer: boolean) => {
    const participant = facts.participants.find(
      (p) =>
        p.id === id &&
        p.collaborationId === input.collaborationId &&
        p.status === 'active' &&
        p.principalType === 'human'
    );
    if (
      !participant ||
      !(
        reviewer ? ['reviewer', 'owner', 'coordinator'] : ['contributor', 'owner', 'coordinator']
      ).includes(participant.role)
    )
      deny();
    if (participant!.membershipVersion === undefined)
      throw new CollaborationWorkError('work_unavailable');
    return participant!;
  };
  const depsComplete = (ids: string[]) => {
    if (
      !ids.every((id) =>
        facts.dependencies.some(
          (w) =>
            w.id === id && w.collaborationId === input.collaborationId && w.status === 'completed'
        )
      )
    )
      throw new CollaborationWorkError('work_dependency_pending');
  };
  const time = input.now.toISOString();
  if (input.kind === 'create') {
    const body = collaborationWorkCreateSchema.parse(input.input);
    if (!coordinator(member)) deny();
    eligible(body.assigneeId, false);
    eligible(body.reviewerId, true);
    if (
      body.assigneeId === body.reviewerId ||
      new Set(body.dependencyIds).size !== body.dependencyIds.length ||
      body.dependencyIds.includes(input.workId)
    )
      throw new CollaborationWorkError('work_invalid');
    if (
      !body.dependencyIds.every((id) =>
        facts.dependencies.some((w) => w.id === id && w.collaborationId === input.collaborationId)
      )
    )
      throw new CollaborationWorkError('work_not_found');
    if (facts.current) conflict();
    return {
      title: body.title,
      objective: body.objective,
      acceptanceCriteria: body.acceptanceCriteria,
      assigneeId: body.assigneeId,
      reviewerId: body.reviewerId,
      assigneeMembershipVersion: eligible(body.assigneeId, false).membershipVersion!,
      reviewerMembershipVersion: eligible(body.reviewerId, true).membershipVersion!,
      dependencyIds: body.dependencyIds,
      id: input.workId,
      collaborationId: input.collaborationId,
      tenantId: input.actor.tenantId,
      workspaceId: input.actor.workspaceId,
      createdBy: member.id,
      status: 'offered',
      version: 1,
      submission: null,
      review: null,
      completedBy: null,
      createdAt: time,
      updatedAt: time
    };
  }
  const command = collaborationWorkCommandSchema.parse(input.input);
  const current = facts.current;
  if (!current || current.collaborationId !== input.collaborationId)
    throw new CollaborationWorkError('work_not_found');
  if (
    current.version !== command.expectedVersion ||
    ['completed', 'cancelled'].includes(current.status)
  )
    conflict();
  const next = structuredClone(current);
  const requireAssignment = (id: string, reviewer: boolean) => {
    const actual = eligible(id, reviewer).membershipVersion;
    const expected = reviewer
      ? current.reviewerMembershipVersion
      : current.assigneeMembershipVersion;
    if (actual !== expected) throw new CollaborationWorkError('work_forbidden');
  };
  next.version++;
  next.updatedAt = time;
  switch (command.action) {
    case 'accept':
      if (member.id !== current.assigneeId) deny();
      requireAssignment(member.id, false);
      if (current.status !== 'offered') conflict();
      depsComplete(current.dependencyIds);
      next.status = 'active';
      break;
    case 'handoff':
      if (!(coordinator(member) || member.id === current.assigneeId)) deny();
      if (!coordinator(member)) requireAssignment(member.id, false);
      if (
        !coordinator(member) &&
        !['offered', 'active', 'changes_requested'].includes(current.status)
      )
        conflict();
      eligible(command.assigneeId, false);
      if (
        (command.assigneeId === current.assigneeId &&
          eligible(command.assigneeId, false).membershipVersion ===
            current.assigneeMembershipVersion) ||
        command.assigneeId === current.reviewerId
      )
        conflict();
      if (command.assigneeId === current.assigneeId && !coordinator(member)) deny();
      next.assigneeId = command.assigneeId;
      next.assigneeMembershipVersion = eligible(command.assigneeId, false).membershipVersion!;
      next.submission = null;
      next.review = null;
      next.status = 'offered';
      break;
    case 'replace_reviewer':
      if (!coordinator(member)) deny();
      eligible(command.reviewerId, true);
      if (
        command.reviewerId === current.assigneeId ||
        (command.reviewerId === current.reviewerId &&
          eligible(command.reviewerId, true).membershipVersion ===
            current.reviewerMembershipVersion)
      )
        conflict();
      next.reviewerId = command.reviewerId;
      next.reviewerMembershipVersion = eligible(command.reviewerId, true).membershipVersion!;
      next.review = null;
      if (current.status === 'approved') next.status = 'submitted';
      break;
    case 'submit': {
      if (member.id !== current.assigneeId) deny();
      requireAssignment(member.id, false);
      requireAssignment(current.reviewerId, true);
      if (!['active', 'changes_requested'].includes(current.status)) conflict();
      depsComplete(current.dependencyIds);
      if (command.evidence) {
        const run = facts.evidenceRun;
        if (
          !run ||
          run.id !== command.evidence.runId ||
          run.version !== command.evidence.version ||
          run.status !== 'succeeded' ||
          run.collaborationId !== input.collaborationId ||
          run.tenantId !== input.actor.tenantId ||
          run.workspaceId !== input.actor.workspaceId
        )
          throw new CollaborationWorkError('work_evidence_invalid');
      }
      next.submission = {
        version: next.version,
        submittedBy: member.id,
        summary: command.summary,
        evidence: command.evidence ?? null,
        submittedAt: time
      };
      next.review = null;
      next.status = 'submitted';
      break;
    }
    case 'review':
      if (member.id !== current.reviewerId || member.id === current.assigneeId) deny();
      requireAssignment(member.id, true);
      requireAssignment(current.assigneeId, false);
      if (
        current.status !== 'submitted' ||
        current.submission?.version !== command.submissionVersion
      )
        conflict();
      next.review = {
        submissionVersion: command.submissionVersion,
        reviewedBy: member.id,
        decision: command.decision,
        reason: command.reason,
        reviewedAt: time
      };
      next.status = command.decision === 'approve' ? 'approved' : 'changes_requested';
      break;
    case 'complete':
      if (
        !coordinator(member) ||
        member.id === current.assigneeId ||
        member.id === current.reviewerId
      )
        deny();
      requireAssignment(current.assigneeId, false);
      requireAssignment(current.reviewerId, true);
      if (
        current.status !== 'approved' ||
        current.review?.decision !== 'approve' ||
        current.review.submissionVersion !== current.submission?.version
      )
        conflict();
      depsComplete(current.dependencyIds);
      next.status = 'completed';
      next.completedBy = member.id;
      break;
    case 'cancel':
      if (!coordinator(member)) deny();
      next.status = 'cancelled';
      break;
  }
  return next;
}

export class CollaborationWorkService {
  private closed = false;
  private readonly jobs = new Set<Promise<unknown>>();
  /**
   * US08: called after an invited participant's acceptance flips to active —
   * the composition root mirrors the join into the collaboration's bound
   * session here (invited participants mirror at acceptance, not at invite).
   */
  private readonly onParticipationAccepted:
    | ((
        actor: CollaborationWorkActor,
        collaborationId: string,
        participant: ParticipantRecord
      ) => Promise<void>)
    | undefined;
  constructor(
    private readonly store: CollaborationWorkStore,
    onParticipationAccepted?: (
      actor: CollaborationWorkActor,
      collaborationId: string,
      participant: ParticipantRecord
    ) => Promise<void>
  ) {
    this.onParticipationAccepted = onParticipationAccepted;
  }
  async close(): Promise<void> {
    this.closed = true;
    await Promise.allSettled([...this.jobs]);
  }
  private assertOpen() {
    if (this.closed) throw new CollaborationWorkError('work_unavailable');
  }
  private async track<T>(operation: () => Promise<T>): Promise<T> {
    this.assertOpen();
    const job = operation();
    this.jobs.add(job);
    try {
      return await job;
    } finally {
      this.jobs.delete(job);
    }
  }
  async create(actor: CollaborationWorkActor, collaborationId: string, body: unknown) {
    this.assertOpen();
    const parsed = collaborationWorkCreateSchema.safeParse(body);
    if (!parsed.success) throw new CollaborationWorkError('work_invalid');
    return this.track(() =>
      this.store.mutateWork({
        actor,
        collaborationId,
        workId: newEntityId(),
        kind: 'create',
        input: parsed.data,
        now: new Date()
      })
    );
  }
  async command(
    actor: CollaborationWorkActor,
    collaborationId: string,
    workId: string,
    body: unknown
  ) {
    this.assertOpen();
    const parsed = collaborationWorkCommandSchema.safeParse(body);
    if (!parsed.success) throw new CollaborationWorkError('work_invalid');
    return this.track(() =>
      this.store.mutateWork({
        actor,
        collaborationId,
        workId,
        kind: 'command',
        input: parsed.data,
        now: new Date()
      })
    );
  }
  async list(
    actor: CollaborationWorkActor,
    collaborationId: string,
    afterId: string | null = null,
    limit = 50
  ) {
    this.assertOpen();
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new CollaborationWorkError('work_invalid');
    return this.track(() => this.store.readWorks(actor, collaborationId, afterId, limit));
  }
  async acceptParticipation(actor: CollaborationWorkActor, collaborationId: string) {
    this.assertOpen();
    const participant = await this.track(() =>
      this.store.acceptWorkParticipation(actor, collaborationId, new Date())
    );
    // US08: acceptance is the moment an invited work participant can first
    // read — the composition root mirrors the join into the bound session
    // here (never before), keeping the minimal-scope rule structural.
    if (participant.status === 'active' && this.onParticipationAccepted) {
      await this.onParticipationAccepted(actor, collaborationId, participant);
    }
    return participant;
  }
}
