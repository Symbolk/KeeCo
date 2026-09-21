import type { Pool, PoolClient, QueryResultRow } from 'pg';
import type {
  CollaborationEventRow,
  CollaborationRecord,
  MessageRecord,
  OuterBranch,
  OuterFailureCode,
  OuterRunPrincipal,
  OuterRunRecord,
  OuterStatus,
  ParticipantRecord
} from './domain.js';
import {
  MAIN_THREAD_ID,
  canTransitionOuter,
  isTerminalOuter,
  participantStatusOnAdd
} from './domain.js';
import type {
  AddParticipantResult,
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
  created_at: Date;
  updated_at: Date;
}

interface ParticipantRow extends QueryResultRow {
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
  id: string;
  collaboration_id: string;
  tenant_id: string;
  workspace_id: string;
  request_key: string;
  request_digest: string;
  principal: OuterRunPrincipal | null;
  status: OuterStatus;
  attempt_count: string | number;
  max_attempts: string | number;
  prompt: string;
  inner_run_id: string | null;
  continuation_run_id: string | null;
  branches: OuterBranch[] | null;
  failure_code: OuterFailureCode | null;
  failure_message: string | null;
  waiting: { question: string; askedAt: string; kind?: 'input' | 'approval' } | null;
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

const toCollab = (row: CollabRow): CollaborationRecord => ({
  id: row.id,
  tenantId: row.tenant_id,
  workspaceId: row.workspace_id,
  kind: row.kind,
  purpose: row.purpose,
  title: row.title,
  version: Number(row.version),
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

const toParticipant = (row: ParticipantRow): ParticipantRecord => ({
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
  id: row.id,
  collaborationId: row.collaboration_id,
  tenantId: row.tenant_id,
  workspaceId: row.workspace_id,
  requestKey: row.request_key,
  requestDigest: row.request_digest,
  principal: row.principal ?? null,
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
  constructor(
    private readonly pool: Pool,
    options: { pollIntervalMs?: number } = {}
  ) {
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
  }

  private pollIntervalMs: number;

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

  async createCollaboration(input: CreateCollaborationInput): Promise<CollaborationRecord> {
    return this.transaction(async (client) => {
      const inserted = await client.query<CollabRow>(
        `INSERT INTO collaborations (id, tenant_id, workspace_id, kind, purpose, title, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING *`,
        [
          input.collaborationId,
          input.tenantId,
          input.workspaceId,
          input.kind,
          input.purpose,
          input.title,
          input.now
        ]
      );
      const owner = await client.query<CollabRow>(
        `INSERT INTO collaboration_participants
           (id, collaboration_id, principal_type, principal_id, role, participant_scope, status, added_by, reason, created_at, updated_at)
         VALUES ($1, $2, 'human', $3, 'owner', 'collaboration', 'active', $3, NULL, $4, $4) RETURNING *`,
        [
          `prt_${input.collaborationId.slice(4)}_owner`,
          input.collaborationId,
          input.ownerId,
          input.now
        ]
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
      // Lock the row first so the existence probe, the expectedName check and
      // the guarded UPDATE see one serialized state.
      const current = await client.query<CollabRow>(
        'SELECT * FROM collaborations WHERE id = $1 FOR UPDATE',
        [input.collaborationId]
      );
      if (!current.rows[0]) return { outcome: 'not-found' };
      const before = toCollab(current.rows[0]);
      const staleVersion = before.version !== input.expectedVersion;
      const staleTitle =
        input.expectedTitle !== undefined && before.title !== input.expectedTitle;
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
    options: { limit: number; afterCreatedAt?: Date; afterId?: string }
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
    const result = await this.pool.query<CollabRow>(
      `SELECT * FROM collaborations WHERE tenant_id = $1 AND workspace_id = $2 ${clause}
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
        'SELECT * FROM collaborations WHERE id = $1 FOR UPDATE',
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
            `msg_${participant.id}_invite`,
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

  async createOuterRun(input: {
    runId: string;
    collaborationId: string;
    scope: CollabScope;
    requestKey: string;
    requestDigest: string;
    maxAttempts: number;
    prompt: string;
    principal?: OuterRunPrincipal | null;
    branches?: OuterBranch[] | null;
    now: Date;
  }): Promise<
    | { outcome: 'created'; run: OuterRunRecord }
    | { outcome: 'duplicate'; run: OuterRunRecord }
    | { outcome: 'conflict'; run: OuterRunRecord }
  > {
    return this.transaction(async (client) => {
      const existing = await client.query<OuterRunRow>(
        `SELECT * FROM collaboration_runs
         WHERE tenant_id = $1 AND workspace_id = $2 AND collaboration_id = $3
           AND request_key = $4 FOR UPDATE`,
        [input.scope.tenantId, input.scope.workspaceId, input.collaborationId, input.requestKey]
      );
      if (existing.rows[0]) {
        const row = existing.rows[0];
        return {
          outcome: row.request_digest === input.requestDigest ? 'duplicate' : 'conflict',
          run: toOuterRun(row)
        };
      }
      const inserted = await client.query<OuterRunRow>(
        `INSERT INTO collaboration_runs
           (id, collaboration_id, tenant_id, workspace_id, request_key, request_digest, principal,
            status, attempt_count, max_attempts, prompt, version, created_at, updated_at, branches)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb,
                 'received', 0, $8, $9, 0, $10, $10, $11::jsonb) RETURNING *`,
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
          input.branches ? JSON.stringify(input.branches) : null
        ]
      );
      await this.emit(
        client,
        input.collaborationId,
        'run.received',
        { runId: input.runId, requestKey: input.requestKey },
        input.now
      );
      return { outcome: 'created', run: toOuterRun(inserted.rows[0]!) };
    });
  }

  async getOuterRun(runId: string): Promise<OuterRunRecord | null> {
    const result = await this.pool.query<OuterRunRow>(
      'SELECT * FROM collaboration_runs WHERE id = $1',
      [runId]
    );
    return result.rows[0] ? toOuterRun(result.rows[0]) : null;
  }

  async listOuterRuns(options: {
    statuses?: OuterStatus[];
    limit: number;
  }): Promise<OuterRunRecord[]> {
    const values: unknown[] = [options.limit];
    let clause = '';
    if (options.statuses?.length) {
      values.push(options.statuses);
      clause = 'WHERE status = ANY($2)';
    }
    const result = await this.pool.query<OuterRunRow>(
      `SELECT * FROM collaboration_runs ${clause} ORDER BY created_at, id LIMIT $1`,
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
    const timer = setInterval(() => {
      if (closed || polling) return;
      polling = true;
      void (async () => {
        try {
          // Drain at most a bounded burst of full pages per tick; the rest
          // follows on the next tick, preserving order via the cursor.
          for (let round = 0; round < 10; round += 1) {
            const page = await this.listEvents(collaborationId, cursor, 100);
            if (closed) return;
            if (!page.events.length) return;
            cursor = page.cursor;
            listener(page.events);
            if (page.events.length < 100) return;
          }
        } catch {
          // Transient database errors are retried on the next tick.
        } finally {
          polling = false;
        }
      })();
    }, this.pollIntervalMs);
    timer.unref();
    return () => {
      closed = true;
      clearInterval(timer);
    };
  }
}
