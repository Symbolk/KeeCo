import { SqliteDatabase, type SqliteValue } from '@keeco/storage';
import type {
  ArtifactReferenceFact,
  ArtifactReferenceIndex,
  ArtifactReferenceRecord,
  ArtifactRetainInput
} from './references.js';

/**
 * Durable reference index on the desktop's SQLite owner (domain
 * `artifact-references`, version 1 — separate from artifact metadata so the
 * v1 artifacts migration stays frozen).
 *
 * `retained()` matches across tenants on purpose: bytes are content-addressed
 * and physically shared, so one tenant's unlink must never delete a blob that
 * another tenant's record still resolves. Expired declarations stop counting;
 * real domain facts are not represented here at all — those retainers answer
 * through the same guard port.
 */
export class SqliteArtifactReferenceIndex implements ArtifactReferenceIndex {
  constructor(private readonly database: SqliteDatabase) {}

  async initialize(): Promise<void> {
    await this.database.migrate('artifact-references', 1, [
      {
        sql: `CREATE TABLE IF NOT EXISTS artifact_references (
          tenant_id TEXT NOT NULL,
          reference_id TEXT NOT NULL,
          owner TEXT NOT NULL,
          artifact_id TEXT NOT NULL,
          digest TEXT,
          blob_key TEXT,
          metadata TEXT,
          created_at INTEGER NOT NULL,
          expires_at INTEGER,
          PRIMARY KEY (tenant_id, reference_id))`
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS artifact_references_artifact ON artifact_references(tenant_id,artifact_id)'
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS artifact_references_digest ON artifact_references(digest)'
      },
      {
        sql: 'CREATE INDEX IF NOT EXISTS artifact_references_blob ON artifact_references(blob_key)'
      }
    ]);
  }

  async retain(input: ArtifactRetainInput): Promise<void> {
    const createdAt = (input.createdAt ?? new Date()).getTime();
    await this.database.transaction([
      {
        sql: `INSERT INTO artifact_references
          (tenant_id, reference_id, owner, artifact_id, digest, blob_key, metadata, created_at, expires_at)
          VALUES (?,?,?,?,?,?,?,?,?)
          ON CONFLICT (tenant_id, reference_id) DO UPDATE SET
            owner=excluded.owner, artifact_id=excluded.artifact_id,
            digest=excluded.digest, blob_key=excluded.blob_key,
            metadata=excluded.metadata, expires_at=excluded.expires_at`,
        params: [
          input.tenantId,
          input.referenceId,
          input.owner,
          input.artifactId,
          input.digest,
          input.blobKey,
          input.metadata === undefined ? null : JSON.stringify(input.metadata),
          createdAt,
          input.expiresAt ? input.expiresAt.getTime() : null
        ]
      }
    ]);
  }

  async release(tenantId: string, referenceId: string): Promise<boolean> {
    const result = await this.database.query(
      'DELETE FROM artifact_references WHERE tenant_id=? AND reference_id=?',
      [tenantId, referenceId]
    );
    return result.changes > 0;
  }

  async retained(fact: ArtifactReferenceFact): Promise<boolean> {
    // Digest/blob equality is checked without a tenant predicate (shared
    // bytes); the id-only branch stays tenant-scoped and is unreachable here
    // on its own because `matches` ORs the id with the content identities.
    const row = (
      await this.database.query(
        `SELECT 1 FROM artifact_references
          WHERE (expires_at IS NULL OR expires_at>?)
            AND (blob_key=? OR (? IS NOT NULL AND digest=?))
          LIMIT 1`,
        [Date.now(), fact.blobKey, fact.digest, fact.digest]
      )
    ).rows[0];
    if (row) return true;
    // A tenant's own declaration by id alone (digest and blob key may be
    // unknown while an upload is still resolving).
    const own = (
      await this.database.query(
        `SELECT 1 FROM artifact_references
          WHERE tenant_id=? AND artifact_id=? AND (expires_at IS NULL OR expires_at>?)
          LIMIT 1`,
        [fact.tenantId, fact.artifactId, Date.now()]
      )
    ).rows[0];
    return Boolean(own);
  }

  async list(tenantId: string, artifactId: string): Promise<ArtifactReferenceRecord[]> {
    const rows = (
      await this.database.query(
        'SELECT * FROM artifact_references WHERE tenant_id=? AND artifact_id=? ORDER BY created_at,reference_id',
        [tenantId, artifactId]
      )
    ).rows;
    return rows.map((row) => ({
      tenantId: String(row['tenant_id']),
      referenceId: String(row['reference_id']),
      owner: String(row['owner']),
      artifactId: String(row['artifact_id']),
      digest: (row['digest'] as string | null) ?? null,
      blobKey: (row['blob_key'] as string | null) ?? null,
      ...(row['metadata']
        ? { metadata: JSON.parse(String(row['metadata'])) as Record<string, unknown> }
        : {}),
      createdAt: new Date(Number(row['created_at'] as SqliteValue)),
      expiresAt:
        row['expires_at'] === null ? null : new Date(Number(row['expires_at'] as SqliteValue))
    }));
  }

  async sweepExpired(now: Date): Promise<number> {
    const result = await this.database.query(
      'DELETE FROM artifact_references WHERE expires_at IS NOT NULL AND expires_at<=?',
      [now.getTime()]
    );
    return result.changes;
  }
}
