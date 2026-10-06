import type { Pool } from 'pg';
import { MemoryError } from '@keeco/memory';
import type { AgentMemoryContexts } from './agent-memory-context.js';
import type { OuterBranch, OuterRunPrincipal } from './collaboration-legacy-vocabulary.js';

/**
 * US11 slice (c): raw-SQL reader over the HISTORICAL collaboration tables.
 * `packages/execution-plane` no longer constructs `PgCollaborationStore` —
 * new collaborations never exist (the aggregate is retired; unified Sessions
 * carry the product surface), so the only rows these queries can see are
 * historical ones. Read-only, tenant-checked by the callers, and free of any
 * write path back into the retired authority.
 */

interface CollaborationScopeRow {
  id: string;
  tenant_id: string;
  workspace_id: string;
}

interface ParticipantSubsetRow {
  principal_type: string;
  principal_id: string;
  role: string;
  status: string;
}

interface OuterRunRefRow {
  tenant_id: string;
  workspace_id: string;
  collaboration_id: string;
  principal: OuterRunPrincipal | null;
}

export interface LegacyParticipantSubset {
  principalType: string;
  principalId: string;
  role: string;
  status: string;
}

export class PgCollaborationLegacyReader {
  constructor(private readonly pool: Pool) {}

  /** Scope fields only — membership/tenancy checks, never product identity. */
  async collaborationScope(id: string): Promise<CollaborationScopeRow | null> {
    const result = await this.pool.query<CollaborationScopeRow>(
      'SELECT id,tenant_id,workspace_id FROM collaborations WHERE id=$1',
      [id]
    );
    return result.rows[0] ?? null;
  }

  /** Creation-ordered roster subset (the fields the memory layer reads). */
  async participants(id: string): Promise<LegacyParticipantSubset[]> {
    const result = await this.pool.query<ParticipantSubsetRow>(
      'SELECT principal_type,principal_id,role,status FROM collaboration_participants WHERE collaboration_id=$1 ORDER BY created_at,id',
      [id]
    );
    return result.rows.map((row) => ({
      principalType: row.principal_type,
      principalId: row.principal_id,
      role: row.role,
      status: row.status
    }));
  }

  /** The four fields an agent memory context reference needs (E01 owner check). */
  async outerRunRef(id: string): Promise<{
    tenantId: string;
    workspaceId: string;
    principal: OuterRunPrincipal | null;
    collaborationId: string;
  } | null> {
    const result = await this.pool.query<OuterRunRefRow>(
      'SELECT tenant_id,workspace_id,collaboration_id,principal FROM collaboration_runs WHERE id=$1',
      [id]
    );
    const row = result.rows[0];
    return row
      ? {
          tenantId: row.tenant_id,
          workspaceId: row.workspace_id,
          principal: row.principal ?? null,
          collaborationId: row.collaboration_id
        }
      : null;
  }

  /** AgentMemoryContexts view of the historical outer runs. */
  get memoryContexts(): AgentMemoryContexts {
    return { getOuterRun: (id) => this.outerRunRef(id) };
  }

  /**
   * US11 slice (d): the full lineage an inner-run ownership check needs
   * (the retired `skillCollaboration` callback's read). Same columns the
   * old `PgCollaborationStore.getOuterRun` returned; read-only, and only
   * historical rows can exist behind it.
   */
  async outerRunLineage(id: string): Promise<{
    tenantId: string;
    workspaceId: string;
    collaborationId: string;
    principal: OuterRunPrincipal | null;
    innerRunId: string | null;
    continuationRunId: string | null;
    branches: OuterBranch[] | null;
  } | null> {
    const result = await this.pool.query<{
      tenant_id: string;
      workspace_id: string;
      collaboration_id: string;
      principal: OuterRunPrincipal | null;
      inner_run_id: string | null;
      continuation_run_id: string | null;
      branches: OuterBranch[] | null;
    }>(
      `SELECT tenant_id,workspace_id,collaboration_id,principal,inner_run_id,continuation_run_id,branches
        FROM collaboration_runs WHERE id=$1`,
      [id]
    );
    const row = result.rows[0];
    return row
      ? {
          tenantId: row.tenant_id,
          workspaceId: row.workspace_id,
          collaborationId: row.collaboration_id,
          principal: row.principal ?? null,
          innerRunId: row.inner_run_id,
          continuationRunId: row.continuation_run_id,
          branches: row.branches ?? null
        }
      : null;
  }

  /**
   * CoreMemoryCollaborationAccess view (historical workspaces only — new
   * handles are Sessions with no collaborations row and fail closed here,
   * the accepted consequence of retiring the aggregate).
   */
  get memoryAccess(): {
    requireMembership: (actor: { tenantId: string; userId: string }, id: string) => Promise<void>;
    listCollaborators: (
      actor: { tenantId: string; userId: string },
      id: string
    ) => Promise<readonly LegacyParticipantSubset[]>;
  } {
    return {
      requireMembership: async (actor, id) => {
        const members = await this.sessionMemoryMembers(actor, id);
        if (
          !members.some(
            (member) =>
              member.principalType === 'human' &&
              member.principalId === actor.userId &&
              member.status === 'active'
          )
        )
          throw new MemoryError(
            'collaboration_membership_required',
            'Active Session membership required.'
          );
      },
      listCollaborators: (actor, id) => this.sessionMemoryMembers(actor, id)
    };
  }
  private async sessionMemoryMembers(
    actor: { tenantId: string; userId: string },
    id: string
  ): Promise<readonly LegacyParticipantSubset[]> {
    const rows = await this.pool.query<{
      principal_type: string;
      principal_id: string;
      role: string;
      status: string;
    }>(
      `SELECT m.principal_type,m.principal_id,m.role,m.status FROM session_memberships m
       WHERE m.tenant_id=$1 AND m.session_id=COALESCE((SELECT session_id FROM session_aliases
         WHERE tenant_id=$1 AND source_kind='collaboration' AND source_id=$2),$2)
       AND EXISTS (SELECT 1 FROM session_memberships viewer WHERE viewer.session_id=m.session_id
         AND viewer.tenant_id=$1 AND viewer.principal_type='human' AND viewer.principal_id=$3 AND viewer.status='active')`,
      [actor.tenantId, id, actor.userId]
    );
    return rows.rows.map((row) => ({
      principalType: row.principal_type as LegacyParticipantSubset['principalType'],
      principalId: row.principal_id,
      role: row.role === 'editor' ? 'contributor' : row.role === 'viewer' ? 'observer' : row.role,
      status: row.status
    }));
  }
}
