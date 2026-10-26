import { documentAssetLocalization } from '@keeco/contracts';
import { sessionCommandDefinitions } from '@keeco/plugins/builtin/session-commands';
import { sessionCommandSupply } from './session-command-plugins.js';
import type { Pool, QueryResultRow } from 'pg';
import type { StandardRevision } from '@keeco/plugin-platform';
import { projectDisplay } from './plugin-market-display.js';
import { sha256Hex } from './plugin-market-shared.js';

const sourceNamespace = 'agent-plugins';
const admittedBy = 'system:standard-import';

/** The same immutable release identity serves the current catalog head and an
 * exact historical package detail. A newer import never rewrites these bytes. */
export function standardMarketRelease(revision: StandardRevision): {
  releaseId: string;
  releaseDigest: string;
  release: Record<string, unknown>;
  display: Record<string, unknown>;
} {
  const command = sessionCommandDefinitions.some((d) => {
    const supply = sessionCommandSupply(d);
    return revision.packageKey === supply.packageKey && revision.digest === supply.digest;
  });
  const manifest = revision.originalManifest;
  const name = typeof manifest['name'] === 'string' ? manifest['name'] : revision.packageKey;
  const summary = typeof manifest['description'] === 'string' ? manifest['description'] : '';
  const releaseId = `standard:${revision.packageId}`;
  const release: Record<string, unknown> = {
    schemaVersion: 'tlaic.plugin.release/v1',
    releaseId,
    ...(revision.originalVersion ? { version: revision.originalVersion } : {}),
    standardSequence: revision.sequence,
    product: {
      sourceNamespace,
      packageKey: revision.packageKey,
      name,
      summary,
      ...documentAssetLocalization(manifest),
      publisher: command ? 'KeeCo' : 'Agent Plugins package',
      publisherOrigin: command ? 'first-party' : 'third-party',
      sceneTags: command
        ? ['指令', 'Cordis']
        : [...new Set(revision.components.map((component) => component.kind))],
      contracts: [...new Set(revision.components.map((component) => component.kind))]
    },
    standardPackage: { packageId: revision.packageId, digest: revision.digest }
  };
  const releaseDigest = `sha256:${sha256Hex(JSON.stringify(release))}`;
  const display = projectDisplay(
    sourceNamespace,
    revision.packageKey,
    release,
    releaseId,
    releaseDigest,
    revision.createdAt
  );
  if (command) {
    display['product'] = {
      ...(display['product'] as object),
      distributionSource: 'bundled',
      delivery: 'builtin-static',
      documentation: `## 使用方式\n\n${summary}。\n\n启用后，会话输入框的 / 和 + 菜单会同步显示此指令。停用后两个入口同时移除，重新启用即可恢复。\n\n指令不会扩大模型、工具或资源的访问权限；执行仍受当前账号和会话授权约束。`
    };
    display['release'] = {
      ...(display['release'] as object),
      protocol: 'builtin',
      delivery: 'builtin-static',
      catalogOnly: true
    };
    display['context'] = { kind: 'public', installation: 'not-installed', health: 'unavailable' };
    display['actions'] = [];
  }
  return { releaseId, releaseDigest, release, display };
}

/**
 * Materialize the latest imported revision of each package in the same
 * catalog used by the market detail, preview and installation routes. The
 * standard revision remains authoritative; this is a repairable projection.
 */
export async function reconcileStandardMarketCatalog(
  pool: Pool,
  tenantId: string,
  revisions: readonly StandardRevision[]
): Promise<void> {
  const heads = new Map<string, StandardRevision>();
  for (const revision of revisions) {
    if (revision.tenantId !== tenantId) throw new Error('Standard revision tenant mismatch');
    const current = heads.get(revision.packageKey);
    if (!current || revision.sequence > current.sequence) heads.set(revision.packageKey, revision);
  }
  if (heads.size === 0) return;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
      `standard-market:${tenantId}`
    ]);
    for (const revision of heads.values()) {
      const { releaseId, releaseDigest, release, display } = standardMarketRelease(revision);
      const existing = (
        await client.query<QueryResultRow>(
          `SELECT c.release_id, r.admitted_by, r.release_json
           FROM plugin_market_catalog_entries c
           LEFT JOIN plugin_market_releases r ON r.tenant_id=c.tenant_id
             AND r.source_namespace=c.source_namespace AND r.package_key=c.package_key
             AND r.release_id=c.release_id
           WHERE c.tenant_id=$1 AND c.source_namespace=$2 AND c.package_key=$3`,
          [tenantId, sourceNamespace, revision.packageKey]
        )
      ).rows[0];
      // Explicitly admitted market entries take precedence over this automatic projection.
      if (existing && existing['admitted_by'] !== admittedBy) continue;
      if (existing?.['release_id'] === releaseId) continue;
      const existingRelease = existing?.['release_json'];
      if (
        existingRelease &&
        typeof existingRelease === 'object' &&
        Number((existingRelease as Record<string, unknown>)['standardSequence']) >=
          revision.sequence
      )
        continue;
      const inserted = await client.query(
        `INSERT INTO plugin_market_releases
         (tenant_id, source_namespace, package_key, release_id, release_digest, release_json, admitted_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         ON CONFLICT (tenant_id, source_namespace, package_key, release_id) DO NOTHING`,
        [
          tenantId,
          sourceNamespace,
          revision.packageKey,
          releaseId,
          releaseDigest,
          JSON.stringify(release),
          admittedBy
        ]
      );
      if (inserted.rowCount === 0) {
        const prior = (
          await client.query<QueryResultRow>(
            `SELECT release_digest, admitted_by FROM plugin_market_releases
             WHERE tenant_id=$1 AND source_namespace=$2 AND package_key=$3 AND release_id=$4`,
            [tenantId, sourceNamespace, revision.packageKey, releaseId]
          )
        ).rows[0];
        if (prior?.['release_digest'] !== releaseDigest || prior['admitted_by'] !== admittedBy)
          throw new Error('Standard market release identity collision');
      }
      await client.query(
        `INSERT INTO plugin_market_catalog_entries
         (tenant_id, source_namespace, package_key, release_id, release_digest, version, display, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,now())
         ON CONFLICT (tenant_id, source_namespace, package_key) DO UPDATE SET
           release_id=EXCLUDED.release_id, release_digest=EXCLUDED.release_digest,
           version=EXCLUDED.version, display=EXCLUDED.display, updated_at=now()
         WHERE (
           SELECT r.admitted_by FROM plugin_market_releases r
           WHERE r.tenant_id=plugin_market_catalog_entries.tenant_id
             AND r.source_namespace=plugin_market_catalog_entries.source_namespace
             AND r.package_key=plugin_market_catalog_entries.package_key
             AND r.release_id=plugin_market_catalog_entries.release_id
         ) = $8`,
        [
          tenantId,
          sourceNamespace,
          revision.packageKey,
          releaseId,
          releaseDigest,
          revision.originalVersion ?? `content:${revision.digest.slice(-12)}`,
          JSON.stringify(display),
          admittedBy
        ]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}
