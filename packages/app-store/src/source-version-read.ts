import { appStoreItemSchema, appStoreVersionSchema } from '@keeco/contracts';
import type { AppStoreSourceVersion } from './catalog.js';

/** A single statement keeps source, item and historical version facts coherent.
 * Missing visible item/version records remain distinct from a missing source. */
export function sourceVersionQuery(dialect: 'sqlite' | 'pg') {
  const parameter = (index: number) => (dialect === 'pg' ? `$${index}` : `?${index}`);
  const sourceVisibility =
    dialect === 'pg'
      ? "sr.definition_json::jsonb->'item'->>'visibility'"
      : "json_extract(sr.definition_json,'$.item.visibility')";
  const owned = '(i.owner_kind=s.owner_kind AND i.owner_id=s.owner_id)';
  return `SELECT r.definition_json,r.item_id AS source_item_id,r.version_id AS source_version_id,
    i.id AS item_id,i.kind,i.name,i.summary,i.publisher_name,i.visibility,i.owner_kind,i.owner_id,
    i.created_at AS item_created_at,h.version_id AS head_version_id,h.revision AS head_revision,
    v.id AS version_id,v.item_id AS version_item_id,v.label,v.artifact_digest,v.manifest_json,
    v.created_at AS version_created_at,v.revoked_at
    FROM plugin_resource_source_revisions r JOIN plugin_resource_source_items s ON s.item_id=r.item_id
    LEFT JOIN plugin_resource_items i ON i.id=r.item_id AND (${owned} OR
      (i.visibility='public' AND EXISTS(SELECT 1 FROM plugin_resource_item_heads head
        JOIN plugin_resource_versions current ON current.id=head.version_id AND current.item_id=i.id
        WHERE head.item_id=i.id AND current.published_at IS NOT NULL AND current.revoked_at IS NULL)))
    LEFT JOIN plugin_resource_item_heads h ON h.item_id=i.id
    LEFT JOIN plugin_resource_versions v ON v.id=r.version_id AND v.item_id=i.id AND h.item_id IS NOT NULL AND
      (${owned} OR (i.visibility='public' AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM plugin_resource_source_revisions sr WHERE sr.version_id=v.id AND ${sourceVisibility} <> 'public')
        AND EXISTS(SELECT 1 FROM plugin_resource_versions current WHERE current.id=h.version_id
          AND current.published_at IS NOT NULL AND current.revoked_at IS NULL)))
    WHERE s.owner_kind=${parameter(1)} AND s.owner_id=${parameter(2)}
      AND r.item_id=${parameter(3)} AND r.version_id=${parameter(4)}`;
}

export function readSourceVersion(
  row: Record<string, unknown> | undefined
): AppStoreSourceVersion | null {
  if (!row) return null;
  return {
    source: {
      ...JSON.parse(String(row['definition_json'])),
      itemId: String(row['source_item_id']),
      versionId: String(row['source_version_id'])
    },
    item:
      row['item_id'] != null && row['head_revision'] != null
        ? appStoreItemSchema.parse({
            id: row['item_id'],
            kind: row['kind'],
            name: row['name'],
            summary: row['summary'],
            publisherName: row['publisher_name'],
            visibility: row['visibility'],
            owner: { kind: row['owner_kind'], id: row['owner_id'] },
            createdAt: row['item_created_at'],
            head: { versionId: row['head_version_id'], revision: row['head_revision'] }
          })
        : null,
    version:
      row['version_id'] != null
        ? appStoreVersionSchema.parse({
            id: row['version_id'],
            itemId: row['version_item_id'],
            label: row['label'],
            artifactDigest: row['artifact_digest'],
            manifest: JSON.parse(String(row['manifest_json'])),
            createdAt: row['version_created_at'],
            revokedAt: row['revoked_at']
          })
        : null
  };
}

/** Look up the version from the owner's effective revision, or the candidate on
 * a first install. A later draft of the same resource is never a match. */
export function installedResourceQuery(dialect: 'sqlite' | 'pg') {
  const param = (n: number) => (dialect === 'pg' ? '$' + n : '?' + n);
  const field = (column: string, key: string) =>
    dialect === 'pg' ? `${column}::jsonb->>'${key}'` : `json_extract(${column}, '$.${key}')`;
  return `SELECT i.*, h.revision, CASE WHEN h.version_id=v.id THEN v.id END AS version_id,
      v.id AS pinned_id, v.label, v.artifact_digest, v.manifest_json,
      v.created_at AS version_created_at, v.revoked_at
    FROM plugin_resource_installations ins
    JOIN plugin_resource_items i ON i.id=ins.item_id
    JOIN plugin_resource_item_heads h ON h.item_id=i.id
    JOIN plugin_resource_install_operations o ON o.id=ins.operation_id AND o.installation_id=ins.id
    LEFT JOIN plugin_resource_install_revisions r ON r.installation_id=ins.id
      AND r.id=${field('ins.record_json', 'effectiveRevisionId')}
    JOIN plugin_resource_install_plans p ON p.id=COALESCE(r.plan_id, o.plan_id)
      AND p.owner_kind=ins.owner_kind AND p.owner_id=ins.owner_id AND p.item_id=i.id
    JOIN plugin_resource_versions v ON v.id=${field('p.record_json', 'versionId')} AND v.item_id=i.id
    WHERE ins.id=${param(1)} AND ins.owner_kind=${param(2)} AND ins.owner_id=${param(3)}
      AND i.kind IN ('skill','agent')`;
}
