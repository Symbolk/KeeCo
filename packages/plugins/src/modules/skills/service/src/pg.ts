import { assertExternalSkillTransition } from './external-source.js';
import { assetLocalization, type AssetLocalization } from '@keeco/contracts';
import type { Pool, PoolClient, QueryResultRow } from 'pg';
import { SkillError } from './types.js';
import type {
  SkillAssetMetaRecord,
  SkillDraftRecord,
  SkillRecord,
  SkillRevisionRecord,
  SkillRevocationRecord
} from './types.js';
import type { SkillStore } from './store.js';

interface SkillRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  key: string;
  name: string;
  description: string;
  status: SkillRecord['status'];
  latest_revision_id: string | null;
  latest_revision_number: string;
  latest_revision_digest: string | null;
  latest_revision_status: SkillRecord['latestRevisionStatus'];
  latest_revision_revoked: boolean;
  latest_operations: string[];
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

interface RevisionRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  skill_id: string;
  revision_number: string;
  status: SkillRevisionRecord['status'];
  manifest: unknown | null;
  manifest_digest: string | null;
  source_digest: string;
  reason_codes: string[];
  revoked: boolean;
  created_by: string;
  created_at: Date;
}

interface RevocationRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  revision_id: string;
  reason_code: string;
  created_by: string;
  created_at: Date;
}

interface DraftRow extends QueryResultRow {
  tenant_id: string;
  skill_id: string;
  owner_user_id: string;
  source_ref: string;
  source_digest: string;
  content: string;
  content_digest: string;
  updated_at: Date;
}

interface AssetRow extends QueryResultRow {
  tenant_id: string;
  content_digest: string;
  media_type: string;
  size_bytes: string;
  created_by: string;
  created_at: Date;
}

const toSkill = (row: SkillRow): SkillRecord => ({
  id: row.id,
  tenantId: row.tenant_id,
  key: row.key,
  ...assetLocalization({ name: row.name, description: row.description, i18n: row.i18n }),
  status: row.status,
  latestRevisionId: row.latest_revision_id,
  latestRevisionNumber: Number(row.latest_revision_number),
  latestRevisionDigest: row.latest_revision_digest,
  latestRevisionStatus: row.latest_revision_status,
  latestRevisionRevoked: row.latest_revision_revoked,
  latestOperations: row.latest_operations,
  createdBy: row.created_by,
  createdAt: row.created_at,
  creation: (row.creation_evidence as SkillRecord['creation']) ?? null,
  updatedAt: row.updated_at
});

const toRevision = (row: RevisionRow): SkillRevisionRecord => ({
  id: row.id,
  tenantId: row.tenant_id,
  skillId: row.skill_id,
  nativeBuild: (row.native_build as SkillRevisionRecord['nativeBuild']) ?? null,
  externalSource: (row.external_source as SkillRevisionRecord['externalSource']) ?? null,
  importedSource: (row.imported_source as SkillRevisionRecord['importedSource']) ?? null,
  revisionNumber: Number(row.revision_number),
  status: row.status,
  manifest: row.manifest,
  manifestDigest: row.manifest_digest,
  sourceDigest: row.source_digest,
  reasonCodes: row.reason_codes,
  revoked: row.revoked,
  createdBy: row.created_by,
  createdAt: row.created_at
});

const toRevocation = (row: RevocationRow): SkillRevocationRecord => ({
  id: row.id,
  tenantId: row.tenant_id,
  revisionId: row.revision_id,
  reasonCode: row.reason_code,
  createdBy: row.created_by,
  createdAt: row.created_at
});

export class PgSkillStore implements SkillStore {
  constructor(private readonly pool: Pool) {}
  readOnly(): Pick<SkillStore, 'getSkill' | 'getRevision' | 'listRevisions'> {
    return {
      getSkill: this.getSkill.bind(this),
      getRevision: this.getRevision.bind(this),
      listRevisions: this.listRevisions.bind(this)
    };
  }

  async createSkill(record: SkillRecord): Promise<'created' | 'conflict'> {
    const result = await this.pool.query(
      `INSERT INTO skills (id, tenant_id, key, name, description, status, latest_operations,
         created_by, created_at, updated_at, i18n, creation_evidence)
       VALUES ($1,$2,$3,$4::jsonb,$5::jsonb,$6,$7::jsonb,$8,$9,$9,$10::jsonb,$11::jsonb)
       ON CONFLICT (tenant_id, key) DO NOTHING
       RETURNING id`,
      [
        record.id,
        record.tenantId,
        record.key,
        JSON.stringify(assetLocalization(record).name),
        JSON.stringify(assetLocalization(record).description),
        record.status,
        JSON.stringify(record.latestOperations),
        record.createdBy,
        record.createdAt,
        JSON.stringify(record.i18n ?? { defaultLocale: 'zh-CN', translations: {} }),
        JSON.stringify(record.creation ?? null)
      ]
    );
    return result.rowCount === 1 ? 'created' : 'conflict';
  }

  async updateSkillProfile(
    tenantId: string,
    id: string,
    localization: AssetLocalization,
    now: Date,
    expectedLatestRevisionId?: string | null
  ): Promise<boolean> {
    return this.writeProfile(this.pool, tenantId, id, localization, now, expectedLatestRevisionId);
  }

  private async writeProfile(
    connection: Pool | PoolClient,
    tenantId: string,
    id: string,
    localization: AssetLocalization,
    now: Date,
    expectedLatestRevisionId?: string | null
  ): Promise<boolean> {
    const guarded = expectedLatestRevisionId !== undefined;
    const result = await connection.query(
      `UPDATE skills SET name=COALESCE($3::jsonb,name), description=COALESCE($4::jsonb,description),
       updated_at=$5, i18n=keeco_merge_asset_i18n(i18n,$6::jsonb) WHERE tenant_id=$1 AND id=$2
       ${guarded ? "AND status='active' AND latest_revision_id IS NOT DISTINCT FROM $7" : ''}`,
      [
        tenantId,
        id,
        localization.name === undefined ? null : JSON.stringify(localization.name),
        localization.description === undefined ? null : JSON.stringify(localization.description),
        now,
        JSON.stringify(localization.i18n ?? {}),
        ...(guarded ? [expectedLatestRevisionId] : [])
      ]
    );
    return result.rowCount === 1;
  }

  async updateSkillStatus(
    tenantId: string,
    id: string,
    status: SkillRecord['status'],
    now: Date
  ): Promise<boolean> {
    const result = await this.pool.query(
      'UPDATE skills SET status=$3, updated_at=$4 WHERE tenant_id=$1 AND id=$2',
      [tenantId, id, status, now]
    );
    return result.rowCount === 1;
  }

  async getSkill(
    tenantId: string,
    key: { id?: string; key?: string }
  ): Promise<SkillRecord | null> {
    const result = key.id
      ? await this.pool.query<SkillRow>('SELECT * FROM skills WHERE tenant_id=$1 AND id=$2', [
          tenantId,
          key.id
        ])
      : await this.pool.query<SkillRow>('SELECT * FROM skills WHERE tenant_id=$1 AND key=$2', [
          tenantId,
          key.key
        ]);
    return result.rows[0] ? toSkill(result.rows[0]) : null;
  }

  async listSkills(tenantId: string, limit: number, offset = 0): Promise<SkillRecord[]> {
    const result = await this.pool.query<SkillRow>(
      'SELECT * FROM skills WHERE tenant_id=$1 ORDER BY created_at, id LIMIT $2 OFFSET $3',
      [tenantId, limit, offset]
    );
    return result.rows.map(toSkill);
  }

  async putDraft(record: SkillDraftRecord, expectedContentDigest?: string | null): Promise<void> {
    const values = [
      record.tenantId,
      record.skillId,
      record.ownerUserId,
      record.sourceRef,
      record.sourceDigest,
      record.content,
      record.contentDigest,
      record.updatedAt
    ];
    if (typeof expectedContentDigest === 'string') {
      const changed = await this.pool.query(
        `UPDATE skill_drafts SET source_ref=$4,source_digest=$5,content=$6,content_digest=$7,updated_at=$8
         WHERE tenant_id=$1 AND skill_id=$2 AND owner_user_id=$3
           AND (content_digest=$9 OR content_digest=$7)`,
        [...values, expectedContentDigest]
      );
      if (!changed.rowCount)
        throw new SkillError('skill_conflict', 'Skill draft changed before this save');
      return;
    }
    const changed = await this.pool.query(
      `INSERT INTO skill_drafts (tenant_id, skill_id, owner_user_id, source_ref, source_digest,
         content, content_digest, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       ON CONFLICT (tenant_id, skill_id, owner_user_id) DO UPDATE
         SET source_ref=EXCLUDED.source_ref,
             source_digest=EXCLUDED.source_digest, content=EXCLUDED.content,
             content_digest=EXCLUDED.content_digest, updated_at=EXCLUDED.updated_at
       ${expectedContentDigest === null ? 'WHERE skill_drafts.content_digest=EXCLUDED.content_digest' : ''}`,
      values
    );
    if (!changed.rowCount) throw new SkillError('skill_conflict', 'Skill draft already exists');
  }

  async getDraft(
    tenantId: string,
    skillId: string,
    ownerUserId: string
  ): Promise<SkillDraftRecord | null> {
    const result = await this.pool.query<DraftRow>(
      'SELECT * FROM skill_drafts WHERE tenant_id=$1 AND skill_id=$2 AND owner_user_id=$3',
      [tenantId, skillId, ownerUserId]
    );
    const row = result.rows[0];
    return row
      ? {
          tenantId: row.tenant_id,
          skillId: row.skill_id,
          ownerUserId: row.owner_user_id,
          sourceRef: row.source_ref,
          sourceDigest: row.source_digest,
          content: row.content,
          contentDigest: row.content_digest,
          updatedAt: row.updated_at
        }
      : null;
  }

  async deleteDraft(tenantId: string, skillId: string, ownerUserId: string): Promise<boolean> {
    const result = await this.pool.query(
      'DELETE FROM skill_drafts WHERE tenant_id=$1 AND skill_id=$2 AND owner_user_id=$3',
      [tenantId, skillId, ownerUserId]
    );
    return result.rowCount === 1;
  }

  private async lockedSkill(client: PoolClient, tenantId: string, skillId: string) {
    const result = await client.query<SkillRow>(
      'SELECT * FROM skills WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
      [tenantId, skillId]
    );
    const row = result.rows[0];
    if (!row) throw new SkillError('skill_not_found', 'skill not found');
    return toSkill(row);
  }

  async appendRevision(
    input: Parameters<SkillStore['appendRevision']>[0]
  ): Promise<{ revision: SkillRevisionRecord; action: 'created' | 'skipped' }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const skill = await this.lockedSkill(client, input.tenantId, input.skillId);
      if (input.expectedDraft) {
        const expected = input.expectedDraft;
        const draft = await client.query<{ content_digest: string }>(
          'SELECT content_digest FROM skill_drafts WHERE tenant_id=$1 AND skill_id=$2 AND owner_user_id=$3 FOR UPDATE',
          [input.tenantId, input.skillId, expected.ownerUserId]
        );
        if (
          draft.rows[0]?.content_digest !== expected.contentDigest ||
          skill.createdBy !== expected.ownerUserId ||
          (expected.localization !== undefined &&
            JSON.stringify(assetLocalization(skill)) !== JSON.stringify(expected.localization)) ||
          JSON.stringify(skill.name) !== JSON.stringify(expected.name) ||
          JSON.stringify(skill.description) !== JSON.stringify(expected.description)
        )
          throw new SkillError('skill_conflict', 'Confirmed Skill draft changed');
      }
      if (skill.status !== 'active') {
        throw new SkillError('skill_archived', 'archived skills accept no new revisions');
      }
      if (
        input.expectedLatestRevisionId !== undefined &&
        skill.latestRevisionId !== input.expectedLatestRevisionId
      )
        throw new SkillError('skill_conflict', 'Skill latest revision changed');
      if (
        input.skipIfLatestDigest !== undefined &&
        skill.latestRevisionDigest === input.skipIfLatestDigest &&
        skill.latestRevisionStatus === 'ready' &&
        !skill.latestRevisionRevoked &&
        skill.latestRevisionId !== null
      ) {
        const latest = await client.query<RevisionRow>(
          'SELECT * FROM skill_revisions WHERE tenant_id=$1 AND id=$2',
          [input.tenantId, skill.latestRevisionId]
        );
        await client.query('COMMIT');
        if (latest.rows[0]) return { revision: toRevision(latest.rows[0]), action: 'skipped' };
      }
      const revisionNumber = skill.latestRevisionNumber + 1;
      const partial = input.make(revisionNumber, skill.latestRevisionId);
      const previous = await client.query<RevisionRow>(
        'SELECT * FROM skill_revisions WHERE tenant_id=$1 AND skill_id=$2',
        [input.tenantId, input.skillId]
      );
      assertExternalSkillTransition(previous.rows.map(toRevision), partial);
      const inserted = await client.query<RevisionRow>(
        `INSERT INTO skill_revisions (id, tenant_id, skill_id, revision_number, status, manifest,
           manifest_digest, source_digest, reason_codes, revoked, created_by, created_at, native_build, external_source, imported_source)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9::jsonb,$10,$11,$12,$13::jsonb,$14::jsonb,$15::jsonb)
         RETURNING *`,
        [
          partial.id,
          input.tenantId,
          input.skillId,
          revisionNumber,
          partial.status,
          partial.manifest === null ? null : JSON.stringify(partial.manifest),
          partial.manifestDigest,
          partial.sourceDigest,
          JSON.stringify(partial.reasonCodes),
          partial.revoked,
          partial.createdBy,
          partial.createdAt,
          JSON.stringify(partial.nativeBuild ?? null),
          JSON.stringify(partial.externalSource ?? null),
          JSON.stringify(partial.importedSource ?? null)
        ]
      );
      const revision = toRevision(inserted.rows[0]!);
      await client.query(
        `UPDATE skills SET latest_revision_id=$3, latest_revision_number=$4,
           latest_revision_digest=$5, latest_revision_status=$6, latest_revision_revoked=false,
           latest_operations=$7::jsonb, updated_at=$8
         WHERE tenant_id=$1 AND id=$2`,
        [
          input.tenantId,
          input.skillId,
          revision.id,
          revision.revisionNumber,
          revision.manifestDigest,
          revision.status,
          JSON.stringify(
            revision.manifest
              ? (((revision.manifest as { operations?: string[] }).operations ?? []) as string[])
              : []
          ),
          input.now
        ]
      );
      if (
        input.profile &&
        !(await this.writeProfile(client, input.tenantId, input.skillId, input.profile, input.now))
      )
        throw new SkillError('skill_conflict', 'Skill profile could not be updated');
      await client.query('COMMIT');
      return { revision, action: 'created' };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getRevision(tenantId: string, id: string): Promise<SkillRevisionRecord | null> {
    const result = await this.pool.query<RevisionRow>(
      'SELECT * FROM skill_revisions WHERE tenant_id=$1 AND id=$2',
      [tenantId, id]
    );
    return result.rows[0] ? toRevision(result.rows[0]) : null;
  }

  async listRevisions(tenantId: string, skillId: string): Promise<SkillRevisionRecord[]> {
    const result = await this.pool.query<RevisionRow>(
      `SELECT * FROM skill_revisions WHERE tenant_id=$1 AND skill_id=$2
       ORDER BY revision_number`,
      [tenantId, skillId]
    );
    return result.rows.map(toRevision);
  }

  async revokeRevision(input: {
    tenantId: string;
    revisionId: string;
    revocation: SkillRevocationRecord;
    now: Date;
  }): Promise<{ revocation: SkillRevocationRecord; replayed: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const revisionResult = await client.query<RevisionRow>(
        'SELECT * FROM skill_revisions WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
        [input.tenantId, input.revisionId]
      );
      const revisionRow = revisionResult.rows[0];
      if (!revisionRow) throw new SkillError('revision_not_found', 'revision not found');
      if (revisionRow.revoked) {
        const existing = await client.query<RevocationRow>(
          'SELECT * FROM skill_revision_revocations WHERE tenant_id=$1 AND revision_id=$2',
          [input.tenantId, input.revisionId]
        );
        await client.query('COMMIT');
        if (existing.rows[0]) return { revocation: toRevocation(existing.rows[0]), replayed: true };
      }
      const inserted = await client.query<RevocationRow>(
        `INSERT INTO skill_revision_revocations (id, tenant_id, revision_id, reason_code, created_by, created_at)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [
          input.revocation.id,
          input.tenantId,
          input.revisionId,
          input.revocation.reasonCode,
          input.revocation.createdBy,
          input.revocation.createdAt
        ]
      );
      await client.query('UPDATE skill_revisions SET revoked=true WHERE tenant_id=$1 AND id=$2', [
        input.tenantId,
        input.revisionId
      ]);
      await client.query(
        `UPDATE skills SET latest_revision_revoked=true, updated_at=$3
         WHERE tenant_id=$1 AND latest_revision_id=$2`,
        [input.tenantId, input.revisionId, input.now]
      );
      await client.query('COMMIT');
      return { revocation: toRevocation(inserted.rows[0]!), replayed: false };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getRevocation(tenantId: string, revisionId: string): Promise<SkillRevocationRecord | null> {
    const result = await this.pool.query<RevocationRow>(
      'SELECT * FROM skill_revision_revocations WHERE tenant_id=$1 AND revision_id=$2',
      [tenantId, revisionId]
    );
    return result.rows[0] ? toRevocation(result.rows[0]) : null;
  }

  async putAssetMeta(record: SkillAssetMetaRecord): Promise<'created' | 'exists'> {
    const result = await this.pool.query(
      `INSERT INTO skill_assets (tenant_id, content_digest, media_type, size_bytes, created_by, created_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (tenant_id, content_digest) DO NOTHING
       RETURNING content_digest`,
      [
        record.tenantId,
        record.contentDigest,
        record.mediaType,
        record.sizeBytes,
        record.createdBy,
        record.createdAt
      ]
    );
    return result.rowCount === 1 ? 'created' : 'exists';
  }

  async getAssetMeta(
    tenantId: string,
    contentDigest: string
  ): Promise<SkillAssetMetaRecord | null> {
    const result = await this.pool.query<AssetRow>(
      'SELECT * FROM skill_assets WHERE tenant_id=$1 AND content_digest=$2',
      [tenantId, contentDigest]
    );
    const row = result.rows[0];
    return row
      ? {
          tenantId: row.tenant_id,
          contentDigest: row.content_digest,
          mediaType: row.media_type,
          sizeBytes: Number(row.size_bytes),
          createdBy: row.created_by,
          createdAt: row.created_at
        }
      : null;
  }
}
