import { sha256Hex } from '@keeco/contracts/sha256';
import { newEntityId } from '@keeco/ids';
import {
  appStoreItemInputSchema,
  appStoreItemSchema,
  appStoreOwnerSchema,
  appStoreVersionInputSchema,
  type AppStoreItem,
  type AppStoreItemInput,
  type AppStoreOwner,
  type AppStoreVersion,
  type AppStoreVersionInput
} from '@keeco/contracts';
import type { SqliteStatement } from '@keeco/storage';
import { AppStoreError, type AppStoreCatalog } from './catalog.js';

/** Trusted producer input, never accepted from HTTP. Source keys/revisions are
 * product identifiers, not entity IDs. Artifact is descriptive UTF-8 data only. */
export interface AppStoreSourceInput {
  /** Version 2 is developer publication; absent fields retain immutable native v1 history. */
  schemaVersion?: 2 | 3;
  sourceClass?: 'developer-tool' | 'external';
  /** Immutable observed head for a new explicit developer publication intent. */
  publicationHead?: AppStoreItem['head'];
  sourceIdentity: string;
  sourceKey: string;
  revision: string;
  predecessor: string | null;
  item: AppStoreItemInput;
  version: AppStoreVersionInput;
  artifact: string;
}
export interface AppStoreSourceRecord extends AppStoreSourceInput {
  itemId: string;
  versionId: string;
}
export interface AppStoreSourceReservation {
  item: AppStoreItem;
  version: AppStoreVersion;
  source: AppStoreSourceRecord;
}
export function descriptionDigest(artifact: string): string {
  return `sha256:${sha256Hex(artifact)}`;
}
export function validateSource(input: AppStoreSourceInput): AppStoreSourceInput {
  const key = (value: string) =>
    typeof value === 'string' && /^[a-zA-Z0-9._:/-]{1,160}$/.test(value);
  if (
    !key(input.sourceIdentity) ||
    !key(input.sourceKey) ||
    !key(input.revision) ||
    (input.predecessor !== null &&
      (!key(input.predecessor) || input.predecessor === input.revision)) ||
    typeof input.artifact !== 'string' ||
    new TextEncoder().encode(input.artifact).byteLength > 128_000
  )
    throw new AppStoreError('app_store_invalid');
  const item = appStoreItemInputSchema.parse(input.item),
    version = appStoreVersionInputSchema.parse(input.version);
  const developer = input.schemaVersion === 2 && input.sourceClass === 'developer-tool';
  const external = input.schemaVersion === 3 && input.sourceClass === 'external';
  const explicit = developer || external;
  if ((input.schemaVersion !== undefined || input.sourceClass !== undefined) && !explicit)
    throw new AppStoreError('app_store_source_drift');
  if (
    input.publicationHead !== undefined &&
    (!explicit || !appStoreItemSchema.shape.head.safeParse(input.publicationHead).success)
  )
    throw new AppStoreError('app_store_source_drift');
  if (
    (!explicit && item.visibility !== 'owner') ||
    (explicit && version.manifest.systemEssential) ||
    version.artifactDigest !== descriptionDigest(input.artifact)
  )
    throw new AppStoreError('app_store_source_drift');
  return {
    ...(developer ? { schemaVersion: 2 as const, sourceClass: 'developer-tool' as const } : {}),
    ...(external ? { schemaVersion: 3 as const, sourceClass: 'external' as const } : {}),
    ...(input.publicationHead !== undefined
      ? { publicationHead: { ...input.publicationHead } }
      : {}),
    sourceIdentity: input.sourceIdentity,
    sourceKey: input.sourceKey,
    revision: input.revision,
    predecessor: input.predecessor,
    item,
    version,
    artifact: input.artifact
  };
}

/** A retry cannot replace its original intent with a newly observed control revision. */
export function assertSourcePublicationHead(
  source: AppStoreSourceInput,
  head: AppStoreItem['head']
): void {
  if (source.sourceClass !== 'developer-tool' && source.sourceClass !== 'external') return;
  if (!source.publicationHead) throw new AppStoreError('app_store_source_drift');
  if (
    source.publicationHead.revision !== head.revision ||
    source.publicationHead.versionId !== head.versionId
  )
    throw new AppStoreError('app_store_revision_conflict');
}

/** Shared validation and SQL batch planning. The adapter holds the catalog lock;
 * item/head/version/source inserts commit together. No async SQLite transaction. */
type SourceStatement = { sql: string; params: (string | number | null)[] };
export async function sourceReservation(
  catalog: AppStoreCatalog,
  owner: AppStoreOwner,
  raw: AppStoreSourceInput,
  itemId: string | null,
  existing: AppStoreSourceRecord | null,
  headSource: AppStoreSourceRecord | null
): Promise<{ result: AppStoreSourceReservation; statements: SourceStatement[] }> {
  appStoreOwnerSchema.parse(owner);
  const input = validateSource(raw);
  let item = itemId ? await catalog.getItem(owner, itemId) : null;
  if (itemId && (!item || item.owner.kind !== owner.kind || item.owner.id !== owner.id))
    throw new AppStoreError('app_store_source_drift');
  if (existing) {
    const { itemId: mappedItem, versionId, ...content } = existing;
    if (mappedItem !== itemId || JSON.stringify(content) !== JSON.stringify(input))
      throw new AppStoreError('app_store_source_drift');
    const version = await catalog.getVersion(owner, mappedItem, versionId);
    if (
      !version ||
      JSON.stringify({
        label: version.label,
        artifactDigest: version.artifactDigest,
        manifest: version.manifest
      }) !== JSON.stringify(input.version)
    )
      throw new AppStoreError('app_store_source_drift');
    return { result: { item: item!, version, source: existing }, statements: [] };
  }
  const explicit = input.sourceClass === 'developer-tool' || input.sourceClass === 'external';
  if (item)
    for (const retained of await catalog.listVersions(owner, item.id)) {
      const provenance = await catalog.getSource(owner, item.id, retained.id);
      if (provenance && provenance.sourceClass !== input.sourceClass)
        throw new AppStoreError('app_store_source_drift');
    }
  if (explicit) {
    assertSourcePublicationHead(input, item?.head ?? { versionId: null, revision: 0 });
    // Class belongs to the immutable source history, even when its head is absent.
    if (item && (await catalog.hasNativeProvenance(owner, item.id)))
      throw new AppStoreError('app_store_source_drift');
    if (
      item?.head.versionId
        ? !headSource || headSource.revision !== input.predecessor
        : input.predecessor !== null
    )
      throw new AppStoreError('app_store_source_drift');
  } else {
    // Native bootstrap never resurrects an intentionally withdrawn/revoked head.
    if (item && !item.head.versionId && item.head.revision > 0)
      throw new AppStoreError('app_store_unpublished');
    if (item && (!item.head.versionId || !headSource || headSource.revision !== input.predecessor))
      throw new AppStoreError('app_store_source_drift');
  }
  if (!explicit && item?.head.versionId) {
    const head = await catalog.getVersion(owner, item.id, item.head.versionId);
    if (!head) throw new AppStoreError('app_store_source_drift');
    if (head.revokedAt) throw new AppStoreError('app_store_version_revoked');
  }
  if (
    item &&
    (await catalog.listVersions(owner, item.id)).some(
      (version) => version.label === input.version.label
    )
  )
    throw new AppStoreError('app_store_source_drift');
  const now = new Date().toISOString(),
    statements: SourceStatement[] = [];
  if (!item) {
    item = {
      ...input.item,
      visibility: 'owner',
      id: newEntityId(),
      owner,
      createdAt: now,
      head: { versionId: null, revision: 0 }
    };
    statements.push(
      {
        sql: `INSERT INTO plugin_resource_items(id,owner_kind,owner_id,kind,name,summary,publisher_name,visibility,created_at) VALUES(?,?,?,?,?,?,?,?,?)`,
        params: [
          item.id,
          owner.kind,
          owner.id,
          item.kind,
          item.name,
          item.summary,
          item.publisherName,
          item.visibility,
          now
        ]
      },
      {
        sql: 'INSERT INTO plugin_resource_item_heads(item_id,version_id,revision) VALUES(?,NULL,0)',
        params: [item.id]
      },
      {
        sql: 'INSERT INTO plugin_resource_source_items(owner_kind,owner_id,source_identity,source_key,item_id) VALUES(?,?,?,?,?)',
        params: [owner.kind, owner.id, input.sourceIdentity, input.sourceKey, item.id]
      }
    );
  } else if (
    !explicit &&
    JSON.stringify({
      kind: item.kind,
      name: item.name,
      summary: item.summary,
      publisherName: item.publisherName,
      visibility: item.visibility
    }) !== JSON.stringify(input.item)
  ) {
    // Item metadata is currently immutable: a release cannot silently rename it.
    throw new AppStoreError('app_store_source_drift');
  }
  if (
    headSource &&
    (headSource.sourceClass ?? 'native-infrastructure') !==
      (input.sourceClass ?? 'native-infrastructure')
  )
    throw new AppStoreError('app_store_source_drift');
  const version: AppStoreVersion = {
    ...input.version,
    id: newEntityId(),
    itemId: item.id,
    createdAt: now,
    revokedAt: null
  };
  statements.push(
    {
      sql: 'INSERT INTO plugin_resource_versions(id,item_id,label,artifact_digest,manifest_json,created_at) VALUES(?,?,?,?,?,?)',
      params: [
        version.id,
        item.id,
        version.label,
        version.artifactDigest,
        JSON.stringify(version.manifest),
        now
      ]
    },
    {
      sql: 'INSERT INTO plugin_resource_source_revisions(item_id,source_revision,version_id,definition_json) VALUES(?,?,?,?)',
      params: [item.id, input.revision, version.id, JSON.stringify(input)]
    }
  );
  return {
    result: { item, version, source: { ...input, itemId: item.id, versionId: version.id } },
    statements
  };
}

export const sourceSchema: SqliteStatement[] = [
  {
    sql: `CREATE TABLE store_source_items (
    owner_kind TEXT NOT NULL, owner_id TEXT NOT NULL, source_identity TEXT NOT NULL, source_key TEXT NOT NULL,
    item_id TEXT NOT NULL UNIQUE REFERENCES store_items(id),
    PRIMARY KEY(owner_kind,owner_id,source_identity,source_key))`
  },
  {
    sql: `CREATE TABLE store_source_revisions (
    item_id TEXT NOT NULL REFERENCES store_source_items(item_id), source_revision TEXT NOT NULL,
    version_id TEXT NOT NULL UNIQUE, definition_json TEXT NOT NULL,
    PRIMARY KEY(item_id,source_revision), FOREIGN KEY(item_id,version_id) REFERENCES store_versions(item_id,id))`
  },
  {
    sql: `CREATE TRIGGER store_source_item_immutable BEFORE UPDATE ON store_source_items BEGIN SELECT RAISE(ABORT,'app_store_source_immutable'); END`
  },
  {
    sql: `CREATE TRIGGER store_source_revision_immutable BEFORE UPDATE ON store_source_revisions BEGIN SELECT RAISE(ABORT,'app_store_source_immutable'); END`
  }
];
