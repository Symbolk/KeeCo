import type { Pool } from 'pg';
import type { SecretsBox } from '@keeco/secrets';
import { OrgSyncError } from '@keeco/identity';
import { captureOrgSyncSource } from './org-sync-source-authority.js';

/** Use the exact app selected by directory sync, including its verified login host.
 * Keep the sealed secret server-side until the user actually selects this source. */
export function feishuPermissionDirectory(
  pool: Pool,
  secrets: SecretsBox,
  allowed: (scope: { tenantId: string; userId: string }) => Promise<boolean>
) {
  return async (scope: { tenantId: string; userId: string }, hostname: string) => {
    if (!(await allowed(scope))) return null;
    try {
      const source = await captureOrgSyncSource(pool, {
        tenantId: scope.tenantId,
        provider: 'feishu',
        loginHostname: hostname
      });
      return {
        appId: source.credentials.clientId,
        tenantKey: source.externalOrgId,
        open: () =>
          secrets.decrypt(
            source.credentials.clientSecretSealed,
            new TextEncoder().encode(source.credentials.purpose)
          )
      };
    } catch (error) {
      if (error instanceof OrgSyncError && error.code === 'org_provider_unavailable') return null;
      throw error;
    }
  };
}
