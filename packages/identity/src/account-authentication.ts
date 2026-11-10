import type { Pool, PoolClient } from 'pg';

/** Server-internal proof. Never constructed from request body/query fields. */
export interface AccountAuthentication {
  kind: 'account-session';
  accountId: string;
  sessionId: string;
}
export type IdentityAuthentication = string | AccountAuthentication;
export function authenticationAudit(source: IdentityAuthentication): {
  userId: string | null;
  kind: 'user' | 'account';
  subjectId: string;
} {
  return typeof source === 'string'
    ? { userId: source, kind: 'user', subjectId: source }
    : { userId: null, kind: 'account', subjectId: source.accountId };
}
export interface AuthenticatedAccountRow {
  account_id: string;
  email: string;
  display_name: string;
}
/** Recheck the persistent session inside the domain transaction, not just at HTTP entry. */
export async function readAuthenticatedAccount(
  db: Pool | PoolClient,
  source: AccountAuthentication,
  lock = false
): Promise<AuthenticatedAccountRow | null> {
  if (lock) {
    const account = await db.query(
      "SELECT 1 FROM identity_accounts WHERE id=$1 AND status='active' AND authentication_mode='account' FOR UPDATE",
      [source.accountId]
    );
    if (!account.rowCount) return null;
  }
  const result = await db.query<AuthenticatedAccountRow>(
    `SELECT c.account_id,c.email,c.display_name FROM identity_account_sessions s
     JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
     JOIN identity_accounts a ON a.id=c.account_id AND a.status='active' AND a.authentication_mode='account'
     WHERE s.id=$1 AND s.account_id=$2 AND s.revoked_at IS NULL AND s.expires_at>clock_timestamp()
     AND NOT EXISTS (SELECT 1 FROM identity_login_devices d WHERE d.id=s.device_id AND d.blocked_at IS NOT NULL)
     ${lock ? 'FOR UPDATE OF c,s' : ''}`,
    [source.sessionId, source.accountId]
  );
  if (lock && result.rowCount) {
    // A concurrent device block must serialize with this transaction's final disclosure/effect.
    const device = await db.query(
      `SELECT d.blocked_at FROM identity_login_devices d JOIN identity_account_sessions s ON s.device_id=d.id
       WHERE s.id=$1 AND s.account_id=$2 FOR SHARE OF d`,
      [source.sessionId, source.accountId]
    );
    if (device.rows[0]?.blocked_at) return null;
  }
  return result.rows[0] ?? null;
}
