import type { Pool, PoolClient } from 'pg';
import type { SqliteStatement } from '@keeco/storage';
import type { ArtifactHandoffMetadata, ArtifactHandoffActor } from './handoff.js';
import { ArtifactError, type ArtifactRecord } from './types.js';

export function createPgArtifactHandoff(deps: {
  query(): Pool | PoolClient;
  transaction<T>(work: (db: PoolClient) => Promise<T>): Promise<T>;
  bindAccess: ArtifactHandoffMetadata['bindAccess'];
}): ArtifactHandoffMetadata {
  const retire = (actor: ArtifactHandoffActor, transferId: string): SqliteStatement => ({
    sql: `UPDATE artifacts SET status='deleted',blob_key=NULL,deleted_at=now(),updated_at=now()
      WHERE id=(SELECT publication_id FROM artifact_handoff_staging WHERE transfer_id=$1 AND tenant_id=$2 AND owner_user_id=$3)
      AND tenant_id=$2 AND created_by=$3`,
    params: [transferId, actor.tenantId, actor.userId]
  });
  return {
    bindAccess: deps.bindAccess,
    assertVacant: async (id) => {
      if ((await deps.query().query('SELECT 1 FROM artifacts WHERE id=$1', [id])).rows.length)
        throw new ArtifactError('artifact_invalid', 'Artifact identity already exists');
    },
    stage: async (actor, id, transferId, digest, record, publicationId) => {
      const result = await deps.query().query(
        `INSERT INTO artifact_handoff_staging(transfer_id,tenant_id,owner_user_id,artifact_id,digest,record,publication_id)
        VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(transfer_id) DO UPDATE SET transfer_id=excluded.transfer_id
        WHERE artifact_handoff_staging.tenant_id=excluded.tenant_id AND artifact_handoff_staging.owner_user_id=excluded.owner_user_id
        AND artifact_handoff_staging.artifact_id=excluded.artifact_id AND artifact_handoff_staging.digest=excluded.digest
        AND artifact_handoff_staging.record=excluded.record AND artifact_handoff_staging.publication_id=excluded.publication_id RETURNING transfer_id`,
        [
          transferId,
          actor.tenantId,
          actor.userId,
          id,
          digest,
          JSON.stringify(record),
          publicationId
        ]
      );
      if (result.rowCount !== 1)
        throw new ArtifactError('artifact_invalid', 'Artifact preparation conflict');
    },
    activation: async (actor, id, transferId, digest) => {
      const row = (
        await deps.query().query(
          `SELECT record,publication_id FROM artifact_handoff_staging
        WHERE transfer_id=$1 AND tenant_id=$2 AND owner_user_id=$3 AND artifact_id=$4 AND digest=$5`,
          [transferId, actor.tenantId, actor.userId, id, digest]
        )
      ).rows[0];
      if (!row) throw new ArtifactError('artifact_not_found', 'Artifact preparation unavailable');
      const r = row.record as ArtifactRecord;
      return [
        {
          sql: `INSERT INTO artifacts(id,tenant_id,name,media_type,size_bytes,digest,status,blob_key,created_by,created_at,updated_at,personal_source)
          SELECT $1,$2,$3,$4,$5,$6,'available',$7,$8,$9,$10,$12 WHERE EXISTS
          (SELECT 1 FROM artifacts WHERE tenant_id=$2 AND id=$11 AND created_by=$8 AND status='available' AND blob_key=$7 AND digest=$6 AND size_bytes=$5) RETURNING id`,
          params: [
            id,
            actor.tenantId,
            r.name,
            r.mediaType,
            r.sizeBytes,
            r.digest,
            r.blobKey,
            actor.userId,
            new Date(r.createdAt).toISOString(),
            new Date(r.updatedAt).toISOString(),
            String(row.publication_id),
            r.personalSource ?? null
          ],
          expectRows: 1
        },
        retire(actor, transferId),
        {
          sql: 'DELETE FROM artifact_handoff_staging WHERE transfer_id=$1',
          params: [transferId],
          expectRows: 1
        }
      ];
    },
    discard: (actor, transferId) =>
      deps.transaction(async (db) => {
        const statement = retire(actor, transferId);
        await db.query(statement.sql, [...(statement.params ?? [])]);
        await db.query(
          'DELETE FROM artifact_handoff_staging WHERE transfer_id=$1 AND tenant_id=$2 AND owner_user_id=$3',
          [transferId, actor.tenantId, actor.userId]
        );
      })
  };
}
