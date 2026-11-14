import type { Pool } from 'pg';
import { pgExecutor } from '@keeco/storage';
import { type AppStorePgStatement } from './pg-statements.js';
import { digest } from './installation-planning.js';
export { digest, requireId, validate } from './installation-planning.js';
import {
  appStoreManifestSchema,
  appStoreKindSchema,
  type AppStoreConfigurationGraphInput,
  type AppStoreOwner,
  type AppStorePlan,
  type AppStorePlanInput
} from '@keeco/contracts';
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
const effectiveGraph = (offset = 0): string => `FROM plugin_resource_installations binding
  JOIN plugin_resource_install_revisions effective
    ON effective.id=(binding.record_json::jsonb->>'effectiveRevisionId')
    AND effective.installation_id=binding.id
  JOIN plugin_resource_install_plans source ON source.id=effective.plan_id
    AND source.owner_kind=binding.owner_kind AND source.owner_id=binding.owner_id
    AND source.item_id=binding.item_id
  CROSS JOIN LATERAL jsonb_array_elements(source.record_json::jsonb->'graph') AS retained(value)
  WHERE binding.owner_kind=$${offset + 1} AND binding.owner_id=$${offset + 2} AND binding.item_id=$${offset + 3}
    AND (binding.id=$${offset + 4} OR source.id=$${offset + 5}) AND binding.record_json::jsonb->>'desiredState'<>'uninstalled'`;

function bindingKey(itemId: string, versionId: string): string {
  return `${itemId}:${versionId}`;
}

/** Read only immutable declarations; credential references are never resolved here. */
export class PgInstallationPlanning {
  constructor(private readonly pool: Pool) {}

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
        await pgExecutor(this.pool).query(
          'SELECT artifact_digest,manifest_json,revoked_at FROM plugin_resource_versions WHERE item_id=$1 AND id=$2',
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
  guards(plan: AppStorePlan): AppStorePgStatement[] {
    return plan.graph.map((node) => ({
      sql: `SELECT v.id FROM plugin_resource_versions v JOIN plugin_resource_items i ON i.id=v.item_id
        JOIN plugin_resource_item_heads h ON h.item_id=i.id
        WHERE v.item_id=$1 AND v.id=$2 AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
        AND v.artifact_digest=$3 AND v.manifest_json=$4
        AND ((i.owner_kind=$5 AND i.owner_id=$6) OR (i.visibility='public' AND NOT EXISTS(SELECT 1 FROM plugin_resource_source_revisions sr WHERE sr.version_id=v.id AND sr.definition_json::jsonb->'item'->>'visibility' <> 'public') AND
          (EXISTS(SELECT 1 FROM plugin_resource_versions head WHERE head.id=h.version_id
            AND head.published_at IS NOT NULL AND head.revoked_at IS NULL)
           OR EXISTS(SELECT 1 ${effectiveGraph(6)}
             AND (retained.value::jsonb->>'itemId')=v.item_id
             AND (retained.value::jsonb->>'versionId')=v.id))))`,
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
      await pgExecutor(this.pool).query(
        `SELECT (retained.value::jsonb->>'itemId') AS item_id,
        (retained.value::jsonb->>'versionId') AS version_id ${effectiveGraph()}`,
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
      await pgExecutor(this.pool).query(
        `SELECT v.*,i.name AS item_name,i.kind AS item_kind,i.owner_kind,i.owner_id,i.visibility, NOT EXISTS(SELECT 1 FROM plugin_resource_source_revisions sr WHERE sr.version_id=v.id AND sr.definition_json::jsonb->'item'->>'visibility' <> 'public') AS source_public,
      head.published_at AS head_published,head.revoked_at AS head_revoked
      FROM plugin_resource_versions v JOIN plugin_resource_items i ON i.id=v.item_id
      JOIN plugin_resource_item_heads h ON h.item_id=i.id LEFT JOIN plugin_resource_versions head ON head.id=h.version_id
      WHERE v.item_id=$1 AND v.id=$2`,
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
