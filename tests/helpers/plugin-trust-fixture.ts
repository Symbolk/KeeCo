import { newEntityId } from '@keeco/ids';
import type {
  PluginPackageRecord,
  PluginPlatformStore,
  RegisterPackageInput
} from '@keeco/plugin-platform';
import type { Pool } from 'pg';

/** Deployment provisioning for known test code. Never available to request callers. */
export async function approvePluginFixture(
  pool: Pool,
  tenantId: string,
  packageId: string
): Promise<void> {
  await pool.query(
    "INSERT INTO identity_tenants(id,name,kind) VALUES($1,$1,'organization') ON CONFLICT(id) DO NOTHING",
    [tenantId]
  );
  await pool.query(
    `INSERT INTO plugin_trusted_content(name,version,content_digest,approved_by)
    SELECT CASE WHEN source_namespace='keeco' THEN '@keeco/'||package_key ELSE package_key END,
      version,content_digest,'fixture-deployment' FROM plugin_packages WHERE id=$1
    ON CONFLICT DO NOTHING`,
    [packageId]
  );
  await pool.query("UPDATE plugin_packages SET trust='trusted' WHERE id=$1", [packageId]);
}

/** Explicit deployment seed for lifecycle tests whose activator represents known fixture code.
 * This bypasses request registration intentionally; callers cannot grant trust via registerPackage.
 */
export async function seedTrustedPluginFixture(
  store: PluginPlatformStore,
  input: Omit<RegisterPackageInput, 'trust'>
): Promise<PluginPackageRecord> {
  const record: PluginPackageRecord = {
    ...input,
    id: newEntityId(),
    trust: 'trusted',
    manifest: input.manifest ?? {},
    dependencies: input.dependencies ?? [],
    status: 'available',
    createdAt: new Date().toISOString()
  };
  await store.insertPackage(record);
  return record;
}
