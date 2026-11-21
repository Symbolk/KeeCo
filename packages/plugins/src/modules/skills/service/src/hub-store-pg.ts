import type { Pool, QueryResultRow } from 'pg';
import type {
  HubAcquisitionRecord,
  HubAcquisitionStatus,
  HubInspectionFinding,
  HubSkillUseFacts
} from './hub-contracts.js';
import type { HubAcquisitionPatch, HubUseFactFilter, SkillHubStore } from './hub-store.js';

interface AcquisitionRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  token: string;
  actor_user_id: string;
  source_key: string;
  remote_asset_id: string;
  publish_source: string | null;
  requested_version: string | null;
  actual_version: string | null;
  archive_digest: string | null;
  declared_digest: string | null;
  preview_manifest_digest: string | null;
  manifest_digest: string | null;
  entry_content_digest: string | null;
  source_kind: string | null;
  source_url: string | null;
  final_url: string | null;
  fetched_at: Date | null;
  inspection_version: number;
  findings: unknown;
  status: HubAcquisitionStatus;
  failure: { code: string; message: string } | null;
  installable: boolean;
  local_skill_id: string | null;
  local_revision_id: string | null;
  publication_digest: string | null;
  created_at: Date;
  updated_at: Date;
}

interface UseFactRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  principal_user_id: string;
  session_id: string | null;
  input_id: string | null;
  run_id: string | null;
  call_id: string | null;
  skill_id: string;
  revision_id: string | null;
  publication_digest: string | null;
  entry_content_digest: string | null;
  reference_digests: unknown;
  use_kind: HubSkillUseFacts['useKind'];
  dedupe_key: string;
  created_at: Date;
}

const ACQUISITION_COLUMNS = `id, tenant_id, token, actor_user_id, source_key, remote_asset_id,
  publish_source, requested_version, actual_version, archive_digest, declared_digest, preview_manifest_digest, manifest_digest,
  entry_content_digest, source_kind, source_url, final_url, fetched_at, inspection_version,
  findings, status, failure, installable, local_skill_id, local_revision_id, publication_digest,
  created_at, updated_at`;

const toAcquisition = (row: AcquisitionRow): HubAcquisitionRecord => ({
  id: row.id,
  token: row.token,
  tenantId: row.tenant_id,
  actorUserId: row.actor_user_id,
  sourceKey: row.source_key,
  remoteAssetId: row.remote_asset_id,
  publishSource:
    row.publish_source === null
      ? undefined
      : (row.publish_source as HubAcquisitionRecord['publishSource']),
  requestedVersion: row.requested_version,
  actualVersion: row.actual_version,
  archiveDigest: row.archive_digest,
  declaredDigest: row.declared_digest,
  previewManifestDigest: row.preview_manifest_digest,
  manifestDigest: row.manifest_digest,
  entryContentDigest: row.entry_content_digest,
  sourceKind: row.source_kind === 'archive' || row.source_kind === 'url' ? row.source_kind : null,
  sourceUrl: row.source_url,
  finalUrl: row.final_url,
  fetchedAt: row.fetched_at ? row.fetched_at.toISOString() : null,
  inspectionVersion: Number(row.inspection_version),
  findings: Array.isArray(row.findings) ? (row.findings as HubInspectionFinding[]) : [],
  status: row.status,
  failure: row.failure,
  installable: row.installable,
  localSkillId: row.local_skill_id,
  localRevisionId: row.local_revision_id,
  publicationDigest: row.publication_digest,
  createdAt: row.created_at.toISOString(),
  updatedAt: row.updated_at.toISOString()
});

const toUseFact = (row: UseFactRow): HubSkillUseFacts => ({
  id: row.id,
  tenantId: row.tenant_id,
  principalUserId: row.principal_user_id,
  sessionId: row.session_id,
  inputId: row.input_id,
  runId: row.run_id,
  callId: row.call_id,
  skillId: row.skill_id,
  revisionId: row.revision_id,
  publicationDigest: row.publication_digest,
  entryContentDigest: row.entry_content_digest,
  referenceDigests: Array.isArray(row.reference_digests) ? (row.reference_digests as string[]) : [],
  useKind: row.use_kind,
  dedupeKey: row.dedupe_key,
  createdAt: row.created_at.toISOString()
});

function patchAssignments(patch: HubAcquisitionPatch): {
  sets: string[];
  values: unknown[];
} {
  const sets: string[] = [];
  const values: unknown[] = [];
  const column = (name: string, value: unknown): void => {
    values.push(value);
    sets.push(`${name} = $${values.length}`);
  };
  if ('publishSource' in patch) column('publish_source', patch.publishSource ?? null);
  if ('requestedVersion' in patch) column('requested_version', patch.requestedVersion ?? null);
  if ('actualVersion' in patch) column('actual_version', patch.actualVersion ?? null);
  if ('declaredDigest' in patch) column('declared_digest', patch.declaredDigest ?? null);
  if ('previewManifestDigest' in patch)
    column('preview_manifest_digest', patch.previewManifestDigest ?? null);
  if ('archiveDigest' in patch) column('archive_digest', patch.archiveDigest ?? null);
  if ('manifestDigest' in patch) column('manifest_digest', patch.manifestDigest ?? null);
  if ('entryContentDigest' in patch)
    column('entry_content_digest', patch.entryContentDigest ?? null);
  if ('sourceKind' in patch) column('source_kind', patch.sourceKind ?? null);
  if ('sourceUrl' in patch) column('source_url', patch.sourceUrl ?? null);
  if ('finalUrl' in patch) column('final_url', patch.finalUrl ?? null);
  if ('fetchedAt' in patch)
    column('fetched_at', patch.fetchedAt ? new Date(patch.fetchedAt) : null);
  if ('inspectionVersion' in patch) column('inspection_version', patch.inspectionVersion);
  if ('findings' in patch) column('findings', JSON.stringify(patch.findings ?? []));
  if ('status' in patch) column('status', patch.status);
  if ('failure' in patch) column('failure', patch.failure ? JSON.stringify(patch.failure) : null);
  if ('installable' in patch) column('installable', patch.installable);
  if ('localSkillId' in patch) column('local_skill_id', patch.localSkillId ?? null);
  if ('localRevisionId' in patch) column('local_revision_id', patch.localRevisionId ?? null);
  if ('publicationDigest' in patch) column('publication_digest', patch.publicationDigest ?? null);
  return { sets, values };
}

export class PgSkillHubStore implements SkillHubStore {
  constructor(private readonly pool: Pool) {}

  /**
   * Cross-process advisory lock serializing confirmations of the same
   * acquisition fingerprint (API and worker share this database).
   */
  async withLock<T>(key: string, operation: () => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('SELECT pg_advisory_lock(hashtextextended($1::text, 0))', [key]);
      try {
        return await operation();
      } finally {
        await client
          .query('SELECT pg_advisory_unlock(hashtextextended($1::text, 0))', [key])
          .catch(() => undefined);
      }
    } finally {
      client.release();
    }
  }

  async insertAcquisition(record: HubAcquisitionRecord): Promise<'created' | 'conflict'> {
    const result = await this.pool.query(
      `INSERT INTO skill_hub_acquisitions
         (id, tenant_id, token, actor_user_id, source_key, remote_asset_id, publish_source,
          requested_version, actual_version, archive_digest, manifest_digest, entry_content_digest,
          source_kind, source_url, final_url, fetched_at, inspection_version, findings, status,
          failure, installable, local_skill_id, local_revision_id, publication_digest, declared_digest, preview_manifest_digest)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26)
       ON CONFLICT (tenant_id, token) DO NOTHING`,
      [
        record.id,
        record.tenantId,
        record.token,
        record.actorUserId,
        record.sourceKey,
        record.remoteAssetId,
        record.publishSource ?? null,
        record.requestedVersion,
        record.actualVersion,
        record.archiveDigest,
        record.manifestDigest,
        record.entryContentDigest,
        record.sourceKind,
        record.sourceUrl,
        record.finalUrl,
        record.fetchedAt ? new Date(record.fetchedAt) : null,
        record.inspectionVersion,
        JSON.stringify(record.findings),
        record.status,
        record.failure ? JSON.stringify(record.failure) : null,
        record.installable,
        record.localSkillId,
        record.localRevisionId,
        record.publicationDigest,
        record.declaredDigest ?? null,
        record.previewManifestDigest ?? null
      ]
    );
    return result.rowCount === 1 ? 'created' : 'conflict';
  }

  private async by(
    tenantId: string,
    where: string,
    value: string
  ): Promise<HubAcquisitionRecord | null> {
    const row = (
      await this.pool.query<AcquisitionRow>(
        `SELECT ${ACQUISITION_COLUMNS} FROM skill_hub_acquisitions
          WHERE tenant_id = $1 AND ${where} = $2`,
        [tenantId, value]
      )
    ).rows[0];
    return row ? toAcquisition(row) : null;
  }

  getAcquisition(tenantId: string, id: string): Promise<HubAcquisitionRecord | null> {
    return this.by(tenantId, 'id', id);
  }

  getAcquisitionByToken(tenantId: string, token: string): Promise<HubAcquisitionRecord | null> {
    return this.by(tenantId, 'token', token);
  }

  async findInstalledAcquisition(
    tenantId: string,
    sourceKey: string,
    remoteAssetId: string,
    actualVersion: string,
    archiveDigest: string
  ): Promise<HubAcquisitionRecord | null> {
    const row = (
      await this.pool.query<AcquisitionRow>(
        `SELECT ${ACQUISITION_COLUMNS} FROM skill_hub_acquisitions
          WHERE tenant_id = $1 AND source_key = $2 AND remote_asset_id = $3
            AND actual_version = $4 AND archive_digest = $5 AND status = 'installed'
          ORDER BY created_at ASC LIMIT 1`,
        [tenantId, sourceKey, remoteAssetId, actualVersion, archiveDigest]
      )
    ).rows[0];
    return row ? toAcquisition(row) : null;
  }

  async transitionAcquisition(
    tenantId: string,
    id: string,
    expected: readonly HubAcquisitionStatus[],
    patch: HubAcquisitionPatch
  ): Promise<HubAcquisitionRecord | null> {
    const { sets, values } = patchAssignments(patch);
    if (sets.length === 0) return this.getAcquisition(tenantId, id);
    values.push(tenantId, id, expected);
    const row = (
      await this.pool.query<AcquisitionRow>(
        `UPDATE skill_hub_acquisitions SET ${sets.join(', ')}, updated_at = now()
          WHERE tenant_id = $${values.length - 2} AND id = $${values.length - 1}
            AND status = ANY($${values.length})
          RETURNING ${ACQUISITION_COLUMNS}`,
        values
      )
    ).rows[0];
    return row ? toAcquisition(row) : null;
  }

  async updateAcquisition(
    tenantId: string,
    id: string,
    patch: HubAcquisitionPatch
  ): Promise<HubAcquisitionRecord | null> {
    const { sets, values } = patchAssignments(patch);
    if (sets.length === 0) return this.getAcquisition(tenantId, id);
    values.push(tenantId, id);
    const row = (
      await this.pool.query<AcquisitionRow>(
        `UPDATE skill_hub_acquisitions SET ${sets.join(', ')}, updated_at = now()
          WHERE tenant_id = $${values.length - 1} AND id = $${values.length}
          RETURNING ${ACQUISITION_COLUMNS}`,
        values
      )
    ).rows[0];
    return row ? toAcquisition(row) : null;
  }

  async listAcquisitions(
    tenantId: string,
    filter: {
      status?: HubAcquisitionStatus;
      remoteAssetId?: string;
      limit?: number;
      before?: { createdAt: string; id: string };
    }
  ): Promise<HubAcquisitionRecord[]> {
    const conditions = ['tenant_id = $1'];
    const values: unknown[] = [tenantId];
    if (filter.status) {
      values.push(filter.status);
      conditions.push(`status = $${values.length}`);
    }
    if (filter.remoteAssetId) {
      values.push(filter.remoteAssetId);
      conditions.push(`remote_asset_id = $${values.length}`);
    }
    if (filter.before) {
      values.push(filter.before.createdAt, filter.before.id);
      conditions.push(`(created_at,id) < ($${values.length - 1},$${values.length})`);
    }
    values.push(Math.min(filter.limit ?? 100, 500));
    const rows = await this.pool.query<AcquisitionRow>(
      `SELECT ${ACQUISITION_COLUMNS} FROM skill_hub_acquisitions
         WHERE ${conditions.join(' AND ')}
         ORDER BY created_at DESC, id DESC LIMIT $${values.length}`,
      values
    );
    return rows.rows.map(toAcquisition);
  }

  async findInstalledByLocalSkill(
    tenantId: string,
    localSkillId: string
  ): Promise<HubAcquisitionRecord | null> {
    const rows = await this.pool.query<AcquisitionRow>(
      `SELECT ${ACQUISITION_COLUMNS} FROM skill_hub_acquisitions
         WHERE tenant_id = $1 AND local_skill_id = $2 AND status = 'installed'
         ORDER BY updated_at DESC LIMIT 1`,
      [tenantId, localSkillId]
    );
    return rows.rows[0] ? toAcquisition(rows.rows[0]) : null;
  }

  async insertUseFact(fact: HubSkillUseFacts): Promise<'created' | 'replayed'> {
    const result = await this.pool.query(
      `INSERT INTO skill_use_facts
         (id, tenant_id, principal_user_id, session_id, input_id, run_id, call_id, skill_id,
          revision_id, publication_digest, entry_content_digest, reference_digests, use_kind,
          dedupe_key)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       ON CONFLICT (tenant_id, dedupe_key) DO NOTHING`,
      [
        fact.id,
        fact.tenantId,
        fact.principalUserId,
        fact.sessionId,
        fact.inputId,
        fact.runId,
        fact.callId,
        fact.skillId,
        fact.revisionId,
        fact.publicationDigest,
        fact.entryContentDigest,
        JSON.stringify(fact.referenceDigests),
        fact.useKind,
        fact.dedupeKey
      ]
    );
    return result.rowCount === 1 ? 'created' : 'replayed';
  }

  async listUseFacts(tenantId: string, filter: HubUseFactFilter): Promise<HubSkillUseFacts[]> {
    const conditions = ['tenant_id = $1'];
    const values: unknown[] = [tenantId];
    if (filter.principalUserId) {
      values.push(filter.principalUserId);
      conditions.push(`principal_user_id = $${values.length}`);
    }
    if (filter.sessionId) {
      values.push(filter.sessionId);
      conditions.push(`session_id = $${values.length}`);
    }
    if (filter.runId) {
      values.push(filter.runId);
      conditions.push(`run_id = $${values.length}`);
    }
    if (filter.skillId) {
      values.push(filter.skillId);
      conditions.push(`skill_id = $${values.length}`);
    }
    if (filter.useKind) {
      values.push(filter.useKind);
      conditions.push(`use_kind = $${values.length}`);
    }
    values.push(Math.min(filter.limit ?? 200, 1000));
    const rows = await this.pool.query<UseFactRow>(
      `SELECT id, tenant_id, principal_user_id, session_id, input_id, run_id, call_id, skill_id,
              revision_id, publication_digest, entry_content_digest, reference_digests, use_kind,
              dedupe_key, created_at
         FROM skill_use_facts WHERE ${conditions.join(' AND ')}
         ORDER BY created_at DESC LIMIT $${values.length}`,
      values
    );
    return rows.rows.map(toUseFact);
  }
}
