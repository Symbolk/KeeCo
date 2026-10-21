import type { SqliteDatabase } from '@keeco/storage';
import { SkillError } from './types.js';
import {
  skillPublicationDigest,
  type SkillPublicationStore,
  type SkillPublicationRevision
} from './publication.js';

/** Immutable publication facts; SkillPublicationService still verifies live revision bytes. */
export class SqliteSkillPublicationStore implements SkillPublicationStore {
  private constructor(private readonly db: SqliteDatabase) {}
  static async open(db: SqliteDatabase): Promise<SqliteSkillPublicationStore> {
    await db.migrate('skill-publications', 1, [
      {
        sql: 'CREATE TABLE skill_publication_revisions(tenant_id TEXT NOT NULL,revision_digest TEXT NOT NULL,facts TEXT NOT NULL,PRIMARY KEY(tenant_id,revision_digest))'
      }
    ]);
    return new SqliteSkillPublicationStore(db);
  }
  async save(revision: SkillPublicationRevision): Promise<void> {
    if (skillPublicationDigest(revision) !== revision.revisionDigest)
      throw new SkillError('invalid_revision', 'Skill publication integrity failure');
    await this.db.query(
      'INSERT INTO skill_publication_revisions VALUES(?,?,?) ON CONFLICT(tenant_id,revision_digest) DO NOTHING',
      [revision.tenantId, revision.revisionDigest, JSON.stringify(revision)]
    );
  }
  async read(tenantId: string, digest: string): Promise<SkillPublicationRevision | null> {
    const row = (
      await this.db.query(
        'SELECT facts FROM skill_publication_revisions WHERE tenant_id=? AND revision_digest=?',
        [tenantId, digest]
      )
    ).rows[0];
    if (!row) return null;
    const revision = JSON.parse(String(row.facts)) as SkillPublicationRevision;
    if (
      revision.tenantId !== tenantId ||
      revision.revisionDigest !== digest ||
      skillPublicationDigest(revision) !== digest
    )
      throw new SkillError('invalid_revision', 'Skill publication integrity failure');
    return revision;
  }
}
