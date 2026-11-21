import type { Pool } from 'pg';
import {
  OrgSyncError,
  pgOwnsPersonalPluginPartition,
  pgPluginOwner,
  type PluginOwnerReader,
  type OrgSyncSourceAuthority
} from '@keeco/identity';
import { PluginUnavailableError } from './plugin-errors.js';

/** Shared Fibers are deployment-owned. Pin each use to the tenant's committed
 * installation; any replica can check it without owning the activation process. */
export function webFeishuInstallation(pool: Pool, digest: string, available: () => boolean) {
  return webAccountPluginInstallation(pool, digest, available, '@keeco/plugins/feishu', '飞书');
}
export function webAccountPluginInstallation(
  pool: Pool,
  digest: string,
  available: () => boolean,
  packageKey: string,
  label: string
) {
  return async (tenantId: string, userId?: string, reader?: PluginOwnerReader) => {
    const read = async (reader: PluginOwnerReader = pool) => {
      if (!available()) throw new PluginUnavailableError(label);
      const owner = await pgPluginOwner(reader, tenantId);
      const personal = owner.kind === 'account';
      if (
        personal &&
        (!userId || !(await pgOwnsPersonalPluginPartition(reader, { tenantId, userId })))
      )
        throw new PluginUnavailableError(label);
      return readPin(
        reader,
        digest,
        tenantId,
        owner,
        personal ? userId : undefined,
        packageKey,
        label
      );
    };
    const pin = await read(reader);
    return Object.assign(
      async (reader?: PluginOwnerReader) => {
        const current = await read(reader);
        if (
          current.id !== pin.id ||
          current.revision !== pin.revision ||
          current.resource !== pin.resource
        )
          throw new PluginUnavailableError(label);
      },
      { key: pinKey(pin), installationId: pin.id }
    );
  };
}

type Pin = { id: string; revision: number; resource: string };
const pinKey = (pin: Pin) => [pin.id, pin.revision, pin.resource].join(':');
async function readPin(
  reader: PluginOwnerReader,
  digest: string,
  tenantId: string,
  owner: { kind: string; id: string },
  userId?: string,
  packageKey = '@keeco/plugins/feishu',
  label = '飞书'
) {
  const result = await reader.query(
    `SELECT i.id, i.control_version AS revision, a->>'resourceId' AS resource
         FROM plugin_installations i
         JOIN plugin_packages p ON p.id=i.package_id AND p.tenant_id=i.tenant_id
         JOIN plugin_standard_revisions r ON r.id=p.id AND r.tenant_id=i.tenant_id
         JOIN plugin_standard_controls c ON c.id=i.id AND c.tenant_id=i.tenant_id
         CROSS JOIN LATERAL jsonb_array_elements(c.record->'acquisitions') a
         WHERE i.tenant_id=$1 AND i.scope_kind=$2 AND i.scope_id IS NOT DISTINCT FROM $3
           AND p.package_key=$7 AND p.source_namespace='bundle'
           AND p.digest=$4 AND p.status='available' AND r.record->'owner'->>'kind'=$5
           AND r.record->'owner'->>'id'=$6 AND i.desired_state='enabled'
           AND i.observed_state IN ('active','partially_active') AND c.record->>'phase'='idle'
           AND a->>'componentId'='host' AND a->>'released'='false' AND a->>'failure' IS NULL
           AND a->>'resourceId' IS NOT NULL AND a->>'packageId'=p.id::text
           AND (a->>'controlVersion')::bigint=i.control_version
           AND (SELECT b.record->>'action' FROM plugin_standard_audits b WHERE b.tenant_id=$1
                AND b.record->>'action' IN ('code_approved','code_revoked')
                AND b.record->'detail'->>'packageId'=p.id::text AND b.record->'detail'->>'digest'=$4
                ORDER BY b.id DESC LIMIT 1)='code_approved'
         LIMIT 2`,
    [tenantId, userId ? 'user' : 'tenant', userId ?? null, digest, owner.kind, owner.id, packageKey]
  );
  if (result.rows.length !== 1) throw new PluginUnavailableError(label);
  return result.rows[0]! as Pin;
}

/** The directory preview is persisted. Bind it to the same installation when
 * applying on another process, under the business transaction's lifecycle lock. */
export function feishuDirectoryAuthority(
  original: OrgSyncSourceAuthority,
  digest: string,
  available: () => boolean
): OrgSyncSourceAuthority {
  return {
    async verify(reader, context) {
      if (context.input.provider !== 'feishu') return original.verify(reader, context);
      const { tenantId } = context.input;
      if (!available()) throw new PluginUnavailableError('飞书');
      await reader.query(
        'SELECT tenant_id FROM plugin_standard_tenants WHERE tenant_id=$1 FOR SHARE',
        [tenantId]
      );
      const pin = await readPin(reader, digest, tenantId, { kind: 'enterprise', id: tenantId });
      const prefix = pinKey(pin) + '/';
      if (!context.proof.reference.startsWith(prefix))
        throw new OrgSyncError('org_source_changed', '飞书安装已变更，请重新预览组织目录。', 409);
      return original.verify(reader, {
        ...context,
        proof: { ...context.proof, reference: context.proof.reference.slice(prefix.length) }
      });
    }
  };
}
