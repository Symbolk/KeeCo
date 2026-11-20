import {
  installedResourceQuery,
  sourceVersionQuery,
  readSourceVersion
} from './source-version-read.js';
import {
  sourceReservation,
  assertSourcePublicationHead,
  validateSource,
  type AppStoreSourceInput,
  type AppStoreSourceRecord,
  type AppStoreSourceReservation
} from './sources.js';
import {
  publicationBinding,
  requiresInfrastructureAdmission,
  validatePublicationEvidence,
  type AppStoreAdmissionDecision
} from './admission.js';
import type { Pool } from 'pg';
import { pgExecutor, pgCoordinatedTransaction } from '@keeco/storage';
import { writeAppStoreStatements } from './pg-statements.js';
import { isEntityId, newEntityId } from '@keeco/ids';
import {
  appStoreItemInputSchema,
  appStoreItemSchema,
  appStoreKindSchema,
  appStoreOwnerSchema,
  appStoreVersionInputSchema,
  appStoreVersionSchema,
  type AppStoreItem,
  type AppStoreItemInput,
  type AppStoreKind,
  type AppStoreOwner,
  type AppStoreVersion,
  type AppStoreVersionInput
} from '@keeco/contracts';
import { AppStoreError, type AppStoreCatalog } from './catalog.js';

const itemQuery = `SELECT i.*,h.version_id,h.revision FROM plugin_resource_items i
  JOIN plugin_resource_item_heads h ON h.item_id=i.id`;
// Public discovery includes only a published, non-revoked head. Owner drafts
// remain visible for management. Neither visibility condition grants use.
const visibleTo = (
  offset = 0
): string => `((i.owner_kind=$${offset + 1} AND i.owner_id=$${offset + 2}) OR
  (i.visibility='public' AND EXISTS(SELECT 1 FROM plugin_resource_versions v
   WHERE v.id=h.version_id AND v.item_id=i.id AND v.published_at IS NOT NULL AND v.revoked_at IS NULL)))`;

export class PgAppStoreCatalog implements AppStoreCatalog {
  constructor(private readonly pool: Pool) {}

  async findSource(owner: AppStoreOwner, identity: string, key: string, revision: string) {
    validate(appStoreOwnerSchema, owner);
    const row = (
      await pgExecutor(this.pool).query(
        'SELECT s.item_id,r.version_id FROM plugin_resource_source_items s LEFT JOIN plugin_resource_source_revisions r ON r.item_id=s.item_id AND r.source_revision=$5 WHERE s.owner_kind=$1 AND s.owner_id=$2 AND s.source_identity=$3 AND s.source_key=$4',
        [owner.kind, owner.id, identity, key, revision]
      )
    ).rows[0];
    if (!row) return null;
    const item = await this.getItem(owner, String(row['item_id']));
    if (!item || item.owner.kind !== owner.kind || item.owner.id !== owner.id)
      throw new AppStoreError('app_store_source_drift');
    const source = row['version_id']
      ? await this.getSource(owner, item.id, String(row['version_id']))
      : null;
    return { item, source };
  }
  async getSourceOwner(itemId: string): Promise<AppStoreOwner | null> {
    requireId(itemId);
    const row = (
      await pgExecutor(this.pool).query(
        'SELECT owner_kind,owner_id FROM plugin_resource_source_items WHERE item_id=$1',
        [itemId]
      )
    ).rows[0];
    return row ? appStoreOwnerSchema.parse({ kind: row['owner_kind'], id: row['owner_id'] }) : null;
  }
  async getSource(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string
  ): Promise<AppStoreSourceRecord | null> {
    validate(appStoreOwnerSchema, owner);
    requireId(itemId);
    requireId(versionId);
    const row = (
      await pgExecutor(this.pool).query(
        'SELECT r.definition_json,r.item_id,r.version_id FROM plugin_resource_source_revisions r JOIN plugin_resource_source_items s ON s.item_id=r.item_id WHERE s.owner_kind=$1 AND s.owner_id=$2 AND r.item_id=$3 AND r.version_id=$4',
        [owner.kind, owner.id, itemId, versionId]
      )
    ).rows[0];
    return row
      ? ({
          ...JSON.parse(String(row['definition_json'])),
          itemId: String(row['item_id']),
          versionId: String(row['version_id'])
        } as AppStoreSourceRecord)
      : null;
  }
  async getSourceVersion(owner: AppStoreOwner, itemId: string, versionId: string) {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(itemId);
    requireId(versionId);
    return readSourceVersion(
      (
        await pgExecutor(this.pool).query(sourceVersionQuery('pg'), [
          actor.kind,
          actor.id,
          itemId,
          versionId
        ])
      ).rows[0]
    );
  }
  async reserveSource(
    owner: AppStoreOwner,
    input: AppStoreSourceInput
  ): Promise<AppStoreSourceReservation> {
    validate(appStoreOwnerSchema, owner);
    validateSource(input);
    return pgCoordinatedTransaction(this.pool, 'app-store:catalog', async () => {
      const mapped = (
        await pgExecutor(this.pool).query(
          'SELECT item_id FROM plugin_resource_source_items WHERE owner_kind=$1 AND owner_id=$2 AND source_identity=$3 AND source_key=$4',
          [owner.kind, owner.id, input.sourceIdentity, input.sourceKey]
        )
      ).rows[0];
      const itemId = mapped ? String(mapped['item_id']) : null;
      const row = itemId
        ? (
            await pgExecutor(this.pool).query(
              'SELECT version_id FROM plugin_resource_source_revisions WHERE item_id=$1 AND source_revision=$2',
              [itemId, input.revision]
            )
          ).rows[0]
        : undefined;
      const existing = row ? await this.getSource(owner, itemId!, String(row['version_id'])) : null;
      const item = itemId ? await this.getItem(owner, itemId) : null;
      const headSource = item?.head.versionId
        ? await this.getSource(owner, item.id, item.head.versionId)
        : null;
      const planned = await sourceReservation(this, owner, input, itemId, existing, headSource);
      if (planned.statements.length)
        await writeAppStoreStatements(
          this.pool,
          planned.statements.map((statement) => {
            let i = 0;
            return { ...statement, sql: statement.sql.replaceAll('?', () => '$' + String(++i)) };
          })
        );
      return planned.result;
    });
  }

  async createItem(owner: AppStoreOwner, input: AppStoreItemInput): Promise<AppStoreItem> {
    const actor = validate(appStoreOwnerSchema, owner);
    const data = validate(appStoreItemInputSchema, input);
    const id = newEntityId();
    const createdAt = new Date().toISOString();
    await writeAppStoreStatements(this.pool, [
      {
        sql: `INSERT INTO plugin_resource_items
        (id,owner_kind,owner_id,kind,name,summary,publisher_name,visibility,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        params: [
          id,
          actor.kind,
          actor.id,
          data.kind,
          data.name,
          data.summary,
          data.publisherName,
          data.visibility,
          createdAt
        ]
      },
      {
        sql: 'INSERT INTO plugin_resource_item_heads(item_id,version_id,revision) VALUES($1,NULL,0)',
        params: [id]
      }
    ]);
    return { ...data, id, owner: actor, createdAt, head: { versionId: null, revision: 0 } };
  }

  async getItem(owner: AppStoreOwner, itemId: string): Promise<AppStoreItem | null> {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(itemId);
    const row = (
      await pgExecutor(this.pool).query(`${itemQuery} WHERE i.id=$1 AND ${visibleTo(1)}`, [
        itemId,
        actor.kind,
        actor.id
      ])
    ).rows[0];
    return row ? readItem(row) : null;
  }

  async installedResource(owner: AppStoreOwner, installationId: string) {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(installationId);
    const row = (
      await pgExecutor(this.pool).query(installedResourceQuery('pg'), [
        installationId,
        actor.kind,
        actor.id
      ])
    ).rows[0];
    if (!row) return null;
    const item = readItem(row);
    const version = readVersion({
      ...row,
      id: row['pinned_id']!,
      item_id: item.id,
      created_at: row['version_created_at']!
    });
    return { item, version };
  }

  async listItems(owner: AppStoreOwner, kind?: AppStoreKind): Promise<AppStoreItem[]> {
    const actor = validate(appStoreOwnerSchema, owner);
    if (kind !== undefined) validate(appStoreKindSchema, kind);
    const rows = (
      await pgExecutor(this.pool).query(
        `${itemQuery} WHERE ${visibleTo()}${kind === undefined ? '' : ' AND i.kind=$3'} ORDER BY i.name,i.id`,
        [actor.kind, actor.id, ...(kind === undefined ? [] : [kind])]
      )
    ).rows;
    return rows.map(readItem);
  }

  async listVersions(owner: AppStoreOwner, itemId: string): Promise<AppStoreVersion[]> {
    await this.requireOwner(owner, itemId);
    return (
      await pgExecutor(this.pool).query(
        'SELECT * FROM plugin_resource_versions WHERE item_id=$1 ORDER BY created_at,id',
        [itemId]
      )
    ).rows.map(readVersion);
  }
  async appendVersion(
    owner: AppStoreOwner,
    itemId: string,
    input: AppStoreVersionInput,
    rejectNative = false
  ): Promise<AppStoreVersion> {
    const data = validate(appStoreVersionInputSchema, input);
    return pgCoordinatedTransaction(this.pool, 'app-store:catalog', async () => {
      await this.requireOwner(owner, itemId);
      if (rejectNative && (await this.hasNativeProvenance(owner, itemId)))
        throw new AppStoreError('app_store_forbidden');
      const existing = (
        await pgExecutor(this.pool).query(
          'SELECT * FROM plugin_resource_versions WHERE item_id=$1 AND label=$2',
          [itemId, data.label]
        )
      ).rows[0];
      // Zod projects deterministic key order. Arrays retain their original order.
      const manifest = JSON.stringify(data.manifest);
      if (existing) {
        if (
          existing['artifact_digest'] !== data.artifactDigest ||
          existing['manifest_json'] !== manifest
        )
          throw new AppStoreError('app_store_version_conflict');
        return readVersion(existing);
      }
      const version: AppStoreVersion = {
        ...data,
        id: newEntityId(),
        itemId,
        createdAt: new Date().toISOString(),
        revokedAt: null
      };
      await writeAppStoreStatements(this.pool, [
        {
          sql: `INSERT INTO plugin_resource_versions(id,item_id,label,artifact_digest,manifest_json,created_at) VALUES($1,$2,$3,$4,$5,$6)`,
          params: [version.id, itemId, data.label, data.artifactDigest, manifest, version.createdAt]
        }
      ]);
      return version;
    });
  }

  async getVersion(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string
  ): Promise<AppStoreVersion | null> {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(itemId);
    requireId(versionId);
    const row = (
      await pgExecutor(this.pool).query(
        `SELECT v.* FROM plugin_resource_versions v
      JOIN plugin_resource_items i ON i.id=v.item_id JOIN plugin_resource_item_heads h ON h.item_id=i.id
      WHERE v.item_id=$1 AND v.id=$2 AND
      ((i.owner_kind=$3 AND i.owner_id=$4) OR
       (i.visibility='public' AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM plugin_resource_source_revisions sr WHERE sr.version_id=v.id AND sr.definition_json::jsonb->'item'->>'visibility' <> 'public')
        AND EXISTS(SELECT 1 FROM plugin_resource_versions current WHERE current.id=h.version_id
          AND current.published_at IS NOT NULL AND current.revoked_at IS NULL)))`,
        [itemId, versionId, actor.kind, actor.id]
      )
    ).rows[0];
    return row ? readVersion(row) : null;
  }

  async isVersionPublished(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string
  ): Promise<boolean> {
    if (!(await this.getVersion(owner, itemId, versionId))) return false;
    const row = (
      await pgExecutor(this.pool).query(
        'SELECT id FROM plugin_resource_versions WHERE item_id=$1 AND id=$2 AND published_at IS NOT NULL AND revoked_at IS NULL',
        [itemId, versionId]
      )
    ).rows[0];
    return row !== undefined;
  }

  async hasNativeProvenance(owner: AppStoreOwner, itemId: string): Promise<boolean> {
    await this.requireOwner(owner, itemId);
    const mappings = (
      await pgExecutor(this.pool).query(
        'SELECT definition_json FROM plugin_resource_source_revisions WHERE item_id=$1',
        [itemId]
      )
    ).rows;
    if (
      mappings.some((row) => JSON.parse(String(row['definition_json'])).sourceClass === undefined)
    )
      return true;
    const rows = (
      await pgExecutor(this.pool).query(
        'SELECT decision_json FROM plugin_resource_publication_admissions WHERE item_id=$1',
        [itemId]
      )
    ).rows;
    return rows.some(
      (row) =>
        (JSON.parse(String(row['decision_json'])) as AppStoreAdmissionDecision).evidence.source ===
        'native-infrastructure'
    );
  }
  async publishAdmitted(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    expectedRevision: number,
    decision: AppStoreAdmissionDecision,
    rejectNative = false
  ): Promise<AppStoreItem> {
    return this.publish(owner, itemId, versionId, expectedRevision, decision, rejectNative);
  }
  async getAdmission(
    owner: AppStoreOwner,
    itemId: string,
    revision: number
  ): Promise<AppStoreAdmissionDecision | null> {
    await this.requireOwner(owner, itemId);
    const row = (
      await pgExecutor(this.pool).query(
        'SELECT decision_json FROM plugin_resource_publication_admissions WHERE item_id=$1 AND head_revision=$2',
        [itemId, revision]
      )
    ).rows[0];
    return row ? (JSON.parse(String(row['decision_json'])) as AppStoreAdmissionDecision) : null;
  }

  async publish(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    expectedRevision: number,
    decision?: AppStoreAdmissionDecision,
    rejectNative = false
  ): Promise<AppStoreItem> {
    return pgCoordinatedTransaction(this.pool, 'app-store:catalog', async () => {
      const item = await this.requireOwner(owner, itemId);
      if (rejectNative && (await this.hasNativeProvenance(owner, itemId)))
        throw new AppStoreError('app_store_forbidden');
      requireRevision(item, expectedRevision);
      const version = await this.requireVersion(owner, itemId, versionId);
      if (version.revokedAt !== null) throw new AppStoreError('app_store_version_revoked');
      if (decision) {
        const binding = await publicationBinding(this, owner, itemId, versionId);
        validatePublicationEvidence(
          decision.evidence,
          binding,
          new Date(),
          requiresInfrastructureAdmission(version.manifest)
        );
      }
      const source = await this.getSource(owner, itemId, versionId);
      if (source) assertSourcePublicationHead(source, item.head);
      const presentation =
        source?.sourceClass === 'developer-tool' || source?.sourceClass === 'external'
          ? source.item
          : null;
      if (presentation && (!decision || decision.evidence.source !== source?.sourceClass))
        throw new AppStoreError('app_store_admission_denied');
      // Scope and presentation change only with accepted proof/head.
      await writeAppStoreStatements(this.pool, [
        ...(presentation
          ? [
              {
                sql: 'UPDATE plugin_resource_items SET name=$1,summary=$2,publisher_name=$3,visibility=$4 WHERE id=$5',
                params: [
                  presentation.name,
                  presentation.summary,
                  presentation.publisherName,
                  presentation.visibility,
                  itemId
                ]
              }
            ]
          : []),
        ...(decision
          ? [
              {
                sql: 'SELECT 1 WHERE $1::timestamptz > clock_timestamp()',
                params: [new Date(decision.evidence.expiresAt).toISOString()],
                expectRows: 1
              }
            ]
          : []),
        ...(decision
          ? decision.evidence.binding.graph
              .filter((n) => n.itemId !== itemId)
              .map((n) => ({
                sql: `SELECT v.id FROM plugin_resource_versions v JOIN plugin_resource_item_heads h ON h.item_id=v.item_id JOIN plugin_resource_versions current ON current.id=h.version_id WHERE v.item_id=$1 AND v.id=$2 AND v.published_at IS NOT NULL AND v.revoked_at IS NULL AND current.revoked_at IS NULL AND current.published_at IS NOT NULL`,
                params: [n.itemId, n.versionId],
                expectRows: 1
              }))
          : []),
        {
          sql: `UPDATE plugin_resource_item_heads SET version_id=$1,revision=revision+1 WHERE item_id=$2 AND revision=$3 RETURNING item_id`,
          params: [versionId, itemId, expectedRevision],
          expectRows: 1
        },
        {
          sql: 'UPDATE plugin_resource_versions SET published_at=COALESCE(published_at,$1) WHERE item_id=$2 AND id=$3 AND revoked_at IS NULL RETURNING id',
          params: [new Date().toISOString(), itemId, versionId],
          expectRows: 1
        },
        ...(decision
          ? [
              {
                sql: 'INSERT INTO plugin_resource_publication_admissions(id,item_id,version_id,head_revision,decision_json) VALUES($1,$2,$3,$4,$5)',
                params: [
                  decision.id,
                  itemId,
                  versionId,
                  expectedRevision + 1,
                  JSON.stringify(decision)
                ]
              }
            ]
          : [])
      ]);
      return {
        ...item,
        ...(presentation ?? {}),
        head: { versionId, revision: expectedRevision + 1 }
      };
    });
  }

  async withdraw(
    owner: AppStoreOwner,
    itemId: string,
    expectedRevision: number,
    rejectNative = false
  ): Promise<AppStoreItem> {
    return pgCoordinatedTransaction(this.pool, 'app-store:catalog', async () => {
      const item = await this.requireOwner(owner, itemId);
      if (rejectNative && (await this.hasNativeProvenance(owner, itemId)))
        throw new AppStoreError('app_store_forbidden');
      requireRevision(item, expectedRevision);
      await writeAppStoreStatements(this.pool, [
        {
          sql: 'UPDATE plugin_resource_item_heads SET version_id=NULL,revision=revision+1 WHERE item_id=$1 AND revision=$2 RETURNING item_id',
          params: [itemId, expectedRevision],
          expectRows: 1
        }
      ]);
      return { ...item, head: { versionId: null, revision: expectedRevision + 1 } };
    });
  }

  async revokeVersion(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    expectedRevision: number,
    rejectNative = false
  ): Promise<AppStoreItem> {
    return pgCoordinatedTransaction(this.pool, 'app-store:catalog', async () => {
      const item = await this.requireOwner(owner, itemId);
      if (rejectNative && (await this.hasNativeProvenance(owner, itemId)))
        throw new AppStoreError('app_store_forbidden');
      requireRevision(item, expectedRevision);
      await this.requireVersion(owner, itemId, versionId);
      const nextVersion = item.head.versionId === versionId ? null : item.head.versionId;
      await writeAppStoreStatements(this.pool, [
        {
          sql: 'UPDATE plugin_resource_item_heads SET version_id=$1,revision=revision+1 WHERE item_id=$2 AND revision=$3 RETURNING item_id',
          params: [nextVersion, itemId, expectedRevision],
          expectRows: 1
        },
        {
          sql: 'UPDATE plugin_resource_versions SET revoked_at=COALESCE(revoked_at,$1) WHERE item_id=$2 AND id=$3 RETURNING id',
          params: [new Date().toISOString(), itemId, versionId],
          expectRows: 1
        }
      ]);
      return { ...item, head: { versionId: nextVersion, revision: expectedRevision + 1 } };
    });
  }

  private async requireOwner(owner: AppStoreOwner, itemId: string): Promise<AppStoreItem> {
    const actor = validate(appStoreOwnerSchema, owner);
    requireId(itemId);
    const row = (
      await pgExecutor(this.pool).query(
        `${itemQuery} WHERE i.id=$1 AND i.owner_kind=$2 AND i.owner_id=$3`,
        [itemId, actor.kind, actor.id]
      )
    ).rows[0];
    if (!row) throw new AppStoreError('app_store_not_found');
    return readItem(row);
  }

  private async requireVersion(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string
  ): Promise<AppStoreVersion> {
    const version = await this.getVersion(owner, itemId, versionId);
    if (!version) throw new AppStoreError('app_store_not_found');
    return version;
  }
}

function validate<T>(schema: { parse(input: unknown): T }, input: unknown): T {
  try {
    return schema.parse(input);
  } catch {
    throw new AppStoreError('app_store_invalid');
  }
}

function requireId(id: string): void {
  if (!isEntityId(id)) throw new AppStoreError('app_store_invalid');
}

function requireRevision(item: AppStoreItem, revision: number): void {
  if (!Number.isSafeInteger(revision) || revision < 0) throw new AppStoreError('app_store_invalid');
  if (item.head.revision !== revision) throw new AppStoreError('app_store_revision_conflict');
}

function readItem(row: Record<string, string | number | null>): AppStoreItem {
  return appStoreItemSchema.parse({
    id: row['id'],
    kind: row['kind'],
    name: row['name'],
    summary: row['summary'],
    publisherName: row['publisher_name'],
    visibility: row['visibility'],
    owner: { kind: row['owner_kind'], id: row['owner_id'] },
    createdAt: row['created_at'],
    head: { versionId: row['version_id'], revision: row['revision'] }
  });
}

function readVersion(row: Record<string, string | number | null>): AppStoreVersion {
  return appStoreVersionSchema.parse({
    id: row['id'],
    itemId: row['item_id'],
    label: row['label'],
    artifactDigest: row['artifact_digest'],
    manifest: JSON.parse(String(row['manifest_json'])),
    createdAt: row['created_at'],
    revokedAt: row['revoked_at']
  });
}
