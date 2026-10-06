/**
 * PostgreSQL core-memory stores (P16 batch 2), ported from the legacy Go
 * repositories `identity/repository/postgres/core_memory.go`,
 * `agent/repository/postgres/core_memory.go` and
 * `orchestration/repository/postgres/core_memory.go`. Statements keep the
 * legacy shape (core_memory_patch CAS, RETURNING document scans, private
 * stripping via `memory-'private'`) while targeting this platform's tables:
 * identity_tenants / identity_users / agents / collaborations. Documented
 * deviations:
 * - tenant memory lives in the new minimal identity_tenants table, seeded
 *   lazily with the tenant id as its label (no legacy tenants table here);
 * - the team layer is empty (no teams concept in this platform);
 * - legacy `NOT deleted` predicates are dropped (no deleted flags here);
 * - the agent-grant UNION branch is dropped (no agent_grants table here);
 * - collaboration event rows use this platform's (collaboration_id, seq)
 *   schema with MAX(seq)+1 allocation and no actor columns; the payload stays
 *   the legacy {"revision": n} shape under type "collaboration.memory.updated".
 */
import type { Pool, QueryResultRow } from 'pg';
import {
  decodeCoreMemoryValue,
  isValidCoreMemoryConsolidation,
  isValidCoreMemoryUpdate,
  type CoreMemoryAgentStore,
  type CoreMemoryConsolidationRequest,
  type CoreMemoryDocument,
  type CoreMemoryEntityType,
  type CoreMemoryIdentitySnapshot,
  type CoreMemoryIdentityStore,
  type CoreMemoryUpdateRequest
} from './corememory.js';
import { MemoryError } from './types.js';

/** Legacy service.CollaborationMemoryUpdatedEvent. */
export const COLLABORATION_MEMORY_UPDATED_EVENT = 'collaboration.memory.updated';

/** Legacy service.Actor subset the memory stores need. */
export interface CoreMemoryActor {
  readonly tenantId: string;
  readonly userId: string;
}

interface DocumentRow extends QueryResultRow {
  entity_type: CoreMemoryEntityType;
  id: string;
  label: string;
  created_by: string;
  memory: unknown;
}

function toDocument(row: DocumentRow, privateRequired: boolean): CoreMemoryDocument {
  return {
    entityType: row.entity_type,
    entityId: row.id,
    label: row.label,
    createdBy: row.created_by,
    memory: decodeCoreMemoryValue(row.memory, privateRequired)
  };
}

/** Legacy identity CoreMemoryRepository port. */
export class PgCoreMemoryIdentityStore implements CoreMemoryIdentityStore {
  constructor(private readonly pool: Pool) {}

  /**
   * Deviation from legacy: the legacy tenants row is provisioned by tenant
   * onboarding; this platform has no tenant admin surface yet, so the anchor
   * row is seeded lazily with the tenant id as its honest label.
   */
  private async ensureTenant(tenantId: string): Promise<void> {
    await this.pool.query(
      'INSERT INTO identity_tenants (id, name) VALUES ($1, $1) ON CONFLICT (id) DO NOTHING',
      [tenantId]
    );
  }

  async snapshot(
    tenantId: string,
    viewerUserId: string,
    userIds: readonly string[]
  ): Promise<CoreMemoryIdentitySnapshot> {
    await this.ensureTenant(tenantId);
    const tenantResult = await this.pool.query<DocumentRow>(
      `SELECT 'tenant' AS entity_type, id, name AS label, '' AS created_by, memory
       FROM identity_tenants WHERE id=$1`,
      [tenantId]
    );
    const tenantRow = tenantResult.rows[0];
    if (!tenantRow) {
      throw new MemoryError('core_memory_unavailable', 'Core memory is unavailable.');
    }
    // Team layer: no teams concept in this platform — always empty.
    const userResult = await this.pool.query<DocumentRow>(
      `SELECT 'user' AS entity_type, id, display_name AS label, '' AS created_by,
         CASE WHEN id=$3 THEN memory ELSE memory-'private' END AS memory
       FROM identity_users
       WHERE tenant_id=$1 AND id=ANY($2::text[])
       ORDER BY display_name,id`,
      [tenantId, userIds, viewerUserId]
    );
    return {
      tenant: toDocument(tenantRow, false),
      teams: [],
      users: userResult.rows.map((row) => toDocument(row, false))
    };
  }

  async update(request: CoreMemoryUpdateRequest): Promise<CoreMemoryDocument> {
    if (!isValidCoreMemoryUpdate(request)) {
      throw new MemoryError('core_memory_update_invalid', 'Core memory update is invalid.');
    }
    let sql: string;
    let privateRequired = false;
    switch (request.entityType) {
      case 'tenant':
        if (request.section !== 'text' || request.entityId !== request.tenantId) {
          throw new MemoryError('core_memory_target_invalid', 'Core memory target is invalid.');
        }
        await this.ensureTenant(request.tenantId);
        sql = `UPDATE identity_tenants SET memory=core_memory_patch(memory,$3,$4,$5,$6),updated_at=$7
          WHERE id=$1 AND id=$2 AND (memory->>'revision')::bigint=$5
          RETURNING 'tenant' AS entity_type,id,name AS label,'' AS created_by,memory`;
        break;
      case 'team':
        // No teams concept in this platform; the service never routes here.
        throw new MemoryError('core_memory_target_invalid', 'Core memory target is invalid.');
      case 'user':
        privateRequired = true;
        sql = `UPDATE identity_users SET memory=core_memory_patch(memory,$3,$4,$5,$6),updated_at=$7
          WHERE tenant_id=$1 AND id=$2 AND (memory->>'revision')::bigint=$5
          RETURNING 'user' AS entity_type,id,display_name AS label,'' AS created_by,memory`;
        break;
      default:
        throw new MemoryError('core_memory_target_invalid', 'Core memory target is invalid.');
    }
    const result = await this.pool.query<DocumentRow>(sql, [
      request.tenantId,
      request.entityId,
      request.section,
      request.text,
      request.expectedRevision,
      request.updatedAt.toISOString(),
      request.updatedAt
    ]);
    const row = result.rows[0];
    if (!row) {
      throw new MemoryError(
        'core_memory_revision_conflict',
        'Core memory changed before this update was saved.'
      );
    }
    return toDocument(row, privateRequired);
  }
}

/** Legacy agent Repository core-memory port. */
export class PgCoreMemoryAgentStore implements CoreMemoryAgentStore {
  constructor(private readonly pool: Pool) {}

  async snapshot(tenantId: string, principalIds: readonly string[]): Promise<CoreMemoryDocument[]> {
    const result = await this.pool.query<DocumentRow>(
      `SELECT 'agent' AS entity_type, agent.id,
         COALESCE(NULLIF(BTRIM(draft.spec->'metadata'->>'name'),''),agent.name) AS label,
         agent.created_by, agent.memory
       FROM agents agent
       LEFT JOIN agent_drafts draft ON draft.tenant_id=agent.tenant_id AND draft.agent_id=agent.id
       WHERE agent.tenant_id=$1 AND agent.id=ANY($2::text[])
       ORDER BY 3,agent.id`,
      [tenantId, principalIds]
    );
    return result.rows.map((row) => toDocument(row, false));
  }

  async update(request: CoreMemoryUpdateRequest): Promise<CoreMemoryDocument> {
    if (
      !isValidCoreMemoryUpdate(request) ||
      request.entityType !== 'agent' ||
      request.section !== 'text' ||
      request.updatedBy === ''
    ) {
      throw new MemoryError('agent_memory_update_invalid', 'Agent memory update is invalid.');
    }
    const result = await this.pool.query<DocumentRow>(
      `UPDATE agents
       SET memory=core_memory_patch(memory,$3,$4,$5,$6),updated_by=$7,updated_at=$8
       WHERE tenant_id=$1 AND id=$2
         AND (memory->>'revision')::bigint=$5
       RETURNING 'agent' AS entity_type,id,name AS label,created_by,memory`,
      [
        request.tenantId,
        request.entityId,
        request.section,
        request.text,
        request.expectedRevision,
        request.updatedAt.toISOString(),
        request.updatedBy,
        request.updatedAt
      ]
    );
    const row = result.rows[0];
    if (!row) {
      throw new MemoryError(
        'agent_memory_revision_conflict',
        'Agent memory changed before this update was saved.'
      );
    }
    return toDocument(row, false);
  }
}

/** Legacy orchestration CollaborationRepository core-memory port. */
export class PgCoreMemoryCollaborationStore {
  constructor(private readonly pool: Pool) {}

  async getCollaborationMemory(
    actor: CoreMemoryActor,
    collaborationId: string
  ): Promise<CoreMemoryDocument> {
    const result = await this.pool.query<DocumentRow>(
      `SELECT 'collaboration' AS entity_type, collaboration.id,
         collaboration.title AS label, '' AS created_by, collaboration.memory
       FROM sessions collaboration
       JOIN session_memberships member ON member.session_id=collaboration.id AND member.tenant_id=collaboration.tenant_id
       WHERE collaboration.tenant_id=$1 AND collaboration.id=COALESCE((SELECT session_id FROM session_aliases WHERE tenant_id=$1 AND source_kind='collaboration' AND source_id=$2),$2)
         AND member.principal_type='human' AND member.principal_id=$3
         AND member.status='active' AND (member.history_grant OR member.role='owner')`,
      [actor.tenantId, collaborationId, actor.userId]
    );
    const row = result.rows[0];
    if (!row) {
      throw new MemoryError('collaboration_not_found', 'No such collaboration.');
    }
    return toDocument(row, false);
  }

  async updateCollaborationMemory(
    actor: CoreMemoryActor,
    request: CoreMemoryUpdateRequest
  ): Promise<CoreMemoryDocument> {
    if (
      request.tenantId !== actor.tenantId ||
      !isValidCoreMemoryUpdate(request) ||
      request.entityType !== 'collaboration' ||
      request.section !== 'text'
    ) {
      throw new MemoryError(
        'collaboration_memory_update_invalid',
        'Collaboration memory update is invalid.'
      );
    }
    const result = await this.pool.query<DocumentRow>(
      `WITH changed AS (UPDATE sessions collaboration
        SET next_event_seq=next_event_seq+1, memory=core_memory_patch(collaboration.memory,$4,$5,$6,$7),updated_at=$8
        FROM session_memberships member
        WHERE collaboration.tenant_id=$1 AND collaboration.id=COALESCE((SELECT session_id FROM session_aliases WHERE tenant_id=$1 AND source_kind='collaboration' AND source_id=$2),$2)
          AND member.session_id=collaboration.id AND member.tenant_id=collaboration.tenant_id
          AND member.principal_type='human' AND member.principal_id=$3
          AND member.status='active' AND (member.history_grant OR member.role='owner')
          AND collaboration.lifecycle='open'
          AND member.role IN ('owner','editor')
          AND (collaboration.memory->>'revision')::bigint=$6
        RETURNING collaboration.id,collaboration.title,collaboration.memory,collaboration.updated_at,collaboration.next_event_seq
      ), recorded AS (
        INSERT INTO session_events (session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload,occurred_at)
        SELECT id,next_event_seq-1,'memory:'||id||':'||next_event_seq,'session',id,
          'memory:'||id||':'||next_event_seq,'human',$3,'session.memory.updated',
          jsonb_build_object('revision',(memory->>'revision')::bigint),updated_at FROM changed
      )
      SELECT 'collaboration' AS entity_type,id,title AS label,'' AS created_by,memory FROM changed`,
      [
        request.tenantId,
        request.entityId,
        actor.userId,
        request.section,
        request.text,
        request.expectedRevision,
        request.updatedAt.toISOString(),
        request.updatedAt
      ]
    );
    const row = result.rows[0];
    if (!row) {
      throw new MemoryError(
        'collaboration_memory_revision_conflict',
        'Collaboration memory changed before this update was saved.'
      );
    }
    return toDocument(row, false);
  }

  async consolidateCollaborationMemory(
    actor: CoreMemoryActor,
    request: CoreMemoryConsolidationRequest
  ): Promise<CoreMemoryDocument> {
    if (request.tenantId !== actor.tenantId || !isValidCoreMemoryConsolidation(request)) {
      throw new MemoryError(
        'collaboration_memory_consolidation_invalid',
        'Collaboration memory consolidation is invalid.'
      );
    }
    const result = await this.pool.query<DocumentRow>(
      `WITH changed AS (UPDATE sessions collaboration
        SET next_event_seq=next_event_seq+1, memory=jsonb_set(
              core_memory_patch(collaboration.memory,'text',$4,$5,$6),
              '{consolidationDigest}',to_jsonb($7::text),true
            ),
          updated_at=$8
        FROM session_memberships member
        WHERE collaboration.tenant_id=$1 AND collaboration.id=COALESCE((SELECT session_id FROM session_aliases WHERE tenant_id=$1 AND source_kind='collaboration' AND source_id=$2),$2)
          AND member.session_id=collaboration.id AND member.tenant_id=collaboration.tenant_id
          AND member.principal_type='human' AND member.principal_id=$3
          AND member.status='active' AND (member.history_grant OR member.role='owner')
          AND collaboration.lifecycle='open'
          AND member.role IN ('owner','editor')
          AND (collaboration.memory->>'revision')::bigint=$5
        RETURNING collaboration.id,collaboration.title,collaboration.memory,collaboration.updated_at,collaboration.next_event_seq
      ), recorded AS (
        INSERT INTO session_events (session_id,seq,event_id,source_kind,source_id,source_event_id,actor_type,actor_id,type,payload,occurred_at)
        SELECT id,next_event_seq-1,'memory:'||id||':'||next_event_seq,'session',id,
          'memory:'||id||':'||next_event_seq,'human',$3,'session.memory.updated',
          jsonb_build_object('revision',(memory->>'revision')::bigint),updated_at FROM changed
      )
      SELECT 'collaboration' AS entity_type,id,title AS label,'' AS created_by,memory FROM changed`,
      [
        request.tenantId,
        request.entityId,
        actor.userId,
        request.text,
        request.expectedRevision,
        request.updatedAt.toISOString(),
        request.consolidationDigest,
        request.updatedAt
      ]
    );
    const row = result.rows[0];
    if (!row) {
      throw new MemoryError(
        'collaboration_memory_revision_conflict',
        'Collaboration memory changed before this consolidation was saved.'
      );
    }
    return toDocument(row, false);
  }
}
