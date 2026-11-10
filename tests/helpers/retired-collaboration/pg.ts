import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import { collaborationWorkSchema, type CollaborationWork } from '@keeco/contracts';
import {
  CollaborationWorkError,
  decideWork,
  workActor,
  workEvent,
  workMutationDigest,
  type CollaborationWorkActor,
  type WorkMutation,
  type WorkMutationResult
} from './work.js';
import {
  contextItemsOf,
  contextSnapshot,
  type ContextSourceRow,
  type CollaborationContextSnapshot,
  type CollaborationContextProjection
} from './context.js';
import type {
  CollaborationEventRow,
  CollaborationRecord,
  EntryPlanRecord,
  EntryPlanRef,
  MessageRecord,
  OuterBranch,
  OuterFailureCode,
  OuterRunPrincipal,
  OuterRunRecord,
  OuterRunWaiting,
  OuterStatus,
  ParticipantRecord
} from './domain.js';
import {
  MAIN_THREAD_ID,
  canTransitionOuter,
  isTerminalOuter,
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

interface CollabRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
  kind: CollaborationRecord['kind'];
  purpose: CollaborationRecord['purpose'];
  title: string;
  version: string;
  session_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface ParticipantRow extends QueryResultRow {
  membership_version?: string | number;
  id: string;
  collaboration_id: string;
  principal_type: ParticipantRecord['principalType'];
  principal_id: string;
  role: ParticipantRecord['role'];
  participant_scope: ParticipantRecord['participantScope'];
  status: ParticipantRecord['status'];
  added_by: string;
  reason: string | null;
  created_at: Date;
  updated_at: Date;
}

interface MessageRow extends QueryResultRow {
  id: string;
  collaboration_id: string;
  thread_id: string;
  seq: string | number;
  type: MessageRecord['type'];
  author_type: MessageRecord['authorType'];
  author_id: string;
  reply_to: string | null;
  content: string;
  withdrawn_at: Date | null;
  created_at: Date;
}

interface OuterRunRow extends QueryResultRow {
  runtime_mode: OuterRunRecord['runtimeMode'] | null;
  model_selection: OuterRunRecord['model'] | null;
  context_snapshot: CollaborationContextSnapshot | null;
  id: string;
  collaboration_id: string;
  tenant_id: string;
  workspace_id: string;
  request_key: string;
  request_digest: string;
  principal: OuterRunPrincipal | null;
  approval_mode: OuterRunRecord['approvalMode'] | null;
  status: OuterStatus;
  attempt_count: string | number;
  max_attempts: string | number;
  prompt: string;
  inner_run_id: string | null;
  continuation_run_id: string | null;
  branches: OuterBranch[] | null;
  failure_code: OuterFailureCode | null;
  failure_message: string | null;
  waiting: OuterRunWaiting | null;
  version: string | number;
  created_at: Date;
  updated_at: Date;
}

interface EventRow extends QueryResultRow {
  collaboration_id: string;
  seq: string | number;
  type: string;
  payload: Record<string, unknown>;
  occurred_at: Date;
}

interface EntryPlanRow extends QueryResultRow {
  request_digest: string | null;
  plan_id: string;
  plan_revision: string | number;
  digest: string;
  collaboration_id: string;
  tenant_id: string;
  workspace_id: string;
  request_key: string;
  supersedes: EntryPlanRef | null;
  content: Record<string, unknown>;
  created_at: Date;
  confirmed_run_id: string | null;
  confirmed_at: Date | null;
}

const toEntryPlan = (row: EntryPlanRow): EntryPlanRecord => ({
  ...(row.request_digest ? { requestDigest: row.request_digest } : {}),
  planId: row.plan_id,
  planRevision: Number(row.plan_revision),
  digest: row.digest,
  collaborationId: row.collaboration_id,
  tenantId: row.tenant_id,
  workspaceId: row.workspace_id,
  requestKey: row.request_key,
  supersedes: row.supersedes ?? null,
  content: row.content,
  createdAt: row.created_at,
  confirmedRunId: row.confirmed_run_id,
  confirmedAt: row.confirmed_at
});

const toCollab = (row: CollabRow): CollaborationRecord => ({
  id: row.id,
  tenantId: row.tenant_id,
  workspaceId: row.workspace_id,
  kind: row.kind,
  purpose: row.purpose,
  title: row.title,
  sessionId: row.session_id ?? null,
  version: Number(row.version),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const toParticipant = (row: ParticipantRow): ParticipantRecord => ({
  ...(row.membership_version !== undefined
    ? { membershipVersion: Number(row.membership_version) }
    : {}),
  id: row.id,
  collaborationId: row.collaboration_id,
  principalType: row.principal_type,
  principalId: row.principal_id,
  role: row.role,
  participantScope: row.participant_scope,
  status: row.status,
  addedBy: row.added_by,
  reason: row.reason,
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const toMessage = (row: MessageRow): MessageRecord => ({
  id: row.id,
  collaborationId: row.collaboration_id,
  threadId: row.thread_id,
  seq: Number(row.seq),
  type: row.type,
  authorType: row.author_type,
  authorId: row.author_id,
  replyTo: row.reply_to,
  content: row.content,
  withdrawnAt: row.withdrawn_at,
  createdAt: row.created_at
});

const toOuterRun = (row: OuterRunRow): OuterRunRecord => ({
  ...(row.runtime_mode ? { runtimeMode: row.runtime_mode } : {}),
  ...(row.context_snapshot?.officeReviews?.length
    ? { officeReviews: row.context_snapshot.officeReviews }
    : {}),
  ...(row.context_snapshot
    ? {
        context: { kind: 'collaboration' as const, id: row.id, digest: row.context_snapshot.digest }
      }
    : {}),
  id: row.id,
  collaborationId: row.collaboration_id,
  tenantId: row.tenant_id,
  workspaceId: row.workspace_id,
  requestKey: row.request_key,
  requestDigest: row.request_digest,
  principal: row.principal ?? null,
  ...(row.model_selection ? { model: row.model_selection } : {}),
  ...(row.approval_mode ? { approvalMode: row.approval_mode } : {}),
  status: row.status,
  attemptCount: Number(row.attempt_count),
  maxAttempts: Number(row.max_attempts),
  prompt: row.prompt,
  innerRunId: row.inner_run_id,
  continuationRunId: row.continuation_run_id,
  branches: row.branches ?? null,
  failure:
    row.failure_code && row.failure_message
      ? { code: row.failure_code, message: row.failure_message }
      : null,
  waiting: row.waiting ?? null,
  version: Number(row.version),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const toEvent = (row: EventRow): CollaborationEventRow => ({
  collaborationId: row.collaboration_id,
  seq: Number(row.seq),
  type: row.type,
  occurredAt: row.occurred_at,
  payload: row.payload
});

/**
 * PostgreSQL collaboration store. Every mutation runs in one transaction that
 * also appends its events, so replay never observes a state change without
 * its event. Row-level locking (SELECT … FOR UPDATE) serializes concurrent
 * updates of the same outer run.
 */
export class PgCollaborationStore implements CollaborationStore {
  private async workMembers(
    client: PoolClient,
    actor: CollaborationWorkActor,
    collaborationId: string,
    allowInvited = false
  ) {
    const collab = await client.query<CollabRow>('SELECT * FROM collaborations WHERE id = $1', [
      collaborationId
    ]);
    const members = await client.query<ParticipantRow>(
      'SELECT * FROM collaboration_participants WHERE collaboration_id = $1 ORDER BY id FOR SHARE',
      [collaborationId]
    );
    const collaboration = collab.rows[0] ? toCollab(collab.rows[0]) : null;
    const participants = members.rows.map(toParticipant);
    const member = workActor(actor, collaborationId, collaboration, participants, allowInvited);
    return { collaboration, participants, member };
  }

  async acceptWorkParticipation(
    actor: CollaborationWorkActor,
    collaborationId: string,
    now: Date
  ): Promise<ParticipantRecord> {
    return this.transaction(async (client) => {
      // Serialize invitations for this workflow before taking shared membership locks.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-work:' || $1, 0))",
        [collaborationId]
      );
      const { member } = await this.workMembers(client, actor, collaborationId, true);
      if (member.status === 'invited') {
        const updated = await client.query<ParticipantRow>(
          "UPDATE collaboration_participants SET status = 'active', updated_at = $2 WHERE id = $1 RETURNING *",
          [member.id, now]
        );
        await this.emit(
          client,
          collaborationId,
          'participant.accepted',
          { participantId: member.id, principalId: actor.userId },
          now
        );
        return toParticipant(updated.rows[0]!);
      }
      return member;
    });
  }

  async readWorks(
    actor: CollaborationWorkActor,
    collaborationId: string,
    afterId: string | null,
    limit: number
  ): Promise<CollaborationWork[]> {
    return this.transaction(async (client) => {
      await this.workMembers(client, actor, collaborationId);
      const rows = await client.query<{ record: unknown }>(
        'SELECT record FROM collaboration_work WHERE collaboration_id = $1 AND ($2::text IS NULL OR id > $2) ORDER BY id LIMIT $3',
        [collaborationId, afterId, limit]
      );
      return rows.rows.map((row) => collaborationWorkSchema.parse(row.record));
    });
  }

  async mutateWork(input: WorkMutation): Promise<WorkMutationResult> {
    return this.transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-work:' || $1, 0))",
        [input.collaborationId]
      );
      const facts = await this.workMembers(client, input.actor, input.collaborationId);
      const digest = workMutationDigest(input);
      const prior = await client.query<{ digest: string; result: unknown }>(
        'SELECT digest, result FROM collaboration_work_receipts WHERE collaboration_id = $1 AND actor_id = $2 AND request_key = $3',
        [input.collaborationId, input.actor.userId, input.input.requestKey]
      );
      if (prior.rows[0]) {
        if (prior.rows[0].digest !== digest) throw new CollaborationWorkError('work_conflict');
        return { duplicate: true, work: collaborationWorkSchema.parse(prior.rows[0].result) };
      }
      const row = await client.query<{ record: unknown }>(
        'SELECT record FROM collaboration_work WHERE id = $1 AND collaboration_id = $2',
        [input.workId, input.collaborationId]
      );
      const current = row.rows[0] ? collaborationWorkSchema.parse(row.rows[0].record) : null;
      const ids =
        'dependencyIds' in input.input ? input.input.dependencyIds : (current?.dependencyIds ?? []);
      const deps = await client.query<{ record: unknown }>(
        'SELECT record FROM collaboration_work WHERE collaboration_id = $1 AND id = ANY($2::text[])',
        [input.collaborationId, ids]
      );
      const evidence = 'evidence' in input.input ? input.input.evidence : undefined;
      const runs = evidence
        ? await client.query<OuterRunRow>(
            'SELECT * FROM collaboration_runs WHERE id = $1 AND collaboration_id = $2 FOR SHARE',
            [evidence.runId, input.collaborationId]
          )
        : null;
      const work = decideWork(input, {
        ...facts,
        current,
        dependencies: deps.rows.map((r) => collaborationWorkSchema.parse(r.record)),
        evidenceRun: runs?.rows[0] ? toOuterRun(runs.rows[0]) : null
      });
      if (input.kind === 'create') {
        await client.query(
          'INSERT INTO collaboration_work(id, collaboration_id, record) VALUES ($1, $2, $3::jsonb)',
          [work.id, input.collaborationId, JSON.stringify(work)]
        );
      } else {
        await client.query(
          'UPDATE collaboration_work SET record = $3::jsonb WHERE id = $1 AND collaboration_id = $2',
          [work.id, input.collaborationId, JSON.stringify(work)]
        );
      }
      await client.query(
        'INSERT INTO collaboration_work_receipts(collaboration_id, actor_id, request_key, digest, work_id, result) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
        [
          input.collaborationId,
          input.actor.userId,
          input.input.requestKey,
          digest,
          work.id,
          JSON.stringify(work)
        ]
      );
      const event = workEvent(input, work);
      await this.emit(client, input.collaborationId, event.type, event.payload, input.now);
      return { duplicate: false, work };
    });
  }

  constructor(
    private readonly pool: Pool,
    options: { pollIntervalMs?: number } = {}
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
  }

  private pollIntervalMs: number;
  private readonly wakers = new Map<string, Set<() => void>>();
  private listenClient: PoolClient | null = null;
  private listenStarting: Promise<void> | null = null;

  private async transaction<T>(work: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      try {
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    } finally {
      client.release();
    }
  }

  private async emit(
    client: PoolClient,
    collaborationId: string,
    type: string,
    payload: Record<string, unknown>,
    now: Date
  ): Promise<void> {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1, 0))",
      [collaborationId]
    );
    await client.query(
      `INSERT INTO collaboration_events (collaboration_id, seq, type, payload, occurred_at)
       VALUES ($1, (SELECT COALESCE(MAX(seq), 0) + 1 FROM collaboration_events WHERE collaboration_id = $1), $2, $3::jsonb, $4)`,
      [collaborationId, type, JSON.stringify(payload), now]
    );
  }

  private async nextThreadSeq(
    client: PoolClient,
    collaborationId: string,
    threadId: string
  ): Promise<number> {
    const result = await client.query<{ seq: string }>(
      'SELECT seq FROM collaboration_messages WHERE collaboration_id = $1 AND thread_id = $2 ORDER BY seq DESC LIMIT 1',
      [collaborationId, threadId]
    );
    return result.rows[0] ? Number(result.rows[0].seq) + 1 : 1;
  }

  private async insertCollaboration(
    client: PoolClient,
    input: CreateCollaborationInput
  ): Promise<CollaborationRecord> {
    const inserted = await client.query<CollabRow>(
      `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, session_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8) RETURNING *`,
      [
        input.collaborationId,
        input.tenantId,
        input.workspaceId,
        input.kind,
        input.purpose,
        input.title,
        input.sessionId ?? null,
        input.now
      ]
    );
    const owner = await client.query<CollabRow>(
      `INSERT INTO collaboration_participants
           (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, reason, created_at, updated_at)
         VALUES ($1, $2, 'human', $3, 'owner', 'collaboration', 'active', $3, NULL, $4, $4) RETURNING *`,
      [newEntityId(), input.collaborationId, input.ownerId, input.now]
    );
    await this.emit(
      client,
      input.collaborationId,
      'collaboration.created',
      { collaborationId: input.collaborationId, kind: input.kind, ownerId: input.ownerId },
      input.now
    );
    await this.emit(
      client,
      input.collaborationId,
      'participant.added',
      {
        participantId: owner.rows[0]!.id,
        principalId: input.ownerId,
        role: 'owner',
        status: 'active'
      },
      input.now
    );
    return toCollab(inserted.rows[0]!);
  }

  async createCollaboration(input: CreateCollaborationInput): Promise<CollaborationRecord> {
    return this.transaction((client) => this.insertCollaboration(client, input));
  }

  async bindSession(input: {
    collaborationId: string;
    sessionId: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<BindSessionResult> {
    return this.transaction(async (client) => {
      // Row lock orders concurrent binds of the same collaboration; the
      // NULL check below is the actual one-way gate.
      const current = await client.query<CollabRow>(
        'SELECT * FROM collaborations WHERE id = $1 FOR UPDATE',
        [input.collaborationId]
      );
      const row = current.rows[0];
      if (!row) return { outcome: 'not_found' } as const;
      if (row.session_id === input.sessionId)
        return { outcome: 'already_bound', record: toCollab(row) } as const;
      if (row.session_id !== null)
        return { outcome: 'bound_elsewhere', record: toCollab(row) } as const;
      const updated = await client.query<CollabRow>(
        'UPDATE collaborations SET session_id = $2, updated_at = $3 WHERE id = $1 RETURNING *',
        [input.collaborationId, input.sessionId, input.now]
      );
      await this.emit(
        client,
        input.collaborationId,
        'collaboration.session_bound',
        { sessionId: input.sessionId, actorType: input.actorType, actorId: input.actorId },
        input.now
      );
      return { outcome: 'bound', record: toCollab(updated.rows[0]!) } as const;
    });
  }

  async claimImplicitCollaboration(
    input: CreateCollaborationInput,
    requestDigest: string,
    legacyId: string
  ): Promise<{ record: CollaborationRecord; created: boolean }> {
    return this.transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-initial:' || $1, 0))",
        [requestDigest]
      );
      const bound = await client.query<{
        collaboration_id: string;
        tenant_id: string;
        workspace_id: string;
        owner_id: string;
      }>(
        'SELECT collaboration_id,tenant_id,workspace_id,owner_id FROM collaboration_initial_requests WHERE request_digest=$1',
        [requestDigest]
      );
      if (
        bound.rows[0] &&
        (bound.rows[0].tenant_id !== input.tenantId ||
          bound.rows[0].workspace_id !== input.workspaceId ||
          bound.rows[0].owner_id !== input.ownerId)
      )
        throw new Error('Implicit collaboration request scope conflict');
      const existingId = bound.rows[0]?.collaboration_id ?? legacyId;
      const existing = await client.query<CollabRow>('SELECT * FROM collaborations WHERE id=$1', [
        existingId
      ]);
      const row = existing.rows[0];
      if (row && (row.tenant_id !== input.tenantId || row.workspace_id !== input.workspaceId))
        throw new Error('Implicit collaboration scope conflict');
      const record = row ? toCollab(row) : await this.insertCollaboration(client, input);
      if (!bound.rows[0])
        await client.query(
          `INSERT INTO collaboration_initial_requests
             (request_digest, collaboration_id, tenant_id, workspace_id, owner_id, created_at)
           VALUES ($1,$2,$3,$4,$5,$6)`,
          [requestDigest, record.id, input.tenantId, input.workspaceId, input.ownerId, input.now]
        );
      return { record, created: !row };
    });
  }

  async getCollaboration(collaborationId: string): Promise<CollaborationRecord | null> {
    const result = await this.pool.query<CollabRow>('SELECT * FROM collaborations WHERE id = $1', [
      collaborationId
    ]);
    return result.rows[0] ? toCollab(result.rows[0]) : null;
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
    return this.transaction(async (client) => {
      // Serialize metadata updates without blocking FK key-share checks from
      // message/run/projection transactions already holding the event lock.
      const current = await client.query<CollabRow>(
        'SELECT * FROM collaborations WHERE id = $1 FOR NO KEY UPDATE',
        [input.collaborationId]
      );
      if (!current.rows[0]) return { outcome: 'not-found' };
      const before = toCollab(current.rows[0]);
      const staleVersion = before.version !== input.expectedVersion;
      const staleTitle = input.expectedTitle !== undefined && before.title !== input.expectedTitle;
      if (staleVersion || staleTitle) return { outcome: 'version-mismatch', record: before };
      // Version guard inside the UPDATE as well: the counter bumps only while
      // the stored version still matches, so concurrent writers outside this
      // transaction cannot clobber the rename.
      const updated = await client.query<CollabRow>(
        `UPDATE collaborations
           SET title = $2, version = version + 1, updated_at = $3
         WHERE id = $1 AND version = $4
         RETURNING *`,
        [input.collaborationId, input.title, input.now, input.expectedVersion]
      );
      if (!updated.rows[0]) return { outcome: 'version-mismatch', record: before };
      const record = toCollab(updated.rows[0]);
      const payload = {
        collaborationId: input.collaborationId,
        name: record.title,
        previousName: before.title,
        actor: { type: input.actorType, id: input.actorId }
      };
      await this.emit(client, input.collaborationId, 'collaboration.renamed', payload, input.now);
      const seq = await client.query<{ seq: string }>(
        'SELECT seq FROM collaboration_events WHERE collaboration_id = $1 ORDER BY seq DESC LIMIT 1',
        [input.collaborationId]
      );
      const event: CollaborationEventRow = {
        collaborationId: input.collaborationId,
        seq: Number(seq.rows[0]!.seq),
        type: 'collaboration.renamed',
        occurredAt: input.now,
        payload
      };
      return { outcome: 'renamed', record, event };
    });
  }

  async listCollaborations(
    scope: CollabScope,
    options: { limit: number; afterCreatedAt?: Date; afterId?: string; memberId?: string }
  ): Promise<CollaborationRecord[]> {
    const values: unknown[] = [scope.tenantId, scope.workspaceId, options.limit];
    let clause = '';
    if (options.afterCreatedAt) {
      values.push(options.afterCreatedAt);
      const cursor = options.afterId
        ? `AND (created_at, id) > ($4::timestamptz, $5)`
        : `AND created_at > $4::timestamptz`;
      if (options.afterId) values.push(options.afterId);
      clause = cursor;
    }
    if (options.memberId) {
      values.push(options.memberId);
      clause += ` AND EXISTS (SELECT 1 FROM collaboration_participants p WHERE p.collaboration_id = collaborations.id AND p.principal_type = 'human' AND p.principal_id = $${values.length} AND p.status = 'active')`;
    }
    // Session unification (U1): plain-form sessions (the assistant runtime
    // inside collaboration mode) exist as kind='conversation' rows. They list
    // through the session surface only — the legacy collaboration list never
    // shows them (its UI cannot render the plain form).
    const result = await this.pool.query<CollabRow>(
      `SELECT * FROM collaborations
        WHERE tenant_id = $1 AND workspace_id = $2 AND kind <> 'conversation' ${clause}
       ORDER BY created_at, id LIMIT $3`,
      values
    );
    return result.rows.map(toCollab);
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
    return this.transaction(async (client) => {
      const collaboration = await client.query<CollabRow>(
        'SELECT * FROM collaborations WHERE id = $1 FOR NO KEY UPDATE',
        [input.collaborationId]
      );
      if (!collaboration.rows[0]) return { outcome: 'rejected', reason: 'collaboration-missing' };
      const existing = await client.query<ParticipantRow>(
        `SELECT * FROM collaboration_participants
         WHERE collaboration_id = $1 AND principal_type = $2 AND principal_id = $3 FOR UPDATE`,
        [input.collaborationId, input.principalType, input.principalId]
      );
      const status = participantStatusOnAdd(input.actorType);
      if (existing.rows[0]) {
        const row = existing.rows[0];
        if (row.status !== 'removed')
          return { outcome: 'duplicate', participant: toParticipant(row) };
        const reactivated = await client.query<ParticipantRow>(
          `UPDATE collaboration_participants
             SET status = $3, role = $4, participant_scope = $5, updated_at = $6
           WHERE id = $1 AND collaboration_id = $2 RETURNING *`,
          [row.id, input.collaborationId, status, input.role, input.participantScope, input.now]
        );
        await this.emit(
          client,
          input.collaborationId,
          'participant.readded',
          { participantId: row.id, principalId: input.principalId, status },
          input.now
        );
        return { outcome: 'added', participant: toParticipant(reactivated.rows[0]!) };
      }
      const inserted = await client.query<ParticipantRow>(
        `INSERT INTO collaboration_participants
           (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, reason, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10) RETURNING *`,
        [
          input.participantId,
          input.collaborationId,
          input.principalType,
          input.principalId,
          input.role,
          input.participantScope,
          status,
          input.actorId,
          input.reason ?? null,
          input.now
        ]
      );
      const participant = toParticipant(inserted.rows[0]!);
      await this.emit(
        client,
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
        const seq = await this.nextThreadSeq(client, input.collaborationId, MAIN_THREAD_ID);
        const notice = await client.query<MessageRow>(
          `INSERT INTO collaboration_messages
             (id, collaboration_id, thread_id, seq, type, author_type, author_id, reply_to, content, created_at)
           VALUES ($1, $2, $3, $4, 'system_notice', 'human', $5, NULL, $6, $7) RETURNING *`,
          [
            newEntityId(),
            input.collaborationId,
            MAIN_THREAD_ID,
            seq,
            input.actorId,
            `Invitation sent to ${participant.principalId} as ${participant.role}.`,
            input.now
          ]
        );
        await this.emit(
          client,
          input.collaborationId,
          'message.posted',
          {
            messageId: notice.rows[0]!.id,
            threadId: MAIN_THREAD_ID,
            seq,
            type: 'system_notice'
          },
          input.now
        );
      }
      return { outcome: 'added', participant };
    });
  }

  async removeParticipant(input: {
    collaborationId: string;
    principalType: 'human' | 'agent' | 'service';
    principalId: string;
    actorType: 'human' | 'agent' | 'service';
    actorId: string;
    now: Date;
  }): Promise<ParticipantRecord | null> {
    return this.transaction(async (client) => {
      const result = await client.query<ParticipantRow>(
        `UPDATE collaboration_participants
         SET status = 'removed', updated_at = $4
         WHERE collaboration_id = $1 AND principal_type = $2 AND principal_id = $3
           AND status <> 'removed'
         RETURNING *`,
        [input.collaborationId, input.principalType, input.principalId, input.now]
      );
      const row = result.rows[0];
      if (!row) return null;
      await this.emit(
        client,
        input.collaborationId,
        'participant.removed',
        {
          principalType: input.principalType,
          principalId: input.principalId,
          removedBy: { type: input.actorType, id: input.actorId }
        },
        input.now
      );
      return toParticipant(row);
    });
  }

  async listParticipants(collaborationId: string): Promise<ParticipantRecord[]> {
    const result = await this.pool.query<ParticipantRow>(
      'SELECT * FROM collaboration_participants WHERE collaboration_id = $1 ORDER BY created_at, id',
      [collaborationId]
    );
    return result.rows.map(toParticipant);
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
    return this.transaction(async (client) => {
      // Allocate the public message sequence under the same lock as its event
      // and context snapshots; concurrent writers must not choose the same seq.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1, 0))",
        [input.collaborationId]
      );
      const collaboration = await client.query('SELECT id FROM collaborations WHERE id = $1', [
        input.collaborationId
      ]);
      if (!collaboration.rows[0]) return { outcome: 'rejected', reason: 'collaboration-missing' };
      const seq = await this.nextThreadSeq(client, input.collaborationId, input.threadId);
      const inserted = await client.query<MessageRow>(
        `INSERT INTO collaboration_messages
           (id, collaboration_id, thread_id, seq, type, author_type, author_id, reply_to, content, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
        [
          input.messageId,
          input.collaborationId,
          input.threadId,
          seq,
          input.type,
          input.authorType,
          input.authorId,
          input.replyTo,
          input.content,
          input.now
        ]
      );
      await this.emit(
        client,
        input.collaborationId,
        'message.posted',
        { messageId: input.messageId, threadId: input.threadId, seq, type: input.type },
        input.now
      );
      return { outcome: 'posted', message: toMessage(inserted.rows[0]!) };
    });
  }

  async withdrawMessage(
    collaborationId: string,
    messageId: string,
    now: Date
  ): Promise<MessageRecord | null> {
    return this.transaction(async (client) => {
      const updated = await client.query<MessageRow>(
        `UPDATE collaboration_messages SET withdrawn_at = $3
         WHERE collaboration_id = $1 AND id = $2 AND withdrawn_at IS NULL RETURNING *`,
        [collaborationId, messageId, now]
      );
      if (!updated.rows[0]) {
        const existing = await this.pool.query<MessageRow>(
          'SELECT * FROM collaboration_messages WHERE collaboration_id = $1 AND id = $2',
          [collaborationId, messageId]
        );
        return existing.rows[0] ? toMessage(existing.rows[0]) : null;
      }
      const row = updated.rows[0];
      await this.emit(
        client,
        collaborationId,
        'message.withdrawn',
        { messageId, threadId: row.thread_id, seq: Number(row.seq) },
        now
      );
      return toMessage(row);
    });
  }

  async listMessages(
    collaborationId: string,
    options: { limit: number; afterSeq?: number }
  ): Promise<MessageRecord[]> {
    const values: unknown[] = [collaborationId, options.limit];
    let clause = '';
    if (options.afterSeq) {
      values.push(options.afterSeq);
      clause = 'AND seq > $3';
    }
    const result = await this.pool.query<MessageRow>(
      `SELECT * FROM collaboration_messages WHERE collaboration_id = $1 ${clause}
       ORDER BY seq LIMIT $2`,
      values
    );
    return result.rows.map(toMessage);
  }

  async createOuterRun(input: CreateOuterRunInput): Promise<CreateOuterRunResult> {
    return this.transaction((client) => this.insertOuterRun(client, input));
  }

  private async insertOuterRun(
    client: PoolClient,
    input: CreateOuterRunInput
  ): Promise<CreateOuterRunResult> {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1, 0))",
      [input.collaborationId]
    );
    const existing = await client.query<OuterRunRow>(
      `SELECT * FROM collaboration_runs
         WHERE tenant_id = $1 AND workspace_id = $2 AND collaboration_id = $3
           AND request_key = $4`,
      [input.scope.tenantId, input.scope.workspaceId, input.collaborationId, input.requestKey]
    );
    if (existing.rows[0]) {
      const row = existing.rows[0];
      return {
        outcome: row.request_digest === input.requestDigest ? 'duplicate' : 'conflict',
        run: toOuterRun(row)
      };
    }
    const snapshot = input.captureContext
      ? contextSnapshot(
          input.contextPolicy === 'isolated'
            ? []
            : await this.contextItems(client, input.collaborationId),
          input.contextPolicy,
          input.officeReviews
        )
      : null;
    const inserted = await client.query<OuterRunRow>(
      `INSERT INTO collaboration_runs
           (id, collaboration_id, tenant_id, workspace_id, request_key, request_digest, principal,
            status, attempt_count, max_attempts, prompt, version, created_at, updated_at, branches, approval_mode, context_snapshot, model_selection, runtime_mode)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb,
                 'received', 0, $8, $9, 0, $10, $10, $11::jsonb, $12, $13::jsonb, $14::jsonb, $15::jsonb) RETURNING *`,
      [
        input.runId,
        input.collaborationId,
        input.scope.tenantId,
        input.scope.workspaceId,
        input.requestKey,
        input.requestDigest,
        input.principal ? JSON.stringify(input.principal) : null,
        input.maxAttempts,
        input.prompt,
        input.now,
        input.branches ? JSON.stringify(input.branches) : null,
        input.approvalMode ?? null,
        snapshot ? JSON.stringify(snapshot) : null,
        input.model ? JSON.stringify(input.model) : null,
        input.runtimeMode ? JSON.stringify(input.runtimeMode) : null
      ]
    );
    await this.emit(
      client,
      input.collaborationId,
      'run.received',
      { runId: input.runId, requestKey: input.requestKey, prompt: input.prompt },
      input.now
    );
    return { outcome: 'created', run: toOuterRun(inserted.rows[0]!) };
  }

  async getOuterRun(runId: string): Promise<OuterRunRecord | null> {
    const result = await this.pool.query<OuterRunRow>(
      'SELECT * FROM collaboration_runs WHERE id = $1',
      [runId]
    );
    return result.rows[0] ? toOuterRun(result.rows[0]) : null;
  }

  async getOuterRunByRequestKey(scope: CollabScope, collaborationId: string, requestKey: string) {
    const result = await this.pool.query<OuterRunRow>(
      'SELECT * FROM collaboration_runs WHERE tenant_id=$1 AND workspace_id=$2 AND collaboration_id=$3 AND request_key=$4',
      [scope.tenantId, scope.workspaceId, collaborationId, requestKey]
    );
    return result.rows[0] ? toOuterRun(result.rows[0]) : null;
  }

  private async contextItems(client: Pool | PoolClient, collaborationId: string) {
    const result = await client.query<ContextSourceRow>(
      `SELECT e.seq, e.type, e.payload, CASE WHEN m.withdrawn_at IS NULL THEN m.content ELSE NULL END AS message_content,
         m.author_type, r.prompt FROM collaboration_events e
       LEFT JOIN collaboration_messages m ON m.id=e.payload->>'messageId' AND m.collaboration_id=e.collaboration_id
       LEFT JOIN collaboration_runs r ON r.id=e.payload->>'runId' AND r.collaboration_id=e.collaboration_id
       WHERE e.collaboration_id=$1 AND e.type IN ('message.posted','run.received','run.succeeded','run.partial')
       ORDER BY e.seq LIMIT 10001`,
      [collaborationId]
    );
    return contextItemsOf(result.rows);
  }
  async readContextItems(collaborationId: string) {
    return this.contextItems(this.pool, collaborationId);
  }
  async getRunContext(runId: string) {
    const result = await this.pool.query<{ context_snapshot: CollaborationContextSnapshot | null }>(
      'SELECT context_snapshot FROM collaboration_runs WHERE id=$1',
      [runId]
    );
    return result.rows[0]?.context_snapshot ?? null;
  }
  async getContextProjection(collaborationId: string) {
    const result = await this.pool.query<{ projection: CollaborationContextProjection }>(
      'SELECT projection FROM collaboration_context_projections WHERE collaboration_id=$1',
      [collaborationId]
    );
    return result.rows[0]?.projection ?? null;
  }
  async saveContextProjection(projection: CollaborationContextProjection) {
    return this.transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1, 0))",
        [projection.collaborationId]
      );
      if (
        contextSnapshot(await this.contextItems(client, projection.collaborationId)).digest !==
        projection.sourceDigest
      )
        throw new Error('context_source_changed');
      const found = await client.query<{ projection: CollaborationContextProjection }>(
        'SELECT projection FROM collaboration_context_projections WHERE collaboration_id=$1',
        [projection.collaborationId]
      );
      if (found.rows[0]?.projection.sourceDigest === projection.sourceDigest)
        return { projection: found.rows[0].projection, created: false };
      await client.query(
        `INSERT INTO collaboration_context_projections (collaboration_id, projection) VALUES ($1,$2::jsonb)
        ON CONFLICT (collaboration_id) DO UPDATE SET projection=EXCLUDED.projection`,
        [projection.collaborationId, JSON.stringify(projection)]
      );
      if (projection.dropped.conversationTurns + projection.dropped.observations > 0)
        for (const stage of ['started', 'completed'])
          await this.emit(
            client,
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
      return { projection, created: true };
    });
  }

  async getApprovalInteraction(
    runId: string,
    interactionId: string
  ): Promise<OuterRunWaiting | null> {
    const result = await this.pool.query<{ waiting: OuterRunWaiting }>(
      `SELECT payload->'waiting' AS waiting FROM collaboration_events
       WHERE type = 'run.waiting_approval' AND payload->>'runId' = $1
         AND payload->'waiting'->>'interactionId' = $2 LIMIT 1`,
      [runId, interactionId]
    );
    return result.rows[0]?.waiting ?? null;
  }

  async listOuterRuns(options: {
    statuses?: OuterStatus[];
    collaborationId?: string;
    newestFirst?: boolean;
    limit: number;
  }): Promise<OuterRunRecord[]> {
    const values: unknown[] = [options.limit];
    const clauses: string[] = [];
    if (options.statuses?.length) {
      values.push(options.statuses);
      clauses.push(`status = ANY($${values.length})`);
    }
    if (options.collaborationId) {
      values.push(options.collaborationId);
      clauses.push(`collaboration_id = $${values.length}`);
    }
    const direction = options.newestFirst ? 'DESC' : 'ASC';
    const result = await this.pool.query<OuterRunRow>(
      `SELECT * FROM collaboration_runs ${clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''}
       ORDER BY created_at ${direction}, id ${direction} LIMIT $1`,
      values
    );
    return result.rows.map(toOuterRun);
  }

  async updateOuterRun(
    runId: string,
    expectedVersion: number,
    patch: OuterPatch,
    now: Date
  ): Promise<OuterRunRecord | null> {
    return this.transaction(async (client) => {
      const current = await client.query<OuterRunRow>(
        'SELECT * FROM collaboration_runs WHERE id = $1 FOR UPDATE',
        [runId]
      );
      const row = current.rows[0];
      if (!row || Number(row.version) !== expectedVersion) return null;
      const from = row.status;
      const to = patch.status ?? from;
      if (patch.status) {
        // The transition table alone decides: it encodes the retry rebirth
        // edges (partial/failed/cancelled → received) that reopen a run.
        if (from !== to && !canTransitionOuter(from, to))
          throw new Error(`Illegal outer run transition ${from} -> ${to}`);
      } else if (isTerminalOuter(from)) {
        // Terminal runs reject status-less mutations (settled facts).
        throw new Error(`Outer run is terminal: ${from}`);
      }
      // Only the columns the patch names are touched: absent fields keep
      // their stored values, explicit nulls clear them.
      const sets: string[] = ['version = version + 1', 'updated_at = $1'];
      const values: unknown[] = [now];
      const add = <T>(value: T | undefined, sql: (placeholder: string) => string): void => {
        if (value === undefined) return;
        values.push(value);
        sets.push(sql(`$${values.length}`));
      };
      values.push(to);
      sets.push(`status = $${values.length}`);
      add(patch.innerRunId, (p) => `inner_run_id = ${p}`);
      add(patch.continuationRunId, (p) => `continuation_run_id = ${p}`);
      add(patch.prompt, (p) => `prompt = ${p}`);
      if (patch.branches !== undefined) {
        values.push(patch.branches ? JSON.stringify(patch.branches) : null);
        sets.push(`branches = $${values.length}::jsonb`);
      }
      if (patch.failure !== undefined) {
        values.push(patch.failure ? patch.failure.code : null);
        sets.push(`failure_code = $${values.length}`);
        values.push(patch.failure ? patch.failure.message : null);
        sets.push(`failure_message = $${values.length}`);
      }
      if (patch.waiting !== undefined) {
        values.push(patch.waiting ? JSON.stringify(patch.waiting) : null);
        sets.push(`waiting = $${values.length}::jsonb`);
      }
      add(patch.attemptCount, (p) => `attempt_count = ${p}`);
      values.push(runId, expectedVersion);
      const idParam = `$${values.length - 1}`;
      const versionParam = `$${values.length}`;
      const updated = await client.query<OuterRunRow>(
        `UPDATE collaboration_runs SET ${sets.join(', ')} WHERE id = ${idParam} AND version = ${versionParam} RETURNING *`,
        values
      );
      if (!updated.rows[0]) return null;
      if (patch.event)
        await this.emit(client, row.collaboration_id, patch.event.type, patch.event.payload, now);
      return toOuterRun(updated.rows[0]!);
    });
  }

  async listEvents(collaborationId: string, afterSeq: number, limit: number): Promise<EventsPage> {
    const page = await this.pool.query<EventRow>(
      `SELECT * FROM collaboration_events WHERE collaboration_id = $1 AND seq > $2
       ORDER BY seq LIMIT $3`,
      [collaborationId, afterSeq, limit]
    );
    const head = await this.pool.query<{ head: string }>(
      'SELECT COALESCE(MAX(seq), 0) AS head FROM collaboration_events WHERE collaboration_id = $1',
      [collaborationId]
    );
    const events = page.rows.map(toEvent);
    return {
      events,
      cursor: events.length ? events[events.length - 1]!.seq : afterSeq,
      head: Number(head.rows[0]!.head)
    };
  }

  subscribeEvents(
    collaborationId: string,
    afterSeq: number,
    listener: (events: CollaborationEventRow[]) => void
  ): () => void {
    let cursor = afterSeq;
    let closed = false;
    let polling = false;
    let pending = false;
    const poll = (): void => {
      if (closed) return;
      if (polling) {
        pending = true;
        return;
      }
      polling = true;
      void (async () => {
        try {
          do {
            pending = false;
            // Drain at most a bounded burst of full pages per wake; the rest
            // follows on the next tick, preserving order via the cursor.
            for (let round = 0; round < 10; round += 1) {
              const page = await this.listEvents(collaborationId, cursor, 100);
              if (closed) return;
              if (!page.events.length) break;
              cursor = page.cursor;
              listener(page.events);
              if (page.events.length < 100) break;
            }
          } while (pending && !closed);
        } catch {
          // Transient database errors are retried on the next tick.
        } finally {
          polling = false;
        }
      })();
    };
    const timer = setInterval(poll, this.pollIntervalMs);
    timer.unref();
    const wakers = this.wakers.get(collaborationId) ?? new Set<() => void>();
    wakers.add(poll);
    this.wakers.set(collaborationId, wakers);
    void this.ensureListen();
    return () => {
      closed = true;
      clearInterval(timer);
      wakers.delete(poll);
      if (wakers.size === 0) this.wakers.delete(collaborationId);
      void this.maybeStopListen();
    };
  }

  /** Same-process appends and cross-process NOTIFY both land here. */
  private wake(collaborationId: string): void {
    const wakers = this.wakers.get(collaborationId);
    if (!wakers) return;
    for (const wake of [...wakers]) wake();
  }

  private async ensureListen(): Promise<void> {
    if (this.listenClient || this.wakers.size === 0) return;
    // LISTEN holds a client for the lifetime of the subscription. A one-client
    // pool must keep that client available for replay and the polling fallback.
    if ((this.pool.options.max ?? 10) <= 1) return;
    if (this.listenStarting) return this.listenStarting;
    this.listenStarting = (async () => {
      let client: PoolClient;
      try {
        client = await this.pool.connect();
      } catch {
        return;
      }
      const drop = (): void => {
        if (this.listenClient !== client) return;
        this.listenClient = null;
        client.removeAllListeners('notification');
        client.removeAllListeners('error');
        client.release();
      };
      client.on('notification', (message) => {
        if (message.channel === 'collaboration_events' && message.payload)
          this.wake(message.payload);
      });
      client.on('error', () => drop());
      try {
        await client.query('LISTEN collaboration_events');
        if (this.wakers.size === 0) {
          client.release();
          return;
        }
        this.listenClient = client;
      } catch {
        client.release();
      }
    })().finally(() => {
      this.listenStarting = null;
    });
    return this.listenStarting;
  }

  private async maybeStopListen(): Promise<void> {
    if (this.wakers.size > 0) return;
    const client = this.listenClient;
    this.listenClient = null;
    if (!client) return;
    try {
      await client.query('UNLISTEN collaboration_events');
    } catch {
      // The connection is already unusable; release it below.
    }
    client.release();
  }

  async createEntryPlan(
    plan: EntryPlanRecord
  ): Promise<{ record: EntryPlanRecord; created: boolean } | null> {
    return this.transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1, 0))",
        [plan.collaborationId]
      );
      const existing = await client.query<EntryPlanRow>(
        'SELECT * FROM collaboration_entry_plans WHERE collaboration_id=$1 AND request_key=$2',
        [plan.collaborationId, plan.requestKey]
      );
      if (existing.rows[0])
        return plan.requestDigest && existing.rows[0].request_digest === plan.requestDigest
          ? { record: toEntryPlan(existing.rows[0]), created: false }
          : null;
      const head = await client.query<EntryPlanRow>(
        'SELECT * FROM collaboration_entry_plans WHERE plan_id=$1 ORDER BY plan_revision DESC LIMIT 1',
        [plan.planId]
      );
      const collaboration = await client.query<CollabRow>(
        'SELECT * FROM collaborations WHERE id=$1',
        [plan.collaborationId]
      );
      const owner = collaboration.rows[0];
      if (
        !owner ||
        owner.tenant_id !== plan.tenantId ||
        owner.workspace_id !== plan.workspaceId ||
        !canAppendEntryPlan(plan, head.rows[0] ? toEntryPlan(head.rows[0]) : null)
      )
        return null;
      const inserted = await client.query<EntryPlanRow>(
        `INSERT INTO collaboration_entry_plans
           (plan_id, plan_revision, digest, collaboration_id, tenant_id, workspace_id,
            request_key, supersedes, content, created_at, confirmed_run_id, confirmed_at, request_digest)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10, NULL, NULL, $11)
         RETURNING *`,
        [
          plan.planId,
          plan.planRevision,
          plan.digest,
          plan.collaborationId,
          plan.tenantId,
          plan.workspaceId,
          plan.requestKey,
          plan.supersedes ? JSON.stringify(plan.supersedes) : null,
          JSON.stringify(plan.content),
          plan.createdAt,
          plan.requestDigest ?? null
        ]
      );
      return { record: toEntryPlan(inserted.rows[0]!), created: true };
    });
  }

  async getEntryPlanByRequestKey(
    collaborationId: string,
    requestKey: string
  ): Promise<EntryPlanRecord | null> {
    const result = await this.pool.query<EntryPlanRow>(
      'SELECT * FROM collaboration_entry_plans WHERE collaboration_id=$1 AND request_key=$2',
      [collaborationId, requestKey]
    );
    return result.rows[0] ? toEntryPlan(result.rows[0]) : null;
  }

  async getEntryPlan(
    collaborationId: string,
    planId: string,
    planRevision?: number
  ): Promise<EntryPlanRecord | null> {
    const result =
      planRevision === undefined
        ? await this.pool.query<EntryPlanRow>(
            `SELECT * FROM collaboration_entry_plans
             WHERE collaboration_id = $1 AND plan_id = $2
             ORDER BY plan_revision DESC LIMIT 1`,
            [collaborationId, planId]
          )
        : await this.pool.query<EntryPlanRow>(
            `SELECT * FROM collaboration_entry_plans
             WHERE collaboration_id = $1 AND plan_id = $2 AND plan_revision = $3`,
            [collaborationId, planId, planRevision]
          );
    return result.rows[0] ? toEntryPlan(result.rows[0]) : null;
  }

  async admitEntryPlan({ ref, run: input }: AdmitEntryPlanInput): Promise<AdmitEntryPlanResult> {
    return this.transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended('collaboration-events:' || $1, 0))",
        [input.collaborationId]
      );
      const current = await client.query<EntryPlanRow>(
        `SELECT * FROM collaboration_entry_plans
         WHERE collaboration_id = $1 AND plan_id = $2 AND plan_revision = $3
         FOR UPDATE`,
        [input.collaborationId, ref.planId, ref.planRevision]
      );
      const row = current.rows[0];
      if (
        !row ||
        row.digest !== ref.digest ||
        entryPlanDigest(row.plan_id, Number(row.plan_revision), row.content) !== row.digest ||
        row.tenant_id !== input.scope.tenantId ||
        row.workspace_id !== input.scope.workspaceId ||
        row.content['goal'] !== input.prompt ||
        input.requestKey !== `plan-confirm:${row.plan_id}:r${row.plan_revision}`
      )
        return { outcome: 'rejected', reason: 'plan-mismatch' };
      if (row.confirmed_run_id !== null) {
        const stored = await client.query<OuterRunRow>(
          'SELECT * FROM collaboration_runs WHERE id=$1',
          [row.confirmed_run_id]
        );
        const run = stored.rows[0] ? toOuterRun(stored.rows[0]) : null;
        if (
          !run ||
          run.collaborationId !== row.collaboration_id ||
          run.tenantId !== row.tenant_id ||
          run.workspaceId !== row.workspace_id ||
          run.requestKey !== input.requestKey ||
          (run.principal?.subjectKind ?? null) !== (input.principal?.subjectKind ?? null) ||
          (run.principal?.subjectId ?? null) !== (input.principal?.subjectId ?? null)
        )
          return { outcome: 'rejected', reason: 'plan-owner-mismatch' };
        return { outcome: 'admitted', plan: toEntryPlan(row), run, created: false };
      }
      const newer = await client.query(
        'SELECT 1 FROM collaboration_entry_plans WHERE plan_id=$1 AND plan_revision>$2 LIMIT 1',
        [ref.planId, ref.planRevision]
      );
      if (newer.rows.length) return { outcome: 'rejected', reason: 'plan-stale' };
      const created = await this.insertOuterRun(client, input);
      if (created.outcome === 'conflict')
        return { outcome: 'rejected', reason: 'plan-run-conflict' };
      const updated = await client.query<EntryPlanRow>(
        `UPDATE collaboration_entry_plans
         SET confirmed_run_id = $4, confirmed_at = $5
         WHERE collaboration_id = $1 AND plan_id = $2 AND plan_revision = $3
         RETURNING *`,
        [input.collaborationId, ref.planId, ref.planRevision, created.run.id, input.now]
      );
      return {
        outcome: 'admitted',
        plan: toEntryPlan(updated.rows[0]!),
        run: created.run,
        created: created.outcome === 'created'
      };
    });
  }

  async appendEvents(
    collaborationId: string,
    events: { type: string; payload: Record<string, unknown> }[],
    now: Date
  ): Promise<void> {
    if (events.length === 0) return;
    await this.transaction(async (client) => {
      for (const event of events)
        await this.emit(client, collaborationId, event.type, event.payload, now);
    });
    try {
      await this.pool.query(`SELECT pg_notify('collaboration_events', $1)`, [collaborationId]);
    } catch {
      // Interval polling still observes the committed rows.
    }
    this.wake(collaborationId);
  }
}
