import type { Pool, QueryResultRow } from 'pg';
import { isBindingIntact, type ExecutionBinding } from '../execution/binding.js';
import type {
  ExecutionPublication,
  ExecutionPublicationStore,
  PublicationStatus
} from '../execution/publication.js';

/**
 * PostgreSQL store for execution publications (migration 0120). The approved
 * creation and the supersede of the previously approved generation are ONE
 * transaction: a crash can never leave two generations both claiming to be
 * the trigger default. Stored bindings are never rewritten — the only row
 * mutation is the forward-only approved → superseded status transition.
 */

interface PublicationRow extends QueryResultRow {
  publication_id: string;
  tenant_id: string;
  agent_id: string;
  installation_id: string;
  base_execution_id: string;
  parent_publication_id: string | null;
  generation: string | number;
  binding: unknown;
  closure_digest: string;
  status: PublicationStatus;
  approval: ExecutionPublication['approval'];
  created_by: string;
  created_at: Date;
}

const toPublication = (row: PublicationRow): ExecutionPublication => {
  const binding = row.binding as ExecutionBinding;
  if (!binding || !isBindingIntact(binding))
    throw new Error(`execution publication ${row.publication_id}: stored binding failed integrity`);
  if (binding.closureDigest !== row.closure_digest)
    throw new Error(`execution publication ${row.publication_id}: closure digest column drift`);
  return {
    publicationId: row.publication_id,
    tenantId: row.tenant_id,
    agentId: row.agent_id,
    installationId: row.installation_id,
    baseExecutionId: row.base_execution_id,
    parentPublicationId: row.parent_publication_id,
    generation: Number(row.generation),
    binding,
    closureDigest: row.closure_digest,
    status: row.status,
    approval: row.approval,
    createdBy: row.created_by,
    createdAt: new Date(row.created_at).toISOString()
  };
};

const SELECT_COLUMNS = `
  SELECT publication_id, tenant_id, agent_id, installation_id, base_execution_id,
         parent_publication_id, generation, binding, closure_digest, status,
         approval, created_by, created_at
    FROM execution_publications`;

export class PgExecutionPublicationStore implements ExecutionPublicationStore {
  constructor(private readonly pool: Pool) {}

  async createApproved(publication: ExecutionPublication): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      // Forward-only transition: only approved rows are superseded; a draft
      // in the same scope can never be silently promoted or erased.
      await client.query(
        `UPDATE execution_publications
            SET status = 'superseded'
          WHERE tenant_id = $1 AND agent_id = $2 AND installation_id = $3
            AND status = 'approved' AND publication_id <> $4`,
        [
          publication.tenantId,
          publication.agentId,
          publication.installationId,
          publication.publicationId
        ]
      );
      await client.query(
        `INSERT INTO execution_publications
           (publication_id, tenant_id, agent_id, installation_id, base_execution_id,
            parent_publication_id, generation, binding, closure_digest, status,
            approval, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
        [
          publication.publicationId,
          publication.tenantId,
          publication.agentId,
          publication.installationId,
          publication.baseExecutionId,
          publication.parentPublicationId,
          publication.generation,
          JSON.stringify(publication.binding),
          publication.closureDigest,
          publication.status,
          publication.approval ? JSON.stringify(publication.approval) : null,
          publication.createdBy,
          publication.createdAt
        ]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async get(tenantId: string, publicationId: string): Promise<ExecutionPublication | null> {
    const row = (
      await this.pool.query<PublicationRow>(
        `${SELECT_COLUMNS} WHERE tenant_id = $1 AND publication_id = $2`,
        [tenantId, publicationId]
      )
    ).rows[0];
    return row ? toPublication(row) : null;
  }

  async latestApproved(
    tenantId: string,
    agentId: string,
    installationId: string
  ): Promise<ExecutionPublication | null> {
    const row = (
      await this.pool.query<PublicationRow>(
        `${SELECT_COLUMNS}
          WHERE tenant_id = $1 AND agent_id = $2 AND installation_id = $3 AND status = 'approved'
          ORDER BY generation DESC LIMIT 1`,
        [tenantId, agentId, installationId]
      )
    ).rows[0];
    return row ? toPublication(row) : null;
  }
}
