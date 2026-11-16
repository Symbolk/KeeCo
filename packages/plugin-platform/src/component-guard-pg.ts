import type { Pool, PoolClient } from 'pg';
import type { PluginComponentBinding } from '@keeco/contracts';
import type { StandardActor } from './standard-types.js';

export interface PgAccountPluginUse {
  actor: StandardActor;
  accountId: string;
  binding: PluginComponentBinding;
}

/** The existing Standard transaction lock also fences account resource writes.
 * Identity proof and real host readiness remain responsibilities of the caller. */
export async function pgAccountPluginComponentIsCurrent(
  db: Pool | PoolClient,
  use: PgAccountPluginUse,
  lock: boolean
): Promise<boolean> {
  const { actor, binding: pin } = use;
  if (lock)
    await db.query('SELECT tenant_id FROM plugin_standard_tenants WHERE tenant_id=$1 FOR SHARE', [
      actor.tenantId
    ]);
  const result = await db.query(
    `SELECT 1 FROM plugin_installations i
       JOIN plugin_packages p ON p.id=i.package_id AND p.tenant_id=i.tenant_id
       JOIN plugin_standard_controls c ON c.id=i.id AND c.tenant_id=i.tenant_id
       JOIN plugin_standard_revisions r ON r.id=p.id AND r.tenant_id=i.tenant_id
       WHERE i.tenant_id=$1 AND i.id=$2 AND i.package_id=$3 AND i.control_version=$4
         AND i.scope_kind='user' AND i.scope_id=$10
         AND i.desired_state='enabled' AND i.observed_state IN ('active','partially_active')
         AND p.status='available' AND p.package_key=$5 AND p.digest=$6
         AND r.record->'owner'->>'kind'='account' AND r.record->'owner'->>'id'=$7
         AND c.record->>'phase'='idle'
         AND EXISTS (SELECT 1 FROM jsonb_array_elements(c.record->'acquisitions') a
           WHERE a->>'componentId'=$8 AND a->>'resourceId'=$9 AND a->>'released'='false'
             AND (a->>'failure') IS NULL AND a->>'packageId'=$3 AND (a->>'controlVersion')::bigint=$4)
         AND (SELECT a.record->>'action' FROM plugin_standard_audits a WHERE a.tenant_id=$1
           AND a.record->>'action' IN ('code_approved','code_revoked')
           AND a.record->'detail'->>'packageId'=$3 AND a.record->'detail'->>'digest'=$6
           ORDER BY a.id DESC LIMIT 1)='code_approved'`,
    [
      actor.tenantId,
      pin.installationId,
      pin.packageId,
      pin.controlVersion,
      pin.packageKey,
      pin.packageDigest,
      use.accountId,
      pin.componentId,
      pin.resourceId,
      actor.subjectId
    ]
  );
  return result.rowCount === 1;
}
