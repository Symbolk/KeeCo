import type { Pool, QueryResult, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import type {
  A2AInboundIntentRecord,
  A2AObservationCursorRecord,
  A2AOutboundIntentRecord,
  A2APeerCardRecord,
  A2ATaskBindingRecord,
  A2AWireTaskState
} from './types.js';
import type {
  A2AProtocolStore,
  BindTaskInput,
  BindTaskOutcome,
  InboundIntentOutcome,
  ListInboundFilter,
  OutboundIntentOutcome,
  RecordInboundIntentInput,
  RecordOutboundIntentInput
} from './store.js';
import type {
  A2APeerApprovalRecord,
  A2APeerApprovalStore,
  ApprovePeerInput,
  PeerApprovalKey,
  RevokePeerInput,
  UpdatePeerInput
} from './peers.js';
import type {
  A2APeerCredentialRecord,
  A2APeerCredentialVault,
  PeerCredentialKey,
  RevokePeerCredentialInput,
  SetPeerCredentialInput
} from './peer-credentials.js';
import { A2APeerCredentialConflictError } from './peer-credentials.js';
import type { A2APeerScope } from './client.js';

/**
 * PostgreSQL implementation of the A2A protocol store. The DDL lives in
 * docs/verification/P25b-schema.sql; this class assumes the integrator has
 * applied it (P25b never applies or connects to any database itself — the
 * shared instance is validated serially by the root integrator).
 *
 * SCHEMA ISOLATION (review-3): every table carries the `a2a_` prefix (no
 * collisions with application tables) and is resolved as follows —
 *   * with `options.schema`: every reference is explicitly qualified with
 *     that schema (a validated identifier, double-quoted in SQL);
 *   * without it: references are UNQUALIFIED and resolve through the pool's
 *     search_path, i.e. the same schema convention the rest of the storage
 *     layer already uses.
 * Either way, two deployments configured with different schemas in one
 * database never share protocol state. The store itself reads NO environment
 * and NO config: the schema (when explicit) is bootstrap-provided.
 *
 * Every mutating call is exactly one SQL statement, so the UNIQUE constraints
 * (peer_key+message_id+agent_key, peer_id+message_id+scope_key,
 * external_task_id) plus ON CONFLICT arbitration give the same atomicity the
 * in-memory store gets from its promise queue — and claimOutboundSend's
 * conditional UPDATE arbitrates the single wire send across every service
 * instance and process sharing this database. The pool is BORROWED: close()
 * releases nothing.
 */

type InboundState = A2AInboundIntentRecord['state'];
type OutboundState = A2AOutboundIntentRecord['state'];

function iso(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '');
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function rowToInbound(row: QueryResultRow): A2AInboundIntentRecord {
  return {
    intentId: text(row['intent_id']),
    tenantId: text(row['tenant_id']),
    workspaceId: text(row['workspace_id']),
    peerKey: text(row['peer_key']),
    messageId: text(row['message_id']),
    requestDigest: text(row['request_digest']),
    agentKey: text(row['agent_key']),
    contextId: text(row['context_id']),
    localSubmitKey: text(row['local_submit_key']),
    externalTaskId: nullableText(row['external_task_id']),
    runId: nullableText(row['run_id']),
    state: text(row['state']) as InboundState,
    refusalReason: nullableText(row['refusal_reason']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at'])
  };
}

function rowToBinding(row: QueryResultRow): A2ATaskBindingRecord {
  const ownerSubjectKind = text(row['owner_subject_kind']);
  return {
    externalTaskId: text(row['external_task_id']),
    externalContextId: text(row['external_context_id']),
    runId: text(row['run_id']),
    tenantId: text(row['tenant_id']),
    workspaceId: text(row['workspace_id']),
    ownerSubjectId: text(row['owner_subject_id']),
    ownerSubjectKind: ownerSubjectKind === 'service' ? 'service' : 'user',
    agentKey: text(row['agent_key']),
    originMessageId: text(row['origin_message_id']),
    originMessageText: nullableText(row['origin_message_text']),
    createdAt: iso(row['created_at'])
  };
}

function rowToOutbound(row: QueryResultRow): A2AOutboundIntentRecord {
  const unknownReason = nullableText(row['unknown_reason']);
  const ownerSubjectKind = text(row['owner_subject_kind']);
  return {
    intentId: text(row['intent_id']),
    peerId: text(row['peer_id']),
    messageId: text(row['message_id']),
    tenantId: text(row['tenant_id']),
    workspaceId: text(row['workspace_id']),
    ownerSubjectId: text(row['owner_subject_id']),
    ownerSubjectKind: ownerSubjectKind === 'service' ? 'service' : 'user',
    scopeKey: text(row['scope_key']),
    requestDigest: text(row['request_digest']),
    localSubmitKey: text(row['local_submit_key']),
    contextId: text(row['context_id']),
    remoteTaskId: nullableText(row['remote_task_id']),
    state: text(row['state']) as OutboundState,
    remoteState: nullableText(row['remote_state']) as A2AWireTaskState | null,
    remoteTerminal: row['remote_terminal'] === true,
    cancelRequested: row['cancel_requested'] === true,
    unknownReason:
      unknownReason === 'timeout' ||
      unknownReason === 'network' ||
      unknownReason === 'stream-break' ||
      unknownReason === 'auth' ||
      unknownReason === 'remote-error'
        ? unknownReason
        : null,
    failureDetail: nullableText(row['failure_detail']),
    sendAttempts: typeof row['send_attempts'] === 'number' ? row['send_attempts'] : 0,
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at'])
  };
}

function rowToPeerCard(row: QueryResultRow): A2APeerCardRecord {
  return {
    peerId: text(row['peer_id']),
    cardJson: row['card_json'],
    cardVersion: text(row['card_version']),
    credentialRef: nullableText(row['credential_ref']),
    baseUrl: text(row['base_url']),
    observedAt: iso(row['observed_at'])
  };
}

function rowToCursor(row: QueryResultRow): A2AObservationCursorRecord {
  return {
    peerId: text(row['peer_id']),
    cursor: text(row['cursor']),
    updatedAt: iso(row['updated_at'])
  };
}

export interface PgA2AProtocolStoreOptions {
  /**
   * Explicit schema qualifying every protocol table reference. Must be a
   * plain identifier (`[A-Za-z_][A-Za-z0-9_]*`) — anything else is rejected
   * rather than quoted through. When omitted, references are unqualified and
   * resolve through the pool's search_path (the storage layer's existing
   * schema convention). Never sourced from env by this package.
   */
  readonly schema?: string;
}

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

export class PgA2AProtocolStore implements A2AProtocolStore {
  private readonly pool: Pool;
  /** Qualified table references, interpolated as fixed constants into SQL. */
  private readonly tables: {
    inbound: string;
    bindings: string;
    outbound: string;
    cards: string;
    cursors: string;
  };

  constructor(pool: Pool, options: PgA2AProtocolStoreOptions = {}) {
    this.pool = pool;
    let prefix = '';
    if (options.schema !== undefined) {
      if (!IDENTIFIER.test(options.schema))
        throw new Error(
          `a2a pg store: schema must be a plain identifier, got: ${JSON.stringify(options.schema)}`
        );
      prefix = `"${options.schema}".`;
    }
    this.tables = {
      inbound: `${prefix}a2a_inbound_intents`,
      bindings: `${prefix}a2a_task_bindings`,
      outbound: `${prefix}a2a_outbound_intents`,
      cards: `${prefix}a2a_peer_cards`,
      cursors: `${prefix}a2a_observation_cursors`
    };
  }

  private async query(sql: string, values: readonly unknown[] = []): Promise<QueryResult> {
    return this.pool.query(sql, values as unknown[]);
  }

  async recordInboundIntent(input: RecordInboundIntentInput): Promise<InboundIntentOutcome> {
    const inserted = await this.query(
      `INSERT INTO ${this.tables.inbound} (
         intent_id, tenant_id, workspace_id, peer_key, message_id, request_digest,
         agent_key, context_id, local_submit_key, external_task_id, run_id, state,
         refusal_reason, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NULL,NULL,'pending',NULL,$10,$10)
       ON CONFLICT (peer_key, message_id, agent_key) DO NOTHING
       RETURNING *`,
      [
        newEntityId(),
        input.tenantId,
        input.workspaceId,
        input.peerKey,
        input.messageId,
        input.requestDigest,
        input.agentKey,
        input.contextId,
        input.localSubmitKey,
        input.now
      ]
    );
    if (inserted.rows[0]) return { outcome: 'created', record: rowToInbound(inserted.rows[0]) };
    const existing = await this.query(
      `SELECT * FROM ${this.tables.inbound}
       WHERE peer_key = $1 AND message_id = $2 AND agent_key = $3`,
      [input.peerKey, input.messageId, input.agentKey]
    );
    const row = existing.rows[0];
    if (!row) throw new Error('inbound intent conflict arbitration failed');
    const record = rowToInbound(row);
    if (record.requestDigest !== input.requestDigest)
      return { outcome: 'conflict', record, reason: 'digest-mismatch' };
    return { outcome: 'duplicate', record };
  }

  async getInboundIntent(input: {
    peerKey: string;
    messageId: string;
    agentKey: string;
  }): Promise<A2AInboundIntentRecord | null> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.inbound}
       WHERE peer_key = $1 AND message_id = $2 AND agent_key = $3`,
      [input.peerKey, input.messageId, input.agentKey]
    );
    return result.rows[0] ? rowToInbound(result.rows[0]) : null;
  }

  async updateInboundIntent(input: {
    intentId: string;
    state: InboundState;
    externalTaskId?: string;
    runId?: string;
    refusalReason?: string | null;
    now: Date;
  }): Promise<A2AInboundIntentRecord | null> {
    const result = await this.query(
      `UPDATE ${this.tables.inbound} SET
         state = $2,
         external_task_id = COALESCE($3, external_task_id),
         run_id = COALESCE($4, run_id),
         refusal_reason = COALESCE($5, refusal_reason),
         updated_at = $6
       WHERE intent_id = $1
       RETURNING *`,
      [
        input.intentId,
        input.state,
        input.externalTaskId ?? null,
        input.runId ?? null,
        input.refusalReason ?? null,
        input.now
      ]
    );
    return result.rows[0] ? rowToInbound(result.rows[0]) : null;
  }

  async listInboundIntents(filter: ListInboundFilter): Promise<A2AInboundIntentRecord[]> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.inbound}
       WHERE peer_key = $1
         AND ($2::text IS NULL OR agent_key = $2)
         AND ($3::text IS NULL OR context_id = $3)
       ORDER BY created_at ASC
       LIMIT $4`,
      [filter.peerKey, filter.agentKey ?? null, filter.contextId ?? null, filter.limit]
    );
    return result.rows.map(rowToInbound);
  }

  async countRecentInboundIntents(input: {
    tenantId: string;
    peerKey: string;
    since: Date;
  }): Promise<number> {
    const result = await this.query(
      `SELECT count(*)::int AS count FROM ${this.tables.inbound}
       WHERE tenant_id = $1 AND peer_key = $2 AND created_at >= $3`,
      [input.tenantId, input.peerKey, input.since]
    );
    return result.rows[0]?.count ?? 0;
  }

  async bindTask(input: BindTaskInput): Promise<BindTaskOutcome> {
    const inserted = await this.query(
      `INSERT INTO ${this.tables.bindings} (
         external_task_id, external_context_id, run_id, tenant_id, workspace_id,
         owner_subject_id, owner_subject_kind, agent_key, origin_message_id,
         origin_message_text, created_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (external_task_id) DO NOTHING
       RETURNING *`,
      [
        input.externalTaskId,
        input.externalContextId,
        input.runId,
        input.tenantId,
        input.workspaceId,
        input.ownerSubjectId,
        input.ownerSubjectKind,
        input.agentKey,
        input.originMessageId,
        input.originMessageText,
        input.now
      ]
    );
    if (inserted.rows[0]) return { outcome: 'bound', record: rowToBinding(inserted.rows[0]) };
    const existing = await this.query(
      `SELECT * FROM ${this.tables.bindings} WHERE external_task_id = $1`,
      [input.externalTaskId]
    );
    const row = existing.rows[0];
    if (!row) throw new Error('task binding conflict arbitration failed');
    return { outcome: 'exists', record: rowToBinding(row) };
  }

  async getTaskBinding(externalTaskId: string): Promise<A2ATaskBindingRecord | null> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.bindings} WHERE external_task_id = $1`,
      [externalTaskId]
    );
    return result.rows[0] ? rowToBinding(result.rows[0]) : null;
  }

  async listTaskBindings(input: {
    tenantId: string;
    workspaceId: string;
    ownerSubjectId: string;
    ownerSubjectKind: 'user' | 'service';
    contextId?: string;
    limit: number;
  }): Promise<A2ATaskBindingRecord[]> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.bindings}
       WHERE tenant_id = $1 AND workspace_id = $2 AND owner_subject_id = $3
         AND owner_subject_kind = $4
         AND ($5::text IS NULL OR external_context_id = $5)
       ORDER BY created_at ASC
       LIMIT $6`,
      [
        input.tenantId,
        input.workspaceId,
        input.ownerSubjectId,
        input.ownerSubjectKind,
        input.contextId ?? null,
        input.limit
      ]
    );
    return result.rows.map(rowToBinding);
  }

  async recordOutboundIntent(input: RecordOutboundIntentInput): Promise<OutboundIntentOutcome> {
    const inserted = await this.query(
      `INSERT INTO ${this.tables.outbound} (
         intent_id, peer_id, message_id, tenant_id, workspace_id, owner_subject_id,
         owner_subject_kind, scope_key, request_digest, local_submit_key, context_id,
         remote_task_id, state, remote_state, remote_terminal, cancel_requested,
         unknown_reason, failure_detail, send_attempts, created_at, updated_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,NULL,'intended',NULL,false,false,NULL,NULL,0,$12,$12)
       ON CONFLICT (peer_id, message_id, scope_key) DO NOTHING
       RETURNING *`,
      [
        newEntityId(),
        input.peerId,
        input.messageId,
        input.tenantId,
        input.workspaceId,
        input.ownerSubjectId,
        input.ownerSubjectKind,
        input.scopeKey,
        input.requestDigest,
        input.localSubmitKey,
        input.contextId,
        input.now
      ]
    );
    if (inserted.rows[0]) return { outcome: 'created', record: rowToOutbound(inserted.rows[0]) };
    const existing = await this.query(
      `SELECT * FROM ${this.tables.outbound}
       WHERE peer_id = $1 AND message_id = $2 AND scope_key = $3`,
      [input.peerId, input.messageId, input.scopeKey]
    );
    const row = existing.rows[0];
    if (!row) throw new Error('outbound intent conflict arbitration failed');
    const record = rowToOutbound(row);
    if (record.requestDigest !== input.requestDigest)
      return { outcome: 'conflict', record, reason: 'digest-mismatch' };
    return { outcome: 'duplicate', record };
  }

  async getOutboundIntent(input: {
    peerId: string;
    messageId: string;
    scopeKey: string;
  }): Promise<A2AOutboundIntentRecord | null> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.outbound}
       WHERE peer_id = $1 AND message_id = $2 AND scope_key = $3`,
      [input.peerId, input.messageId, input.scopeKey]
    );
    return result.rows[0] ? rowToOutbound(result.rows[0]) : null;
  }

  async claimOutboundSend(input: {
    intentId: string;
    now: Date;
  }): Promise<{ claimed: boolean; record: A2AOutboundIntentRecord | null }> {
    // Single conditional UPDATE: the database arbitrates across every
    // concurrent call, service instance and process. No row updated means
    // someone else owns the send (in flight, crashed mid-send, or settled).
    const claimed = await this.query(
      `UPDATE ${this.tables.outbound} SET
         state = 'sent',
         send_attempts = send_attempts + 1,
         updated_at = $2
       WHERE intent_id = $1 AND state = 'intended' AND send_attempts = 0
       RETURNING *`,
      [input.intentId, input.now]
    );
    if (claimed.rows[0]) return { claimed: true, record: rowToOutbound(claimed.rows[0]) };
    const existing = await this.query(
      `SELECT * FROM ${this.tables.outbound} WHERE intent_id = $1`,
      [input.intentId]
    );
    return { claimed: false, record: existing.rows[0] ? rowToOutbound(existing.rows[0]) : null };
  }

  async updateOutboundIntent(input: {
    intentId: string;
    state?: OutboundState;
    remoteTaskId?: string;
    remoteState?: A2AWireTaskState | null;
    remoteTerminal?: boolean;
    cancelRequested?: boolean;
    unknownReason?: A2AOutboundIntentRecord['unknownReason'];
    failureDetail?: string | null;
    now: Date;
  }): Promise<A2AOutboundIntentRecord | null> {
    // Dynamic SET: an explicit null must CLEAR the column (e.g. settling an
    // unknown intent clears unknown_reason), which COALESCE cannot express.
    // "undefined" means "leave unchanged", matching the in-memory store.
    const sets: string[] = [];
    const values: unknown[] = [input.intentId];
    const add = (snippet: (placeholder: string) => string, value: unknown): void => {
      sets.push(snippet(`$${values.length + 1}`));
      values.push(value);
    };
    if (input.state !== undefined) add((p) => `state = ${p}`, input.state);
    if (input.remoteTaskId !== undefined) add((p) => `remote_task_id = ${p}`, input.remoteTaskId);
    if (input.remoteState !== undefined) add((p) => `remote_state = ${p}`, input.remoteState);
    if (input.remoteTerminal !== undefined)
      add((p) => `remote_terminal = ${p}`, input.remoteTerminal);
    if (input.cancelRequested !== undefined)
      add((p) => `cancel_requested = ${p}`, input.cancelRequested);
    if (input.unknownReason !== undefined) add((p) => `unknown_reason = ${p}`, input.unknownReason);
    if (input.failureDetail !== undefined) add((p) => `failure_detail = ${p}`, input.failureDetail);
    // send_attempts is owned by claimOutboundSend alone: plain state writes
    // never count a wire send.
    add((p) => `updated_at = ${p}`, input.now);
    const result = await this.query(
      `UPDATE ${this.tables.outbound} SET ${sets.join(', ')} WHERE intent_id = $1 RETURNING *`,
      values
    );
    return result.rows[0] ? rowToOutbound(result.rows[0]) : null;
  }

  async listOutboundIntents(input: {
    peerId?: string;
    scopeKey?: string;
    state?: OutboundState;
    limit: number;
  }): Promise<A2AOutboundIntentRecord[]> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.outbound}
       WHERE ($1::text IS NULL OR peer_id = $1)
         AND ($2::text IS NULL OR scope_key = $2)
         AND ($3::text IS NULL OR state = $3)
       ORDER BY created_at ASC
       LIMIT $4`,
      [input.peerId ?? null, input.scopeKey ?? null, input.state ?? null, input.limit]
    );
    return result.rows.map(rowToOutbound);
  }

  // Precise anchor lookups: indexed equality scans with NO LIMIT — the same
  // complete set the in-memory store computes, regardless of table size. An
  // authorization decision must never rest on absence within a window.
  async findOutboundIntentsByRemoteTask(input: {
    peerId: string;
    remoteTaskId: string;
    scopeKey?: string;
  }): Promise<A2AOutboundIntentRecord[]> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.outbound}
       WHERE peer_id = $1 AND remote_task_id = $2
         AND ($3::text IS NULL OR scope_key = $3)
       ORDER BY created_at ASC`,
      [input.peerId, input.remoteTaskId, input.scopeKey ?? null]
    );
    return result.rows.map(rowToOutbound);
  }

  async findOutboundIntentsByContext(input: {
    peerId: string;
    contextId: string;
    scopeKey?: string;
  }): Promise<A2AOutboundIntentRecord[]> {
    const result = await this.query(
      `SELECT * FROM ${this.tables.outbound}
       WHERE peer_id = $1 AND context_id = $2
         AND ($3::text IS NULL OR scope_key = $3)
       ORDER BY created_at ASC`,
      [input.peerId, input.contextId, input.scopeKey ?? null]
    );
    return result.rows.map(rowToOutbound);
  }

  async upsertPeerCard(
    record: Omit<A2APeerCardRecord, 'observedAt'> & { observedAt?: Date }
  ): Promise<A2APeerCardRecord> {
    const result = await this.query(
      `INSERT INTO ${this.tables.cards} (peer_id, card_json, card_version, credential_ref, base_url, observed_at)
       VALUES ($1, $2::jsonb, $3, $4, $5, $6)
       ON CONFLICT (peer_id) DO UPDATE SET
         card_json = EXCLUDED.card_json,
         card_version = EXCLUDED.card_version,
         credential_ref = EXCLUDED.credential_ref,
         base_url = EXCLUDED.base_url,
         observed_at = EXCLUDED.observed_at
       RETURNING *`,
      [
        record.peerId,
        JSON.stringify(record.cardJson),
        record.cardVersion,
        record.credentialRef,
        record.baseUrl,
        record.observedAt ?? new Date()
      ]
    );
    const row = result.rows[0];
    if (!row) throw new Error('peer card upsert returned no row');
    return rowToPeerCard(row);
  }

  async getPeerCard(peerId: string): Promise<A2APeerCardRecord | null> {
    const result = await this.query(`SELECT * FROM ${this.tables.cards} WHERE peer_id = $1`, [
      peerId
    ]);
    return result.rows[0] ? rowToPeerCard(result.rows[0]) : null;
  }

  async getObservationCursor(peerId: string): Promise<A2AObservationCursorRecord | null> {
    const result = await this.query(`SELECT * FROM ${this.tables.cursors} WHERE peer_id = $1`, [
      peerId
    ]);
    return result.rows[0] ? rowToCursor(result.rows[0]) : null;
  }

  async setObservationCursor(input: {
    peerId: string;
    cursor: string;
    now: Date;
  }): Promise<A2AObservationCursorRecord> {
    const result = await this.query(
      `INSERT INTO ${this.tables.cursors} (peer_id, cursor, updated_at)
       VALUES ($1, $2, $3)
       ON CONFLICT (peer_id) DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [input.peerId, input.cursor, input.now]
    );
    const row = result.rows[0];
    if (!row) throw new Error('observation cursor upsert returned no row');
    return rowToCursor(row);
  }

  async snapshot(): Promise<{
    inboundIntents: number;
    taskBindings: number;
    outboundIntents: number;
    peerCards: number;
  }> {
    const result = await this.query(
      `SELECT
         (SELECT COUNT(*)::int FROM ${this.tables.inbound}) AS inbound,
         (SELECT COUNT(*)::int FROM ${this.tables.bindings}) AS bindings,
         (SELECT COUNT(*)::int FROM ${this.tables.outbound}) AS outbound,
         (SELECT COUNT(*)::int FROM ${this.tables.cards}) AS cards`
    );
    const row = result.rows[0];
    return {
      inboundIntents: typeof row?.['inbound'] === 'number' ? row['inbound'] : 0,
      taskBindings: typeof row?.['bindings'] === 'number' ? row['bindings'] : 0,
      outboundIntents: typeof row?.['outbound'] === 'number' ? row['outbound'] : 0,
      peerCards: typeof row?.['cards'] === 'number' ? row['cards'] : 0
    };
  }

  async close(): Promise<void> {
    // The pool is borrowed; its owner closes it.
  }
}

// ---------------------------------------------------------------------------
// Approved-peer directory (P25b production authorization facts)
// ---------------------------------------------------------------------------

function rowToApproval(row: QueryResultRow): A2APeerApprovalRecord {
  return {
    peerId: text(row['peer_id']),
    tenantId: text(row['tenant_id']),
    workspaceId: text(row['workspace_id']),
    cardJson: row['card_json'],
    cardVersion: text(row['card_version']),
    baseUrl: text(row['base_url']),
    credentialRef: nullableText(row['credential_ref']),
    revision: typeof row['revision'] === 'number' ? row['revision'] : 0,
    enabled: row['enabled'] === true,
    revokedAt: row['revoked_at'] === null ? null : iso(row['revoked_at']),
    approvedBy: text(row['approved_by']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at'])
  };
}

/**
 * PostgreSQL implementation of the approved-peer store. DDL (candidate,
 * docs/verification/P25b-schema.sql `a2a_approved_peers`): scope-owned rows
 * keyed by (tenant_id, workspace_id, peer_id) — one scope's approval is
 * invisible to every other scope. The pool is BORROWED: close() releases
 * nothing. Same schema-option semantics as PgA2AProtocolStore.
 */
export class PgA2APeerApprovalStore implements A2APeerApprovalStore {
  private readonly pool: Pool;
  private readonly table: string;

  constructor(pool: Pool, options: PgA2AProtocolStoreOptions = {}) {
    this.pool = pool;
    let prefix = '';
    if (options.schema !== undefined) {
      if (!IDENTIFIER.test(options.schema))
        throw new Error(
          `a2a pg peer approvals: schema must be a plain identifier, got: ${JSON.stringify(options.schema)}`
        );
      prefix = `"${options.schema}".`;
    }
    this.table = `${prefix}a2a_approved_peers`;
  }

  private async query(sql: string, values: readonly unknown[] = []): Promise<QueryResult> {
    return this.pool.query(sql, values as unknown[]);
  }

  async approvePeer(input: ApprovePeerInput): Promise<A2APeerApprovalRecord> {
    // Same-facts re-approval is idempotent (no revision bump) AND RETURNS the
    // existing record; ANY change — including re-approving a revoked/disabled
    // peer — bumps the revision so credential resolvers sealed against the
    // previous facts re-verify. One round trip: the CTE upsert returns the
    // updated row, and only when the arbitration WHERE skipped the update
    // (same facts, still live) does the fallback arm return the current row.
    const result = await this.query(
      `WITH upsert AS (
         INSERT INTO ${this.table} (
           peer_id, tenant_id, workspace_id, card_json, card_version, base_url,
           credential_ref, revision, enabled, revoked_at, approved_by, created_at, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,true,NULL,$8,$9,$9)
         ON CONFLICT (tenant_id, workspace_id, peer_id) DO UPDATE SET
           card_json = EXCLUDED.card_json,
           card_version = EXCLUDED.card_version,
           base_url = EXCLUDED.base_url,
           credential_ref = EXCLUDED.credential_ref,
           revision = ${this.table}.revision + 1,
           enabled = true,
           revoked_at = NULL,
           approved_by = EXCLUDED.approved_by,
           updated_at = EXCLUDED.updated_at
         WHERE ${this.table}.card_json IS DISTINCT FROM EXCLUDED.card_json
            OR ${this.table}.card_version IS DISTINCT FROM EXCLUDED.card_version
            OR ${this.table}.base_url IS DISTINCT FROM EXCLUDED.base_url
            OR ${this.table}.credential_ref IS DISTINCT FROM EXCLUDED.credential_ref
            OR ${this.table}.enabled IS NOT TRUE
            OR ${this.table}.revoked_at IS NOT NULL
         RETURNING *
       )
       SELECT * FROM upsert
       UNION ALL
       SELECT * FROM ${this.table}
       WHERE peer_id = $1 AND tenant_id = $2 AND workspace_id = $3
         AND NOT EXISTS (SELECT 1 FROM upsert)
       LIMIT 1`,
      [
        input.peerId,
        input.tenantId,
        input.workspaceId,
        JSON.stringify(input.cardJson),
        input.cardVersion,
        input.baseUrl,
        input.credentialRef,
        input.approvedBy,
        input.now
      ]
    );
    const row = result.rows[0];
    if (!row) throw new Error('a2a pg peer approvals: approve arbitration failed');
    return rowToApproval(row);
  }

  async updatePeer(input: UpdatePeerInput): Promise<A2APeerApprovalRecord | null> {
    // Dynamic SET over CONSTANT field names (no interpolation of values into
    // SQL — values stay bind parameters); undefined fields are left alone,
    // an explicit null credential_ref CLEARS it.
    const sets: string[] = ['revision = revision + 1', 'updated_at = $1'];
    const values: unknown[] = [input.now];
    const add = (sql: string, value: unknown): void => {
      values.push(value);
      sets.push(sql.replace('?', `$${values.length}`));
    };
    if (input.cardJson !== undefined) add('card_json = ?', JSON.stringify(input.cardJson));
    if (input.cardVersion !== undefined) add('card_version = ?', input.cardVersion);
    if (input.baseUrl !== undefined) add('base_url = ?', input.baseUrl);
    if (input.credentialRef !== undefined) add('credential_ref = ?', input.credentialRef);
    if (input.enabled !== undefined) add('enabled = ?', input.enabled);
    const result = await this.query(
      `UPDATE ${this.table} SET ${sets.join(', ')}
       WHERE peer_id = $${values.length + 1}
         AND tenant_id = $${values.length + 2}
         AND workspace_id = $${values.length + 3}
       RETURNING *`,
      [...values, input.peerId, input.tenantId, input.workspaceId]
    );
    return result.rows[0] ? rowToApproval(result.rows[0]) : null;
  }

  async revokePeer(input: RevokePeerInput): Promise<boolean> {
    const result = await this.query(
      `UPDATE ${this.table} SET
         enabled = false,
         revoked_at = $1,
         revision = revision + 1,
         updated_at = $1
       WHERE peer_id = $2 AND tenant_id = $3 AND workspace_id = $4 AND revoked_at IS NULL
       RETURNING 1`,
      [input.now, input.peerId, input.tenantId, input.workspaceId]
    );
    return result.rows.length > 0;
  }

  async getPeerApproval(key: PeerApprovalKey): Promise<A2APeerApprovalRecord | null> {
    const result = await this.query(
      `SELECT * FROM ${this.table}
       WHERE peer_id = $1 AND tenant_id = $2 AND workspace_id = $3`,
      [key.peerId, key.tenantId, key.workspaceId]
    );
    return result.rows[0] ? rowToApproval(result.rows[0]) : null;
  }

  async listPeerApprovals(scope: A2APeerScope): Promise<A2APeerApprovalRecord[]> {
    const result = await this.query(
      `SELECT * FROM ${this.table}
       WHERE tenant_id = $1 AND workspace_id = $2
       ORDER BY updated_at DESC`,
      [scope.tenantId, scope.workspaceId]
    );
    return result.rows.map(rowToApproval);
  }
}

// ---------------------------------------------------------------------------
// Outbound peer-credential vault (P25b review1: encrypted configuration,
// separate from inbound machine authentication)
// ---------------------------------------------------------------------------

function rowToCredential(row: QueryResultRow): A2APeerCredentialRecord {
  return {
    tenantId: text(row['tenant_id']),
    workspaceId: text(row['workspace_id']),
    peerId: text(row['peer_id']),
    credentialRef: text(row['credential_ref']),
    origin: text(row['origin']),
    sealedHeaders: text(row['sealed_headers']),
    sealedByKeyId: text(row['sealed_by_key_id']),
    revision: typeof row['revision'] === 'number' ? row['revision'] : 0,
    revokedAt: row['revoked_at'] === null ? null : iso(row['revoked_at']),
    createdBy: text(row['created_by']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at'])
  };
}

/**
 * PostgreSQL implementation of the sealed outbound credential vault. DDL
 * (candidate, docs/verification/P25b-schema.sql `a2a_peer_credentials`):
 * scope-owned rows keyed by (tenant_id, workspace_id, peer_id) holding ONLY
 * SecretsBox ciphertext — the plaintext header set never persists here. The
 * optimistic create/rotate guard is a conditional upsert; the pool is
 * BORROWED: close() releases nothing. Same schema-option semantics as
 * PgA2AProtocolStore.
 */
export class PgA2APeerCredentialVault implements A2APeerCredentialVault {
  private readonly pool: Pool;
  private readonly table: string;

  constructor(pool: Pool, options: PgA2AProtocolStoreOptions = {}) {
    this.pool = pool;
    let prefix = '';
    if (options.schema !== undefined) {
      if (!IDENTIFIER.test(options.schema))
        throw new Error(
          `a2a pg peer credentials: schema must be a plain identifier, got: ${JSON.stringify(options.schema)}`
        );
      prefix = `"${options.schema}".`;
    }
    this.table = `${prefix}a2a_peer_credentials`;
  }

  private async query(sql: string, values: readonly unknown[] = []): Promise<QueryResult> {
    return this.pool.query(sql, values as unknown[]);
  }

  async setCredential(input: SetPeerCredentialInput): Promise<A2APeerCredentialRecord> {
    // Two guarded paths over one row identity: create (no prior revision may
    // exist) and rotate (the stored revision must equal what the writer
    // observed). Losing either race returns no row — a conflict, never a
    // silent overwrite of a concurrent rotation.
    const result =
      input.expectedPriorRevision === null
        ? await this.query(
            `INSERT INTO ${this.table} (
               tenant_id, workspace_id, peer_id, credential_ref, origin,
               sealed_headers, sealed_by_key_id, revision, revoked_at,
               created_by, created_at, updated_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,NULL,$8,$9,$9)
             ON CONFLICT (tenant_id, workspace_id, peer_id) DO NOTHING
             RETURNING *`,
            [
              input.tenantId,
              input.workspaceId,
              input.peerId,
              input.credentialRef,
              input.origin,
              input.sealedHeaders,
              input.sealedByKeyId,
              input.createdBy,
              input.now
            ]
          )
        : await this.query(
            `INSERT INTO ${this.table} (
               tenant_id, workspace_id, peer_id, credential_ref, origin,
               sealed_headers, sealed_by_key_id, revision, revoked_at,
               created_by, created_at, updated_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,1,NULL,$8,$9,$9)
             ON CONFLICT (tenant_id, workspace_id, peer_id) DO UPDATE SET
               credential_ref = EXCLUDED.credential_ref,
               origin = EXCLUDED.origin,
               sealed_headers = EXCLUDED.sealed_headers,
               sealed_by_key_id = EXCLUDED.sealed_by_key_id,
               revision = ${this.table}.revision + 1,
               revoked_at = NULL,
               updated_at = EXCLUDED.updated_at
             WHERE ${this.table}.revision = $10
             RETURNING *`,
            [
              input.tenantId,
              input.workspaceId,
              input.peerId,
              input.credentialRef,
              input.origin,
              input.sealedHeaders,
              input.sealedByKeyId,
              input.createdBy,
              input.now,
              input.expectedPriorRevision
            ]
          );
    const row = result.rows[0];
    if (!row) throw new A2APeerCredentialConflictError(input.peerId, input.expectedPriorRevision);
    return rowToCredential(row);
  }

  async revokeCredential(input: RevokePeerCredentialInput): Promise<boolean> {
    const result = await this.query(
      `UPDATE ${this.table} SET revoked_at = $1, updated_at = $1
       WHERE tenant_id = $2 AND workspace_id = $3 AND peer_id = $4 AND revoked_at IS NULL
       RETURNING 1`,
      [input.now, input.tenantId, input.workspaceId, input.peerId]
    );
    return result.rows.length > 0;
  }

  async getCredential(key: PeerCredentialKey): Promise<A2APeerCredentialRecord | null> {
    const result = await this.query(
      `SELECT * FROM ${this.table}
       WHERE tenant_id = $1 AND workspace_id = $2 AND peer_id = $3`,
      [key.tenantId, key.workspaceId, key.peerId]
    );
    return result.rows[0] ? rowToCredential(result.rows[0]) : null;
  }
}
