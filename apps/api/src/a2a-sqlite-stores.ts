/**
 * A2A 协议存储（SQLite 方言，本地 personal/local 集成实测件）。
 *
 * 背景：生产 A2A 协议栈（packages/protocol-a2a/src/pg.ts）的 PgA2AProtocolStore /
 * PgA2APeerApprovalStore 面向 PostgreSQL（$N 占位符、::type 转换、jsonb）。本地桌面壳
 * （local-entry）使用 node:sqlite（? 占位符、无类型转换），因此按仓库既有模式
 * （各域均有 SQLite 方言存储）提供本实现：与 pg.ts 逐列、逐语义对齐，仅改写 SQL 方言
 * （? 占位、0/1 布尔、TEXT 日期），行映射对布尔列做 !! 归一。DDL 见
 * docs/local-integration/a2a-schema.sqlite.sql（由 0045_protocol_a2a.sql 适配，已应用）。
 *
 * 授权边界说明（如实标注）：本存储不是新的授权逻辑——出站委托仍由
 * A2APeerApprovalStore.getPeerApproval + isPeerApprovalLive 判定，远端读取由
 * A2AOutboundService.getTask 逐次重校验意图归属。本实现仅提供与生产同构的持久化事实层。
 */

import { newEntityId } from '@keeco/ids';
import type { SqliteDatabase, SqliteValue } from '@keeco/storage';
import type {
  A2AInboundIntentRecord,
  A2AOutboundIntentRecord,
  A2APeerCardRecord,
  A2AProtocolStoreSnapshot,
  A2ATaskBindingRecord,
  A2AWireTaskState,
  A2APeerApprovalRecord,
  A2APeerApprovalStore,
  A2AProtocolStore,
  ApprovePeerInput,
  BindTaskInput,
  InboundIntentOutcome,
  ListInboundFilter,
  OutboundIntentOutcome,
  PeerApprovalKey,
  RevokePeerInput,
  UpdatePeerInput
} from '@keeco/protocol-a2a';

type Row = Record<string, unknown>;

/** 与 @keeco/protocol-a2a types.ts 同构（该类型未从包索引导出，本地声明以符合接口结构）。 */
interface A2AObservationCursorRecord {
  readonly peerId: string;
  readonly cursor: string;
  readonly updatedAt: Date;
}


function text(value: unknown): string {
  return typeof value === 'string' ? value : String(value ?? '');
}

function nullableText(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function iso(value: unknown): Date {
  return value instanceof Date ? value : new Date(String(value));
}

function boolOf(value: unknown): boolean {
  return value === true || value === 1 || value === '1';
}

function rowToInbound(row: Row): A2AInboundIntentRecord {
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
    state: text(row['state']) as A2AInboundIntentRecord['state'],
    refusalReason: nullableText(row['refusal_reason']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at'])
  };
}

function rowToBinding(row: Row): A2ATaskBindingRecord {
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

function rowToOutbound(row: Row): A2AOutboundIntentRecord {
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
    state: text(row['state']) as A2AOutboundIntentRecord['state'],
    remoteState: nullableText(row['remote_state']) as A2AWireTaskState | null,
    remoteTerminal: boolOf(row['remote_terminal']),
    cancelRequested: boolOf(row['cancel_requested']),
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

function rowToPeerCard(row: Row): A2APeerCardRecord {
  return {
    peerId: text(row['peer_id']),
    cardJson:
      row['card_json'] === null || row['card_json'] === undefined
        ? null
        : JSON.parse(String(row['card_json'])),
    cardVersion: text(row['card_version']),
    credentialRef: nullableText(row['credential_ref']),
    baseUrl: text(row['base_url']),
    observedAt: iso(row['observed_at'])
  };
}

function rowToCursor(row: Row): A2AObservationCursorRecord {
  return {
    peerId: text(row['peer_id']),
    cursor: text(row['cursor']),
    updatedAt: iso(row['updated_at'])
  };
}

function rowToApproval(row: Row): A2APeerApprovalRecord {
  return {
    peerId: text(row['peer_id']),
    tenantId: text(row['tenant_id']),
    workspaceId: text(row['workspace_id']),
    cardJson:
      row['card_json'] === null || row['card_json'] === undefined
        ? null
        : JSON.parse(String(row['card_json'])),
    cardVersion: text(row['card_version']),
    baseUrl: text(row['base_url']),
    credentialRef: nullableText(row['credential_ref']),
    revision: typeof row['revision'] === 'number' ? row['revision'] : 0,
    enabled: boolOf(row['enabled']),
    revokedAt: row['revoked_at'] === null ? null : iso(row['revoked_at']),
    approvedBy: text(row['approved_by']),
    createdAt: iso(row['created_at']),
    updatedAt: iso(row['updated_at'])
  };
}

/** 与 pg.ts 完全同构的协议事实存储（SQLite 方言）。 */
export class SqliteA2AProtocolStore implements A2AProtocolStore {
  private readonly db: SqliteDatabase;

  constructor(db: SqliteDatabase) {
    this.db = db;
  }

  private async query(sql: string, values: readonly unknown[] = []): Promise<Row[]> {
    const result = await this.db.query(
      sql,
      values.map((v) => (v instanceof Date ? v.toISOString() : v)) as SqliteValue[]
    );
    return result.rows;
  }

  async recordInboundIntent(
    input: Parameters<A2AProtocolStore['recordInboundIntent']>[0]
  ): Promise<InboundIntentOutcome> {
    const inserted = await this.query(
      `INSERT INTO a2a_inbound_intents (
         intent_id, tenant_id, workspace_id, peer_key, message_id, request_digest,
         agent_key, context_id, local_submit_key, external_task_id, run_id, state,
         refusal_reason, created_at, updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,NULL,NULL,'pending',NULL,?,?)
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
        input.now,
        input.now
      ]
    );
    if (inserted[0]) return { outcome: 'created', record: rowToInbound(inserted[0]) };
    const existing = await this.query(
      `SELECT * FROM a2a_inbound_intents
       WHERE peer_key = ? AND message_id = ? AND agent_key = ?`,
      [input.peerKey, input.messageId, input.agentKey]
    );
    const row = existing[0];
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
    const rows = await this.query(
      `SELECT * FROM a2a_inbound_intents
       WHERE peer_key = ? AND message_id = ? AND agent_key = ?`,
      [input.peerKey, input.messageId, input.agentKey]
    );
    return rows[0] ? rowToInbound(rows[0]) : null;
  }

  async updateInboundIntent(input: {
    intentId: string;
    state: A2AInboundIntentRecord['state'];
    externalTaskId?: string;
    runId?: string;
    refusalReason?: string | null;
    now: Date;
  }): Promise<A2AInboundIntentRecord | null> {
    const rows = await this.query(
      `UPDATE a2a_inbound_intents SET
         state = ?,
         external_task_id = COALESCE(?, external_task_id),
         run_id = COALESCE(?, run_id),
         refusal_reason = COALESCE(?, refusal_reason),
         updated_at = ?
       WHERE intent_id = ?
       RETURNING *`,
      [
        input.state,
        input.externalTaskId ?? null,
        input.runId ?? null,
        input.refusalReason ?? null,
        input.now,
        input.intentId
      ]
    );
    return rows[0] ? rowToInbound(rows[0]) : null;
  }

  async listInboundIntents(filter: ListInboundFilter): Promise<A2AInboundIntentRecord[]> {
    const rows = await this.query(
      `SELECT * FROM a2a_inbound_intents
       WHERE peer_key = ?
         AND (? IS NULL OR agent_key = ?)
         AND (? IS NULL OR context_id = ?)
       ORDER BY created_at ASC
       LIMIT ?`,
      [filter.peerKey, filter.agentKey ?? null, filter.agentKey ?? null, filter.contextId ?? null, filter.contextId ?? null, filter.limit]
    );
    return rows.map(rowToInbound);
  }

  async countRecentInboundIntents(input: {
    tenantId: string;
    peerKey: string;
    since: Date;
  }): Promise<number> {
    const rows = await this.query(
      `SELECT count(*) AS count FROM a2a_inbound_intents
       WHERE tenant_id = ? AND peer_key = ? AND created_at >= ?`,
      [input.tenantId, input.peerKey, input.since]
    );
    return typeof rows[0]?.['count'] === 'number' ? rows[0]['count'] : 0;
  }

  async bindTask(input: BindTaskInput): Promise<
    | { outcome: 'bound'; record: A2ATaskBindingRecord }
    | { outcome: 'exists'; record: A2ATaskBindingRecord }
  > {
    const inserted = await this.query(
      `INSERT INTO a2a_task_bindings (
         external_task_id, external_context_id, run_id, tenant_id, workspace_id,
         owner_subject_id, owner_subject_kind, agent_key, origin_message_id,
         origin_message_text, created_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?)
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
    if (inserted[0]) return { outcome: 'bound', record: rowToBinding(inserted[0]) };
    const existing = await this.query(
      `SELECT * FROM a2a_task_bindings WHERE external_task_id = ?`,
      [input.externalTaskId]
    );
    const row = existing[0];
    if (!row) throw new Error('task binding conflict arbitration failed');
    return { outcome: 'exists', record: rowToBinding(row) };
  }

  async getTaskBinding(externalTaskId: string): Promise<A2ATaskBindingRecord | null> {
    const rows = await this.query(`SELECT * FROM a2a_task_bindings WHERE external_task_id = ?`, [
      externalTaskId
    ]);
    return rows[0] ? rowToBinding(rows[0]) : null;
  }

  async listTaskBindings(input: {
    tenantId: string;
    workspaceId: string;
    ownerSubjectId: string;
    ownerSubjectKind: 'user' | 'service';
    contextId?: string;
    limit: number;
  }): Promise<A2ATaskBindingRecord[]> {
    const rows = await this.query(
      `SELECT * FROM a2a_task_bindings
       WHERE tenant_id = ? AND workspace_id = ? AND owner_subject_id = ?
         AND owner_subject_kind = ?
         AND (? IS NULL OR external_context_id = ?)
       ORDER BY created_at ASC
       LIMIT ?`,
      [
        input.tenantId,
        input.workspaceId,
        input.ownerSubjectId,
        input.ownerSubjectKind,
        input.contextId ?? null,
        input.contextId ?? null,
        input.limit
      ]
    );
    return rows.map(rowToBinding);
  }

  async recordOutboundIntent(
    input: Parameters<A2AProtocolStore['recordOutboundIntent']>[0]
  ): Promise<OutboundIntentOutcome> {
    const inserted = await this.query(
      `INSERT INTO a2a_outbound_intents (
         intent_id, peer_id, message_id, tenant_id, workspace_id, owner_subject_id,
         owner_subject_kind, scope_key, request_digest, local_submit_key, context_id,
         remote_task_id, state, remote_state, remote_terminal, cancel_requested,
         unknown_reason, failure_detail, send_attempts, created_at, updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL,'intended',NULL,0,0,NULL,NULL,0,?,?)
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
        input.now,
        input.now
      ]
    );
    if (inserted[0]) return { outcome: 'created', record: rowToOutbound(inserted[0]) };
    const existing = await this.query(
      `SELECT * FROM a2a_outbound_intents
       WHERE peer_id = ? AND message_id = ? AND scope_key = ?`,
      [input.peerId, input.messageId, input.scopeKey]
    );
    const row = existing[0];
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
    const rows = await this.query(
      `SELECT * FROM a2a_outbound_intents
       WHERE peer_id = ? AND message_id = ? AND scope_key = ?`,
      [input.peerId, input.messageId, input.scopeKey]
    );
    return rows[0] ? rowToOutbound(rows[0]) : null;
  }

  async claimOutboundSend(input: {
    intentId: string;
    now: Date;
  }): Promise<{ claimed: boolean; record: A2AOutboundIntentRecord | null }> {
    const claimed = await this.query(
      `UPDATE a2a_outbound_intents SET
         state = 'sent',
         send_attempts = send_attempts + 1,
         updated_at = ?
       WHERE intent_id = ? AND state = 'intended' AND send_attempts = 0
       RETURNING *`,
      [input.now, input.intentId]
    );
    if (claimed[0]) return { claimed: true, record: rowToOutbound(claimed[0]) };
    const existing = await this.query(`SELECT * FROM a2a_outbound_intents WHERE intent_id = ?`, [
      input.intentId
    ]);
    return { claimed: false, record: existing[0] ? rowToOutbound(existing[0]) : null };
  }

  async updateOutboundIntent(input: {
    intentId: string;
    state?: A2AOutboundIntentRecord['state'];
    remoteTaskId?: string;
    remoteState?: A2AWireTaskState | null;
    remoteTerminal?: boolean;
    cancelRequested?: boolean;
    unknownReason?: A2AOutboundIntentRecord['unknownReason'];
    failureDetail?: string | null;
    now: Date;
  }): Promise<A2AOutboundIntentRecord | null> {
    const sets: string[] = [];
    const values: unknown[] = [];
    const add = (column: string, value: unknown): void => {
      sets.push(`${column} = ?`);
      values.push(value);
    };
    if (input.state !== undefined) add('state', input.state);
    if (input.remoteTaskId !== undefined) add('remote_task_id', input.remoteTaskId);
    if (input.remoteState !== undefined) add('remote_state', input.remoteState);
    if (input.remoteTerminal !== undefined)
      add('remote_terminal', input.remoteTerminal ? 1 : 0);
    if (input.cancelRequested !== undefined)
      add('cancel_requested', input.cancelRequested ? 1 : 0);
    if (input.unknownReason !== undefined) add('unknown_reason', input.unknownReason);
    if (input.failureDetail !== undefined) add('failure_detail', input.failureDetail);
    add('updated_at', input.now);
    values.push(input.intentId);
    const rows = await this.query(
      `UPDATE a2a_outbound_intents SET ${sets.join(', ')} WHERE intent_id = ? RETURNING *`,
      values
    );
    return rows[0] ? rowToOutbound(rows[0]) : null;
  }

  async listOutboundIntents(input: {
    peerId?: string;
    scopeKey?: string;
    state?: A2AOutboundIntentRecord['state'];
    limit: number;
  }): Promise<A2AOutboundIntentRecord[]> {
    const rows = await this.query(
      `SELECT * FROM a2a_outbound_intents
       WHERE (? IS NULL OR peer_id = ?)
         AND (? IS NULL OR scope_key = ?)
         AND (? IS NULL OR state = ?)
       ORDER BY created_at ASC
       LIMIT ?`,
      [
        input.peerId ?? null,
        input.peerId ?? null,
        input.scopeKey ?? null,
        input.scopeKey ?? null,
        input.state ?? null,
        input.state ?? null,
        input.limit
      ]
    );
    return rows.map(rowToOutbound);
  }

  async findOutboundIntentsByRemoteTask(input: {
    peerId: string;
    remoteTaskId: string;
    scopeKey?: string;
  }): Promise<A2AOutboundIntentRecord[]> {
    const rows = await this.query(
      `SELECT * FROM a2a_outbound_intents
       WHERE peer_id = ? AND remote_task_id = ?
         AND (? IS NULL OR scope_key = ?)
       ORDER BY created_at ASC`,
      [input.peerId, input.remoteTaskId, input.scopeKey ?? null, input.scopeKey ?? null]
    );
    return rows.map(rowToOutbound);
  }

  async findOutboundIntentsByContext(input: {
    peerId: string;
    contextId: string;
    scopeKey?: string;
  }): Promise<A2AOutboundIntentRecord[]> {
    const rows = await this.query(
      `SELECT * FROM a2a_outbound_intents
       WHERE peer_id = ? AND context_id = ?
         AND (? IS NULL OR scope_key = ?)
       ORDER BY created_at ASC`,
      [input.peerId, input.contextId, input.scopeKey ?? null, input.scopeKey ?? null]
    );
    return rows.map(rowToOutbound);
  }

  async upsertPeerCard(
    record: Omit<A2APeerCardRecord, 'observedAt'> & { observedAt?: Date }
  ): Promise<A2APeerCardRecord> {
    const rows = await this.query(
      `INSERT INTO a2a_peer_cards (peer_id, card_json, card_version, credential_ref, base_url, observed_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (peer_id) DO UPDATE SET
         card_json = excluded.card_json,
         card_version = excluded.card_version,
         credential_ref = excluded.credential_ref,
         base_url = excluded.base_url,
         observed_at = excluded.observed_at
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
    const row = rows[0];
    if (!row) throw new Error('peer card upsert returned no row');
    return rowToPeerCard(row);
  }

  async getPeerCard(peerId: string): Promise<A2APeerCardRecord | null> {
    const rows = await this.query(`SELECT * FROM a2a_peer_cards WHERE peer_id = ?`, [peerId]);
    return rows[0] ? rowToPeerCard(rows[0]) : null;
  }

  async getObservationCursor(peerId: string): Promise<A2AObservationCursorRecord | null> {
    const rows = await this.query(`SELECT * FROM a2a_observation_cursors WHERE peer_id = ?`, [
      peerId
    ]);
    return rows[0] ? rowToCursor(rows[0]) : null;
  }

  async setObservationCursor(input: {
    peerId: string;
    cursor: string;
    now: Date;
  }): Promise<A2AObservationCursorRecord> {
    const rows = await this.query(
      `INSERT INTO a2a_observation_cursors (peer_id, cursor, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT (peer_id) DO UPDATE SET cursor = excluded.cursor, updated_at = excluded.updated_at
       RETURNING *`,
      [input.peerId, input.cursor, input.now]
    );
    const row = rows[0];
    if (!row) throw new Error('observation cursor upsert returned no row');
    return rowToCursor(row);
  }

  async snapshot(): Promise<A2AProtocolStoreSnapshot> {
    const rows = await this.query(
      `SELECT
         (SELECT COUNT(*) FROM a2a_inbound_intents) AS inbound,
         (SELECT COUNT(*) FROM a2a_task_bindings) AS bindings,
         (SELECT COUNT(*) FROM a2a_outbound_intents) AS outbound,
         (SELECT COUNT(*) FROM a2a_peer_cards) AS cards`
    );
    const row = rows[0];
    return {
      inboundIntents: typeof row?.['inbound'] === 'number' ? row['inbound'] : 0,
      taskBindings: typeof row?.['bindings'] === 'number' ? row['bindings'] : 0,
      outboundIntents: typeof row?.['outbound'] === 'number' ? row['outbound'] : 0,
      peerCards: typeof row?.['cards'] === 'number' ? row['cards'] : 0
    };
  }

  async close(): Promise<void> {
    // 数据库归宿主所有，宿主负责关闭。
  }
}

/** 已审批 peer 目录（SQLite 方言，与 PgA2APeerApprovalStore 语义对齐）。 */
export class SqliteA2APeerApprovalStore implements A2APeerApprovalStore {
  private readonly db: SqliteDatabase;

  constructor(db: SqliteDatabase) {
    this.db = db;
  }

  private async query(sql: string, values: readonly unknown[] = []): Promise<Row[]> {
    const result = await this.db.query(
      sql,
      values.map((v) => (v instanceof Date ? v.toISOString() : v)) as SqliteValue[]
    );
    return result.rows;
  }

  async approvePeer(input: ApprovePeerInput): Promise<A2APeerApprovalRecord> {
    // 相同事实且仍有效 → 幂等返回（不 bump revision）；任何变更（含重新批准已吊销
    // 的 peer）都 bump revision。与 pg.ts 语义一致，分两步完成（本地单进程原子足够）。
    const existing = await this.getPeerApproval({
      peerId: input.peerId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId
    });
    if (existing && existing.cardVersion === input.cardVersion && existing.baseUrl === input.baseUrl
      && existing.credentialRef === input.credentialRef && existing.enabled && existing.revokedAt === null) {
      return existing;
    }
    const rows = await this.query(
      `INSERT INTO a2a_approved_peers (
         peer_id, tenant_id, workspace_id, card_json, card_version, base_url,
         credential_ref, revision, enabled, revoked_at, approved_by, created_at, updated_at
       ) VALUES (?,?,?,?,?,?,?,1,1,NULL,?,?,?)
       ON CONFLICT (tenant_id, workspace_id, peer_id) DO UPDATE SET
         card_json = excluded.card_json,
         card_version = excluded.card_version,
         base_url = excluded.base_url,
         credential_ref = excluded.credential_ref,
         revision = a2a_approved_peers.revision + 1,
         enabled = 1,
         revoked_at = NULL,
         approved_by = excluded.approved_by,
         updated_at = excluded.updated_at
       RETURNING *`,
      [
        input.peerId,
        input.tenantId,
        input.workspaceId,
        JSON.stringify(input.cardJson),
        input.cardVersion,
        input.baseUrl,
        input.credentialRef,
        input.approvedBy,
        input.now.toISOString(),
        input.now.toISOString()
      ]
    );
    const row = rows[0];
    if (!row) throw new Error('a2a sqlite peer approvals: approve arbitration failed');
    return rowToApproval(row);
  }

  async updatePeer(input: UpdatePeerInput): Promise<A2APeerApprovalRecord | null> {
    const sets: string[] = ['revision = revision + 1', 'updated_at = ?'];
    const values: SqliteValue[] = [input.now.toISOString()];
    if (input.cardJson !== undefined) {
      sets.push('card_json = ?');
      values.push(JSON.stringify(input.cardJson));
    }
    if (input.cardVersion !== undefined) {
      sets.push('card_version = ?');
      values.push(input.cardVersion);
    }
    if (input.baseUrl !== undefined) {
      sets.push('base_url = ?');
      values.push(input.baseUrl);
    }
    if (input.credentialRef !== undefined) {
      sets.push('credential_ref = ?');
      values.push(input.credentialRef);
    }
    if (input.enabled !== undefined) {
      sets.push('enabled = ?');
      values.push(input.enabled ? 1 : 0);
    }
    values.push(input.peerId, input.tenantId, input.workspaceId);
    const rows = await this.query(
      `UPDATE a2a_approved_peers SET ${sets.join(', ')}
       WHERE peer_id = ? AND tenant_id = ? AND workspace_id = ?
       RETURNING *`,
      values
    );
    return rows[0] ? rowToApproval(rows[0]) : null;
  }

  async revokePeer(input: RevokePeerInput): Promise<boolean> {
    const rows = await this.query(
      `UPDATE a2a_approved_peers SET
         enabled = 0,
         revoked_at = ?,
         revision = revision + 1,
         updated_at = ?
       WHERE peer_id = ? AND tenant_id = ? AND workspace_id = ? AND revoked_at IS NULL
       RETURNING 1`,
      [input.now.toISOString(), input.now.toISOString(), input.peerId, input.tenantId, input.workspaceId]
    );
    return rows.length > 0;
  }

  async getPeerApproval(key: PeerApprovalKey): Promise<A2APeerApprovalRecord | null> {
    const rows = await this.query(
      `SELECT * FROM a2a_approved_peers
       WHERE peer_id = ? AND tenant_id = ? AND workspace_id = ?`,
      [key.peerId, key.tenantId, key.workspaceId]
    );
    return rows[0] ? rowToApproval(rows[0]) : null;
  }

  async listPeerApprovals(scope: {
    tenantId: string;
    workspaceId: string;
  }): Promise<A2APeerApprovalRecord[]> {
    const rows = await this.query(
      `SELECT * FROM a2a_approved_peers
       WHERE tenant_id = ? AND workspace_id = ?
       ORDER BY updated_at DESC`,
      [scope.tenantId, scope.workspaceId]
    );
    return rows.map(rowToApproval);
  }
}
