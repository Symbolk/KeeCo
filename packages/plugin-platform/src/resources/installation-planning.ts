import type { AppStoreDatabase as SqliteDatabase } from './portable-database.js';
import { sha256Hex } from '@keeco/contracts/sha256';
import { isEntityId } from '@keeco/ids';
import {
  appStoreManifestSchema,
  appStoreKindSchema,
  type AppStoreConfigurationGraphInput,
  type AppStoreOwner,
  type AppStorePlan,
  type AppStorePlanInput
} from '@keeco/contracts';
import type { SqliteStatement } from '@keeco/storage';
import { AppStoreError } from './catalog.js';
import {
  resolveInstallationGraph,
  resolveConfigurationGraph,
  installationPlanNode,
  type InstallationDeclaration
} from './installation-graph.js';

type GraphNode = AppStorePlan['graph'][number];

// Only the same installation's actual effective revision conveys retention.
// Pending/failed intent and historical revisions do not contribute nodes.
const effectiveGraph = `FROM plugin_resource_installations binding
  JOIN plugin_resource_install_revisions effective
    ON effective.id=json_extract(binding.record_json,'$.effectiveRevisionId')
    AND effective.installation_id=binding.id
  JOIN plugin_resource_install_plans source ON source.id=effective.plan_id
    AND source.owner_kind=binding.owner_kind AND source.owner_id=binding.owner_id
    AND source.item_id=binding.item_id
  JOIN json_each(source.record_json,'$.graph') retained
  WHERE binding.owner_kind=? AND binding.owner_id=? AND binding.item_id=?
    AND (binding.id=? OR source.id=?) AND json_extract(binding.record_json,'$.desiredState')<>'uninstalled'`;

function bindingKey(itemId: string, versionId: string): string {
  return `${itemId}:${versionId}`;
}

export function validate<T>(schema: { parse(input: unknown): T }, input: unknown): T {
  try {
    return schema.parse(input);
  } catch {
    throw new AppStoreError('app_store_invalid');
  }
}
export function requireId(id: string): void {
  if (!isEntityId(id)) throw new AppStoreError('app_store_invalid');
}
export function digest(value: unknown): string {
  return `sha256:${sha256Hex(JSON.stringify(canonical(value)))}`;
}
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => [key, canonical(entry)])
    );
  return value;
}

/** Read only immutable declarations; credential references are never resolved here. */
export class InstallationPlanning {
  constructor(private readonly db: SqliteDatabase) {}

  async graph(owner: AppStoreOwner, input: AppStorePlanInput): Promise<GraphNode[]> {
    const retained = await this.retainedBindings(
      owner,
      input.itemId,
      input.installationId ?? null,
      'id' in input && typeof input.id === 'string' ? input.id : null
    );
    return resolveInstallationGraph(input, async (itemId, versionId) =>
      installationPlanNode(
        await this.version(owner, itemId, versionId, !retained.has(bindingKey(itemId, versionId)))
      )
    );
  }

  async configurationGraph(owner: AppStoreOwner, input: AppStoreConfigurationGraphInput) {
    const retained = await this.retainedBindings(
      owner,
      input.itemId,
      input.installationId ?? null,
      null
    );
    return resolveConfigurationGraph(input, (itemId, versionId) =>
      this.version(owner, itemId, versionId, !retained.has(bindingKey(itemId, versionId)))
    );
  }

  async revalidate(plan: AppStorePlan): Promise<void> {
    const graph = await this.graph(plan.owner, plan);
    if (digest(graph) !== digest(plan.graph)) throw new AppStoreError('app_store_version_conflict');
  }

  async revalidateEffective(plan: AppStorePlan): Promise<void> {
    // An admitted installation retains its immutable graph independently of market
    // visibility/head. Explicit version revocation still fences every consumption.
    const graph = await resolveInstallationGraph(plan, async (itemId, versionId) => {
      const row = (
        await this.db.query(
          'SELECT artifact_digest,manifest_json,revoked_at FROM plugin_resource_versions WHERE item_id=? AND id=?',
          [itemId, versionId]
        )
      ).rows[0];
      if (!row || row['revoked_at'] !== null) throw new AppStoreError('app_store_version_revoked');
      return {
        itemId,
        versionId,
        artifactDigest: String(row['artifact_digest']),
        manifest: appStoreManifestSchema.parse(JSON.parse(String(row['manifest_json']))),
        settings: {}
      };
    });
    if (digest(graph) !== digest(plan.graph)) throw new AppStoreError('app_store_version_conflict');
  }

  async requiresPublishedHead(
    owner: AppStoreOwner,
    itemId: string,
    graph: GraphNode[],
    installationId: string | null
  ): Promise<boolean> {
    const retained = await this.retainedBindings(owner, itemId, installationId, null);
    return graph.some((node) => !retained.has(bindingKey(node.itemId, node.versionId)));
  }

  /** Predicates run again inside the write transaction, even with owner coordination. */
  guards(
    plan: AppStorePlan,
    retained?: { installationId: string; revisionId: string }
  ): SqliteStatement[] {
    // A previously admitted execution retains its own immutable graph even
    // after this same installation selects a newer graph. Other instances and
    // pending plans cannot supply this proof.
    if (retained) {
      return plan.graph.map((node) => ({
        repeatableRead: true,
        sql: `SELECT v.id FROM plugin_resource_versions v JOIN plugin_resource_items i ON i.id=v.item_id
          WHERE v.item_id=? AND v.id=? AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
          AND v.artifact_digest=? AND v.manifest_json=?
          AND ((i.owner_kind=? AND i.owner_id=?) OR (i.visibility='public'
            AND NOT EXISTS(SELECT 1 FROM plugin_resource_source_revisions sr WHERE sr.version_id=v.id
              AND json_extract(sr.definition_json,'$.item.visibility') <> 'public')))
          AND EXISTS(SELECT 1 FROM plugin_resource_install_revisions r JOIN plugin_resource_install_plans p ON p.id=r.plan_id
            JOIN json_each(p.record_json,'$.graph') g WHERE r.id=? AND r.installation_id=? AND p.id=?
            AND json_extract(g.value,'$.itemId')=v.item_id AND json_extract(g.value,'$.versionId')=v.id)`,
        params: [
          node.itemId,
          node.versionId,
          node.artifactDigest,
          JSON.stringify(node.manifest),
          plan.owner.kind,
          plan.owner.id,
          retained.revisionId,
          retained.installationId,
          plan.id
        ],
        expectRows: 1
      }));
    }
    return plan.graph.map((node) => ({
      repeatableRead: true,
      sql: `SELECT v.id FROM plugin_resource_versions v JOIN plugin_resource_items i ON i.id=v.item_id
        JOIN plugin_resource_item_heads h ON h.item_id=i.id
        WHERE v.item_id=? AND v.id=? AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
        AND v.artifact_digest=? AND v.manifest_json=?
        AND ((i.owner_kind=? AND i.owner_id=?) OR (i.visibility='public' AND NOT EXISTS(SELECT 1 FROM plugin_resource_source_revisions sr WHERE sr.version_id=v.id AND json_extract(sr.definition_json,'$.item.visibility') <> 'public') AND
          (EXISTS(SELECT 1 FROM plugin_resource_versions head WHERE head.id=h.version_id
            AND head.published_at IS NOT NULL AND head.revoked_at IS NULL)
           OR EXISTS(SELECT 1 ${effectiveGraph}
             AND json_extract(retained.value,'$.itemId')=v.item_id
             AND json_extract(retained.value,'$.versionId')=v.id))))`,
      params: [
        node.itemId,
        node.versionId,
        node.artifactDigest,
        JSON.stringify(node.manifest),
        plan.owner.kind,
        plan.owner.id,
        plan.owner.kind,
        plan.owner.id,
        plan.itemId,
        plan.installationId,
        plan.id
      ],
      expectRows: 1
    }));
  }

  private async retainedBindings(
    owner: AppStoreOwner,
    itemId: string,
    installationId: string | null,
    planId: string | null
  ): Promise<Set<string>> {
    const rows = (
      await this.db.query(
        `SELECT json_extract(retained.value,'$.itemId') AS item_id,
        json_extract(retained.value,'$.versionId') AS version_id ${effectiveGraph}`,
        [owner.kind, owner.id, itemId, installationId, planId]
      )
    ).rows;
    return new Set(
      rows.map((row) => bindingKey(String(row['item_id']), String(row['version_id'])))
    );
  }

  private async version(
    owner: AppStoreOwner,
    itemId: string,
    versionId: string,
    requiresPublishedHead: boolean
  ): Promise<InstallationDeclaration> {
    const row = (
      await this.db.query(
        `SELECT v.*,i.name AS item_name,i.kind AS item_kind,i.owner_kind,i.owner_id,i.visibility, NOT EXISTS(SELECT 1 FROM plugin_resource_source_revisions sr WHERE sr.version_id=v.id AND json_extract(sr.definition_json,'$.item.visibility') <> 'public') AS source_public,
      head.published_at AS head_published,head.revoked_at AS head_revoked
      FROM plugin_resource_versions v JOIN plugin_resource_items i ON i.id=v.item_id
      JOIN plugin_resource_item_heads h ON h.item_id=i.id LEFT JOIN plugin_resource_versions head ON head.id=h.version_id
      WHERE v.item_id=? AND v.id=?`,
        [itemId, versionId]
      )
    ).rows[0];
    if (!row) throw new AppStoreError('app_store_not_found');
    const owns = row['owner_kind'] === owner.kind && row['owner_id'] === owner.id;
    if (!owns && (row['visibility'] !== 'public' || !row['source_public']))
      throw new AppStoreError('app_store_not_found');
    if (row['revoked_at'] !== null) throw new AppStoreError('app_store_version_revoked');
    if (row['published_at'] === null) throw new AppStoreError('app_store_unpublished');
    if (
      !owns &&
      requiresPublishedHead &&
      (row['head_published'] == null || row['head_revoked'] !== null)
    )
      throw new AppStoreError('app_store_not_found');
    return {
      itemId,
      versionId,
      artifactDigest: String(row['artifact_digest']),
      manifest: appStoreManifestSchema.parse(JSON.parse(String(row['manifest_json']))),
      name: String(row['item_name']),
      kind: appStoreKindSchema.parse(row['item_kind'])
    };
  }
}
