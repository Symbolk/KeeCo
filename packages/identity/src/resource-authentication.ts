import type { Pool, PoolClient } from 'pg';
import { readAuthenticatedAccount, type AccountAuthentication } from './account-authentication.js';

/** Non-secret facts produced only after the device credential authority succeeds.
 * This proof is for resource use; it is deliberately not AccountAuthentication,
 * which account lifecycle and management operations continue to require. */
export interface DeviceResourceAuthentication {
  readonly kind: 'device-resource';
  readonly accountId: string;
  readonly deviceId: string;
  readonly generation: number;
}
export type ResourceAuthentication = AccountAuthentication | DeviceResourceAuthentication;

export async function readResourceAuthenticatedAccount(
  db: Pool | PoolClient,
  source: ResourceAuthentication,
  lock = false
) {
  if (source.kind === 'account-session') return readAuthenticatedAccount(db, source, lock);
  const result = await db.query<{ account_id: string }>(
    `SELECT a.id account_id FROM identity_accounts a
     JOIN identity_login_devices d ON d.account_id=a.id
     JOIN identity_device_credential_generations g ON g.device_id=d.id
     WHERE a.id=$1 AND a.status='active' AND a.authentication_mode='account'
       AND d.id=$2 AND d.blocked_at IS NULL AND g.generation=$3 AND g.retired_at IS NULL
       AND g.issued_via LIKE 'pairing:%'
       AND (g.expires_at IS NULL OR g.expires_at>GREATEST(clock_timestamp(),
         COALESCE((SELECT floor FROM identity_trust_clock WHERE singleton=1),now())))
       ${lock ? 'FOR SHARE OF a,d,g' : ''}`,
    [source.accountId, source.deviceId, source.generation]
  );
  return result.rows[0] ?? null;
}
