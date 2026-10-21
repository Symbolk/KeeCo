import type { Pool, QueryResultRow } from 'pg';
import { newEntityId } from '@keeco/ids';
import type { AcpConfigurationEvent, AcpConfigurationWrite } from './configuration.js';
import type {
  AcpConnectionRecord,
  AcpPermissionOptionView,
  AcpPermissionRequestRecord,
  AcpRole,
  AcpScope,
  AcpSessionRecord,
  AcpStopReason,
  AcpTurnRecord,
  AcpTurnState
} from './types.js';
import type { AcpProtocolStore } from './store.js';

/**
 * PostgreSQL implementation of the ACP protocol fact store. The candidate
 * DDL lives in docs/verification/P25c-schema.sql; this class assumes the
 * integrator has applied it (this package never applies DDL, connects to a
 * database, or reads env/config itself).
 *
 * SCHEMA ISOLATION: every table carries the `acp_` prefix (no collisions
 * with application tables) and is resolved as follows —
 *   * with `options.schema`: every reference is explicitly qualified with
 *     that schema (a validated identifier, double-quoted in SQL);
 *   * without it: references are UNQUALIFIED and resolve through the pool's
 *     search_path — the same schema convention the rest of the storage
 *     layer already uses.
 * Either way, two deployments with different schemas in one database never
 * share protocol state. The pool is BORROWED: close() releases nothing.
 *
 * Atomicity: claimTurn is ONE statement (conditional UPDATE minting turn_seq
 * + INSERT ... SELECT), so the UNIQUE(session_key, turn_seq) and the
 * open-turn guard give every racing replica the same single-winner semantics
 * the memory store's critical section provides. claimOutboundSend is a
 * conditional UPDATE (send_attempts 0→1): exactly one winner process-wide.
 */

const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;
const OPEN_TURN_STATES: readonly string[] = ['pending', 'running'];

export interface PgAcpProtocolStoreOptions {
  /** Explicit schema qualifying every protocol table; omit for search_path. */
  readonly schema?: string;
}

function iso(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '');
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function rowToConnection(row: QueryResultRow): AcpConnectionRecord {
  return {
    connectionId: text(row['connection_id']),
    role: text(row['role']) as AcpRole,
    scope: {
      tenantId: text(row['tenant_id']),
      workspaceId: text(row['workspace_id']),
      ownerSubjectKind: text(row['owner_subject_kind']) as 'user' | 'service',
      ownerSubjectId: text(row['owner_subject_id'])
    },
    peerId: nullableText(row['peer_id']),
    transport: text(row['transport']),
    state: text(row['state']) as 'open' | 'closed',
    createdAt: iso(row['created_at']),
    closedAt: row['closed_at'] === null ? null : iso(row['closed_at']),
    peerAgentInfo:
      row['peer_name'] === null
        ? null
        : { name: text(row['peer_name']), version: text(row['peer_version']) },
    peerProtocolVersion:
      row['peer_protocol_version'] === null ? null : Number(row['peer_protocol_version'])
  };
}

function rowToSession(row: QueryResultRow): AcpSessionRecord {
  return {
    sessionKey: text(row['session_key']),
    role: text(row['role']) as AcpRole,
    sessionId: text(row['session_id']),
    peerId: nullableText(row['peer_id']),
    scope: {
      tenantId: text(row['tenant_id']),
      workspaceId: text(row['workspace_id']),
      ownerSubjectKind: text(row['owner_subject_kind']) as 'user' | 'service',
      ownerSubjectId: text(row['owner_subject_id'])
    },
    connectionId: text(row['connection_id']),
    cwd: text(row['cwd']),
    additionalDirectories: (row['additional_directories'] as string[] | null) ?? [],
    mcpServerNames: (row['mcp_server_names'] as string[] | null) ?? [],
    state: text(row['state']) as AcpSessionRecord['state'],
    turnSeq: Number(row['turn_seq']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at']),
    closedAt: row['closed_at'] === null ? null : iso(row['closed_at'])
  };
}

function rowToTurn(row: QueryResultRow): AcpTurnRecord {
  return {
    turnId: text(row['turn_id']),
    sessionKey: text(row['session_key']),
    turnSeq: Number(row['turn_seq']),
    role: text(row['role']) as AcpRole,
    connectionId: text(row['connection_id']),
    idempotencyKey: text(row['idempotency_key']),
    promptDigest: text(row['prompt_digest']),
    promptText: text(row['prompt_text']),
    historyDigest: nullableText(row['history_digest']),
    runId: nullableText(row['run_id']),
    state: text(row['state']) as AcpTurnState,
    stopReason: nullableText(row['stop_reason']) as AcpStopReason | null,
    sendAttempts: Number(row['send_attempts']),
    unknownReason: nullableText(row['unknown_reason']) as AcpTurnRecord['unknownReason'],
    outputText: nullableText(row['output_text']),
    failureDetail: nullableText(row['failure_detail']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at'])
  };
}

function rowToPermission(row: QueryResultRow): AcpPermissionRequestRecord {
  return {
    requestId: text(row['request_id']),
    role: text(row['role']) as AcpRole,
    connectionId: text(row['connection_id']),
    peerId: text(row['peer_id']),
    sessionId: text(row['session_id']),
    turnId: nullableText(row['turn_id']),
    toolCallId: text(row['tool_call_id']),
    options: (row['options'] as AcpPermissionOptionView[] | null) ?? [],
    outcome: text(row['outcome']) as AcpPermissionRequestRecord['outcome'],
    selectedOptionId: nullableText(row['selected_option_id']),
    late: Boolean(row['late']),
    createdAt: iso(row['created_at']),
    decidedAt: row['decided_at'] === null ? null : iso(row['decided_at'])
  };
}

export class PgAcpProtocolStore implements AcpProtocolStore {
  async appendConfiguration(input: AcpConfigurationWrite): Promise<AcpConfigurationEvent> {
    const { now, ...data } = input;
    const row = { ...data, id: newEntityId(), createdAt: now.toISOString() };
    await this.pool.query(
      `INSERT INTO ${this.table('acp_configuration_events')} (id, session_key, connection_id, payload) VALUES ($1,$2,$3,$4::jsonb)`,
      [row.id, row.sessionKey, row.connectionId, JSON.stringify(row)]
    );
    return row;
  }
  async listConfiguration(sessionKey: string): Promise<AcpConfigurationEvent[]> {
    const result = await this.pool.query(
      `SELECT payload FROM ${this.table('acp_configuration_events')} WHERE session_key=$1 ORDER BY id DESC LIMIT 200`,
      [sessionKey]
    );
    return result.rows.reverse().map((row) => row['payload'] as AcpConfigurationEvent);
  }
  private readonly prefix: string;

  constructor(
    private readonly pool: Pool,
    options: PgAcpProtocolStoreOptions = {}
  ) {
    if (options.schema !== undefined) {
      if (!IDENTIFIER.test(options.schema))
        throw new Error(
          `acp pg store: schema must be a plain identifier, got: ${JSON.stringify(options.schema)}`
        );
      this.prefix = `"${options.schema}".`;
    } else {
      this.prefix = '';
    }
  }

  private table(name: string): string {
    return `${this.prefix}${name}`;
  }

  async openConnection(input: {
    role: AcpRole;
    scope: AcpScope;
    peerId: string | null;
    transport: string;
    now: Date;
  }): Promise<AcpConnectionRecord> {
    const result = await this.pool.query(
      `INSERT INTO ${this.table('acp_connections')}
         (connection_id, role, tenant_id, workspace_id, owner_subject_kind, owner_subject_id,
          peer_id, transport, state, created_at, closed_at,
          peer_name, peer_version, peer_protocol_version)
       VALUES ($9,$1,$2,$3,$4,$5,$6,$7,'open',$8,NULL,NULL,NULL,NULL)
       RETURNING *`,
      [
        input.role,
        input.scope.tenantId,
        input.scope.workspaceId,
        input.scope.ownerSubjectKind,
        input.scope.ownerSubjectId,
        input.peerId,
        input.transport,
        input.now,
        newEntityId()
      ]
    );
    return rowToConnection(result.rows[0]!);
  }

  async closeConnection(input: { connectionId: string; now: Date }): Promise<{
    outcome: 'closed' | 'missing' | 'already-closed';
    record: AcpConnectionRecord | null;
  }> {
    const result = await this.pool.query(
      `UPDATE ${this.table('acp_connections')}
         SET state = 'closed', closed_at = $2
       WHERE connection_id = $1 AND state = 'open'
       RETURNING *`,
      [input.connectionId, input.now]
    );
    if (result.rows.length > 0)
      return { outcome: 'closed', record: rowToConnection(result.rows[0]!) };
    const existing = await this.pool.query(
      `SELECT * FROM ${this.table('acp_connections')} WHERE connection_id = $1`,
      [input.connectionId]
    );
    if (existing.rows.length === 0) return { outcome: 'missing', record: null };
    return { outcome: 'already-closed', record: rowToConnection(existing.rows[0]!) };
  }

  async getConnection(connectionId: string): Promise<AcpConnectionRecord | null> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_connections')} WHERE connection_id = $1`,
      [connectionId]
    );
    return result.rows.length > 0 ? rowToConnection(result.rows[0]!) : null;
  }

  async updateConnectionPeer(input: {
    connectionId: string;
    peerAgentInfo: { name: string; version: string } | null;
    peerProtocolVersion: number | null;
    now: Date;
  }): Promise<void> {
    await this.pool.query(
      `UPDATE ${this.table('acp_connections')}
         SET peer_name = $2, peer_version = $3, peer_protocol_version = $4
       WHERE connection_id = $1`,
      [
        input.connectionId,
        input.peerAgentInfo?.name ?? null,
        input.peerAgentInfo?.version ?? null,
        input.peerProtocolVersion
      ]
    );
  }

  async createSession(input: {
    sessionKey: string;
    role: AcpRole;
    sessionId: string;
    peerId: string | null;
    scope: AcpScope;
    connectionId: string;
    cwd: string;
    additionalDirectories: readonly string[];
    mcpServerNames: readonly string[];
    now: Date;
  }): Promise<
    | { outcome: 'created'; record: AcpSessionRecord }
    | { outcome: 'exists'; record: AcpSessionRecord }
  > {
    const inserted = await this.pool.query(
      `INSERT INTO ${this.table('acp_sessions')}
         (session_key, role, session_id, peer_id, tenant_id, workspace_id,
          owner_subject_kind, owner_subject_id, connection_id, cwd,
          additional_directories, mcp_server_names, state, turn_seq,
          created_at, updated_at, closed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'active',0,$13,$13,NULL)
       ON CONFLICT (session_key) DO NOTHING
       RETURNING *`,
      [
        input.sessionKey,
        input.role,
        input.sessionId,
        input.peerId,
        input.scope.tenantId,
        input.scope.workspaceId,
        input.scope.ownerSubjectKind,
        input.scope.ownerSubjectId,
        input.connectionId,
        input.cwd,
        [...input.additionalDirectories],
        [...input.mcpServerNames],
        input.now
      ]
    );
    if (inserted.rows.length > 0)
      return { outcome: 'created', record: rowToSession(inserted.rows[0]!) };
    const existing = await this.pool.query(
      `SELECT * FROM ${this.table('acp_sessions')} WHERE session_key = $1`,
      [input.sessionKey]
    );
    return { outcome: 'exists', record: rowToSession(existing.rows[0]!) };
  }

  async getSession(sessionKey: string): Promise<AcpSessionRecord | null> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_sessions')} WHERE session_key = $1`,
      [sessionKey]
    );
    return result.rows.length > 0 ? rowToSession(result.rows[0]!) : null;
  }

  async findSession(input: {
    role: AcpRole;
    scope: AcpScope;
    peerId: string | null;
    sessionId: string;
  }): Promise<AcpSessionRecord | null> {
    const sessionKey =
      input.role === 'agent' ? `a:${input.sessionId}` : `c:${input.peerId}:${input.sessionId}`;
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_sessions')}
       WHERE session_key = $1
         AND tenant_id = $2 AND workspace_id = $3
         AND owner_subject_kind = $4 AND owner_subject_id = $5`,
      [
        sessionKey,
        input.scope.tenantId,
        input.scope.workspaceId,
        input.scope.ownerSubjectKind,
        input.scope.ownerSubjectId
      ]
    );
    return result.rows.length > 0 ? rowToSession(result.rows[0]!) : null;
  }

  async listSessions(input: {
    scope: AcpScope;
    role: AcpRole;
    peerId?: string;
    limit: number;
  }): Promise<AcpSessionRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_sessions')}
       WHERE role = $1 AND tenant_id = $2 AND workspace_id = $3
         AND owner_subject_kind = $4 AND owner_subject_id = $5
         AND ($6::text IS NULL OR peer_id = $6)
       ORDER BY updated_at DESC
       LIMIT $7`,
      [
        input.role,
        input.scope.tenantId,
        input.scope.workspaceId,
        input.scope.ownerSubjectKind,
        input.scope.ownerSubjectId,
        input.peerId ?? null,
        input.limit
      ]
    );
    return result.rows.map(rowToSession);
  }

  async adoptSession(input: {
    sessionKey: string;
    scope: AcpScope;
    connectionId: string;
    additionalDirectories: readonly string[];
    now: Date;
  }): Promise<{ outcome: 'adopted' | 'scope-mismatch' | 'missing' | 'closed' }> {
    const result = await this.pool.query(
      `UPDATE ${this.table('acp_sessions')}
         SET connection_id = $2, additional_directories = $3, updated_at = $4
       WHERE session_key = $1 AND state = 'active'
         AND tenant_id = $5 AND workspace_id = $6
         AND owner_subject_kind = $7 AND owner_subject_id = $8
       RETURNING *`,
      [
        input.sessionKey,
        input.connectionId,
        [...input.additionalDirectories],
        input.now,
        input.scope.tenantId,
        input.scope.workspaceId,
        input.scope.ownerSubjectKind,
        input.scope.ownerSubjectId
      ]
    );
    if (result.rows.length > 0) return { outcome: 'adopted' };
    const probe = await this.disambiguateSession(input.sessionKey, input.scope);
    if (probe === 'closed') return { outcome: 'closed' };
    if (probe === 'missing') return { outcome: 'missing' };
    if (probe === 'scope-mismatch') return { outcome: 'scope-mismatch' };
    return { outcome: 'missing' };
  }

  async closeSession(input: {
    sessionKey: string;
    scope: AcpScope;
    now: Date;
  }): Promise<{ outcome: 'closed' | 'missing' | 'scope-mismatch' }> {
    const result = await this.pool.query(
      `UPDATE ${this.table('acp_sessions')}
         SET state = 'closed', closed_at = $2, updated_at = $2
       WHERE session_key = $1 AND state = 'active'
         AND tenant_id = $3 AND workspace_id = $4
         AND owner_subject_kind = $5 AND owner_subject_id = $6`,
      [
        input.sessionKey,
        input.now,
        input.scope.tenantId,
        input.scope.workspaceId,
        input.scope.ownerSubjectKind,
        input.scope.ownerSubjectId
      ]
    );
    if (result.rowCount && result.rowCount > 0) return { outcome: 'closed' };
    const probe = await this.disambiguateSession(input.sessionKey, input.scope);
    if (probe === 'closed') return { outcome: 'closed' };
    if (probe === 'missing') return { outcome: 'missing' };
    return { outcome: 'scope-mismatch' };
  }

  private async disambiguateSession(
    sessionKey: string,
    scope: AcpScope
  ): Promise<'missing' | 'scope-mismatch' | 'closed' | 'open'> {
    const result = await this.pool.query(
      `SELECT state, tenant_id, workspace_id, owner_subject_kind, owner_subject_id
       FROM ${this.table('acp_sessions')} WHERE session_key = $1`,
      [sessionKey]
    );
    if (result.rows.length === 0) return 'missing';
    const row = result.rows[0]!;
    const sameScope =
      text(row['tenant_id']) === scope.tenantId &&
      text(row['workspace_id']) === scope.workspaceId &&
      text(row['owner_subject_kind']) === scope.ownerSubjectKind &&
      text(row['owner_subject_id']) === scope.ownerSubjectId;
    if (!sameScope) return 'scope-mismatch';
    return text(row['state']) === 'closed' ? 'closed' : 'open';
  }

  /**
   * Atomic turn claim, ONE statement: the sessions row mints turn_seq+1 ONLY
   * when no open turn exists for the session (guarded UPDATE + INSERT
   * ... SELECT). UNIQUE(session_key, turn_seq) plus the guard mean racing
   * replicas can never share a slot or a sequence number.
   */
  async claimTurn(input: {
    sessionKey: string;
    scope: AcpScope;
    connectionId: string;
    role: AcpRole;
    idempotencyKey: string;
    promptDigest: string;
    promptText: string;
    now: Date;
  }): Promise<
    | { outcome: 'claimed'; record: AcpTurnRecord }
    | { outcome: 'busy'; openTurn: AcpTurnRecord }
    | { outcome: 'missing' }
    | { outcome: 'scope-mismatch' }
  > {
    let result;
    try {
      result = await this.pool.query(
        `WITH next_seq AS (
           UPDATE ${this.table('acp_sessions')} s
              SET turn_seq = s.turn_seq + 1, updated_at = $2
            WHERE s.session_key = $1
              AND s.tenant_id = $3 AND s.workspace_id = $4
              AND s.owner_subject_kind = $5 AND s.owner_subject_id = $6
              AND s.state = 'active'
              AND NOT EXISTS (
                SELECT 1 FROM ${this.table('acp_turns')} t
                 WHERE t.session_key = $1 AND t.state = ANY($7::text[])
              )
           RETURNING s.turn_seq
         )
         INSERT INTO ${this.table('acp_turns')}
           (turn_id, session_key, turn_seq, role, connection_id, idempotency_key,
            prompt_digest, prompt_text, state, send_attempts, created_at, updated_at)
         SELECT $8, $1, next_seq.turn_seq, $9, $10, $11, $12, $13, 'pending', 0, $2, $2
           FROM next_seq
         RETURNING *`,
        [
          input.sessionKey,
          input.now,
          input.scope.tenantId,
          input.scope.workspaceId,
          input.scope.ownerSubjectKind,
          input.scope.ownerSubjectId,
          [...OPEN_TURN_STATES],
          newEntityId(),
          input.role,
          input.connectionId,
          input.idempotencyKey,
          input.promptDigest,
          input.promptText
        ]
      );
    } catch (error) {
      const pgError = error as { code?: string };
      if (pgError.code !== '23505') throw error;
      // A racing replica won a unique constraint (one-open-per-session, turn
      // seq or idempotency key — see P25c-schema.sql): the winner's turn is
      // the authority; surface it as busy instead of a crashed claim.
      const byKey = await this.pool.query(
        `SELECT * FROM ${this.table('acp_turns')}
         WHERE session_key = $1 AND idempotency_key = $2
         ORDER BY turn_seq DESC LIMIT 1`,
        [input.sessionKey, input.idempotencyKey]
      );
      if (byKey.rows.length > 0) return { outcome: 'busy', openTurn: rowToTurn(byKey.rows[0]!) };
      throw error;
    }
    if (result.rows.length > 0) return { outcome: 'claimed', record: rowToTurn(result.rows[0]!) };
    const session = await this.disambiguateSession(input.sessionKey, input.scope);
    if (session === 'missing') return { outcome: 'missing' };
    if (session === 'scope-mismatch') return { outcome: 'scope-mismatch' };
    if (session === 'closed') return { outcome: 'missing' };
    const open = await this.pool.query(
      `SELECT * FROM ${this.table('acp_turns')}
       WHERE session_key = $1 AND state = ANY($2::text[])
       ORDER BY turn_seq DESC LIMIT 1`,
      [input.sessionKey, [...OPEN_TURN_STATES]]
    );
    if (open.rows.length === 0) return { outcome: 'missing' };
    return { outcome: 'busy', openTurn: rowToTurn(open.rows[0]!) };
  }

  async getTurn(turnId: string): Promise<AcpTurnRecord | null> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_turns')} WHERE turn_id = $1`,
      [turnId]
    );
    return result.rows.length > 0 ? rowToTurn(result.rows[0]!) : null;
  }

  async findTurnByKey(input: {
    sessionKey: string;
    idempotencyKey: string;
  }): Promise<AcpTurnRecord | null> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_turns')}
       WHERE session_key = $1 AND idempotency_key = $2
       ORDER BY turn_seq DESC LIMIT 1`,
      [input.sessionKey, input.idempotencyKey]
    );
    return result.rows.length > 0 ? rowToTurn(result.rows[0]!) : null;
  }

  async getTurnBySeq(sessionKey: string, turnSeq: number): Promise<AcpTurnRecord | null> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_turns')}
       WHERE session_key = $1 AND turn_seq = $2`,
      [sessionKey, turnSeq]
    );
    return result.rows.length > 0 ? rowToTurn(result.rows[0]!) : null;
  }

  async listTurns(sessionKey: string): Promise<AcpTurnRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_turns')}
       WHERE session_key = $1 ORDER BY turn_seq ASC`,
      [sessionKey]
    );
    return result.rows.map(rowToTurn);
  }

  async listOpenTurns(input: { role: AcpRole; scope?: AcpScope }): Promise<AcpTurnRecord[]> {
    const result = await this.pool.query(
      `SELECT t.* FROM ${this.table('acp_turns')} t
         JOIN ${this.table('acp_sessions')} s ON s.session_key = t.session_key
        WHERE t.role = $1 AND t.state = ANY($2::text[])
          AND ($3::text IS NULL OR (s.tenant_id = $3 AND s.workspace_id = $4
               AND s.owner_subject_kind = $5 AND s.owner_subject_id = $6))
        ORDER BY t.created_at ASC`,
      [
        input.role,
        [...OPEN_TURN_STATES],
        input.scope?.tenantId ?? null,
        input.scope?.workspaceId ?? null,
        input.scope?.ownerSubjectKind ?? null,
        input.scope?.ownerSubjectId ?? null
      ]
    );
    return result.rows.map(rowToTurn);
  }

  /**
   * Patch update: absent fields keep their stored value (COALESCE). The
   * adapter's flows set each field at most once (claim → bind → settle), so
   * no flow ever needs to clear a previously set value back to NULL.
   */
  async updateTurn(input: {
    turnId: string;
    state?: AcpTurnState;
    runId?: string;
    idempotencyKey?: string;
    historyDigest?: string | null;
    stopReason?: AcpStopReason | null;
    sendAttempts?: number;
    unknownReason?: 'stream-break' | 'process-exit' | 'timeout' | null;
    outputText?: string | null;
    failureDetail?: string | null;
    now: Date;
  }): Promise<AcpTurnRecord | null> {
    const result = await this.pool.query(
      `UPDATE ${this.table('acp_turns')} SET
          updated_at = $2,
          state = COALESCE($3, state),
          run_id = COALESCE($4, run_id),
          idempotency_key = COALESCE($5, idempotency_key),
          history_digest = COALESCE($6, history_digest),
          stop_reason = COALESCE($7, stop_reason),
          send_attempts = COALESCE($8, send_attempts),
          unknown_reason = COALESCE($9, unknown_reason),
          output_text = COALESCE($10, output_text),
          failure_detail = COALESCE($11, failure_detail)
        WHERE turn_id = $1
        RETURNING *`,
      [
        input.turnId,
        input.now,
        input.state ?? null,
        input.runId ?? null,
        input.idempotencyKey ?? null,
        input.historyDigest ?? null,
        input.stopReason ?? null,
        input.sendAttempts ?? null,
        input.unknownReason ?? null,
        input.outputText ?? null,
        input.failureDetail ?? null
      ]
    );
    return result.rows.length > 0 ? rowToTurn(result.rows[0]!) : null;
  }

  /** Conditional UPDATE: exactly one claimant flips send_attempts 0→1. */
  async claimOutboundSend(input: {
    turnId: string;
    now: Date;
  }): Promise<
    | { outcome: 'claimed'; record: AcpTurnRecord }
    | { outcome: 'already-sent'; record: AcpTurnRecord }
    | { outcome: 'missing' }
  > {
    const result = await this.pool.query(
      `UPDATE ${this.table('acp_turns')}
         SET send_attempts = 1,
             state = CASE WHEN state = 'pending' THEN 'running' ELSE state END,
             updated_at = $2
       WHERE turn_id = $1 AND send_attempts = 0
       RETURNING *`,
      [input.turnId, input.now]
    );
    if (result.rows.length > 0) return { outcome: 'claimed', record: rowToTurn(result.rows[0]!) };
    const existing = await this.pool.query(
      `SELECT * FROM ${this.table('acp_turns')} WHERE turn_id = $1`,
      [input.turnId]
    );
    if (existing.rows.length === 0) return { outcome: 'missing' };
    return { outcome: 'already-sent', record: rowToTurn(existing.rows[0]!) };
  }

  async recordPermissionRequest(input: {
    role: AcpRole;
    connectionId: string;
    peerId: string;
    sessionId: string;
    turnId: string | null;
    toolCallId: string;
    options: readonly AcpPermissionOptionView[];
    now: Date;
  }): Promise<AcpPermissionRequestRecord> {
    const requestId = newEntityId();
    const result = await this.pool.query(
      `INSERT INTO ${this.table('acp_permission_requests')}
         (request_id, role, connection_id, peer_id, session_id, turn_id,
          tool_call_id, options, outcome, late, created_at, decided_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'pending',false,$9,NULL)
       RETURNING *`,
      [
        requestId,
        input.role,
        input.connectionId,
        input.peerId,
        input.sessionId,
        input.turnId,
        input.toolCallId,
        JSON.stringify(input.options),
        input.now
      ]
    );
    return rowToPermission(result.rows[0]!);
  }

  async settlePermissionRequest(input: {
    requestId: string;
    outcome: 'selected' | 'cancelled';
    selectedOptionId: string | null;
    late: boolean;
    now: Date;
  }): Promise<{
    outcome: 'settled' | 'late' | 'missing' | 'already-settled';
    record: AcpPermissionRequestRecord | null;
  }> {
    const result = await this.pool.query(
      `UPDATE ${this.table('acp_permission_requests')}
         SET outcome = CASE WHEN $2::boolean THEN 'late' ELSE $3 END,
             late = $2,
             selected_option_id = $4,
             decided_at = $5
       WHERE request_id = $1 AND outcome = 'pending'
       RETURNING *`,
      [input.requestId, input.late, input.outcome, input.selectedOptionId, input.now]
    );
    if (result.rows.length > 0)
      return {
        outcome: input.late ? 'late' : 'settled',
        record: rowToPermission(result.rows[0]!)
      };
    const existing = await this.pool.query(
      `SELECT * FROM ${this.table('acp_permission_requests')} WHERE request_id = $1`,
      [input.requestId]
    );
    if (existing.rows.length === 0) return { outcome: 'missing', record: null };
    return { outcome: 'already-settled', record: rowToPermission(existing.rows[0]!) };
  }

  async listOpenPermissionRequests(connectionId: string): Promise<AcpPermissionRequestRecord[]> {
    const result = await this.pool.query(
      `SELECT * FROM ${this.table('acp_permission_requests')}
       WHERE connection_id = $1 AND outcome = 'pending' ORDER BY created_at ASC`,
      [connectionId]
    );
    return result.rows.map(rowToPermission);
  }
}
