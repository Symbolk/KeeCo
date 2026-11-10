import type { CatalogSqlDatabase } from './sqlite.js';
import {
  modelPublicationRevisionOf,
  type ModelPublicationRevision,
  type ModelPublicationRevisionStore
} from './revisions.js';

/**
 * Desktop-lite publication revisions. Same immutability contract as the PG
 * store: a row is written once, and every read re-derives the digest from the
 * snapshot and refuses a mismatch instead of trusting the stored key.
 */
export class SqliteModelPublicationRevisionStore implements ModelPublicationRevisionStore {
  constructor(private readonly database: CatalogSqlDatabase) {}

  async initialize(): Promise<void> {
    await this.database.migrate('model-publication-revisions', 1, [
      {
        sql: `CREATE TABLE IF NOT EXISTS model_publication_revisions (
          tenant_id TEXT NOT NULL,
          revision_digest TEXT NOT NULL,
          catalog_id TEXT NOT NULL,
          snapshot TEXT NOT NULL CHECK(json_valid(snapshot)),
          PRIMARY KEY(tenant_id,revision_digest)
        )`
      }
    ]);
  }

  async save(tenantId: string, revision: ModelPublicationRevision): Promise<void> {
    const { revisionDigest, ...snapshot } = revision;
    await this.database.query(
      `INSERT INTO model_publication_revisions(tenant_id,revision_digest,catalog_id,snapshot)
       VALUES(?,?,?,?) ON CONFLICT(tenant_id,revision_digest) DO NOTHING`,
      [tenantId, revisionDigest, revision.catalogId, JSON.stringify(snapshot)]
    );
    const persisted = await this.read(tenantId, revisionDigest);
    if (!persisted) throw new Error('Model publication revision persistence failed');
  }

  async read(tenantId: string, revisionDigest: string): Promise<ModelPublicationRevision | null> {
    const result = await this.database.query(
      `SELECT catalog_id,snapshot FROM model_publication_revisions
       WHERE tenant_id=? AND revision_digest=?`,
      [tenantId, revisionDigest]
    );
    const row = result.rows[0];
    if (!row) return null;
    const snapshot = row['snapshot'];
    if (typeof snapshot !== 'string')
      throw new Error('Model publication revision integrity failure');
    const revision = modelPublicationRevisionOf(tenantId, parseSnapshot(snapshot));
    if (
      revision.revisionDigest !== revisionDigest ||
      revision.catalogId !== String(row['catalog_id'])
    ) {
      throw new Error('Model publication revision integrity failure');
    }
    return revision;
  }
}

const parseSnapshot = (snapshot: string): unknown => {
  try {
    return JSON.parse(snapshot) as unknown;
  } catch {
    throw new Error('Model publication revision integrity failure');
  }
};
