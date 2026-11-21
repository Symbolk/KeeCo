import { AppStoreError, type AppStoreCredentialReference } from '@keeco/plugin-platform/resources';
import type { Principal } from '@keeco/contracts';
import type { SqliteDatabase, SqliteStatement, SqliteValue } from '@keeco/storage';

/** Original SQLite authority predicates, never a second credential store. Only
 * non-secret metadata is selected; the sealed platform payload stays unopened. */
export async function credentialConsumptionGuards(
  db: SqliteDatabase,
  principal: Extract<Principal, { kind: 'local-owner' }>,
  reference: AppStoreCredentialReference,
  versionId: string
): Promise<SqliteStatement[]> {
  const guards: SqliteStatement[] = [];
  const snapshot = async (table: string, columns: readonly string[], id: string) => {
    // Table and column names below are fixed trusted schema names, never input.
    const row = (await db.query(`SELECT ${columns.join(',')} FROM ${table} WHERE id=?`, [id]))
      .rows[0];
    if (!row) throw new AppStoreError('app_store_forbidden');
    guards.push({
      sql: `SELECT id FROM ${table} WHERE id=? AND ${columns.map((column) => `${column} IS ?`).join(' AND ')}`,
      params: [id, ...columns.map((column) => row[column] as SqliteValue)],
      expectRows: 1,
      beforeCommit: true
    });
  };
  await snapshot(
    'plugin_resource_credential_references',
    [
      'owner_kind',
      'owner_id',
      'tenant_id',
      'scope',
      'record_id',
      'authority_kind',
      'authority_id',
      'item_id',
      'configuration_key',
      'external_identity_json',
      'revoked_at'
    ],
    reference.id
  );
  await snapshot(
    'connections',
    [
      'tenant_id',
      'user_id',
      'provider_id',
      'provider_app_id',
      'external_account_id',
      'auth_method',
      'granted_scopes',
      'enabled_operations',
      'status',
      'credential_revision',
      'expires_at'
    ],
    reference.recordId
  );
  if (reference.externalIdentity) {
    await snapshot(
      'connection_provider_apps',
      [
        'provider_id',
        'app_type',
        'client_type',
        'tenant_id',
        'owner_kind',
        'owner_id',
        'client_id',
        'secret_ref',
        'redirect_uris',
        'status'
      ],
      reference.externalIdentity.providerAppId
    );
    await snapshot(
      'connection_external_accounts',
      ['provider_id', 'provider_app_id', 'subject', 'tenant_key'],
      reference.externalIdentity.externalAccountId
    );
  }
  guards.push(
    await localOwnerConsumptionGuard(db, principal),
    {
      sql: 'SELECT 1 FROM credential_records WHERE tenant_id=? AND scope=? AND record_id=?',
      params: [reference.tenantId, reference.scope, reference.recordId],
      expectRows: 1,
      beforeCommit: true
    },
    {
      sql: `SELECT id FROM connections WHERE id=? AND
        (expires_at IS NULL OR julianday(expires_at)>julianday('now'))`,
      params: [reference.recordId],
      expectRows: 1,
      beforeCommit: true
    },
    {
      sql: `SELECT v.id FROM plugin_resource_versions v JOIN plugin_resource_items i ON i.id=v.item_id
        WHERE v.id=? AND v.item_id=? AND v.published_at IS NOT NULL AND v.revoked_at IS NULL
          AND i.owner_kind=? AND i.owner_id=?`,
      params: [versionId, reference.audience.itemId, reference.owner.kind, reference.owner.id],
      expectRows: 1,
      beforeCommit: true
    }
  );
  return guards;
}

/** Original device-owner management proof, independent of external credential availability. */
export async function localOwnerConsumptionGuard(
  db: SqliteDatabase,
  principal: Extract<Principal, { kind: 'local-owner' }>
): Promise<SqliteStatement> {
  const device = (
    await db.query('SELECT key_hash FROM host_device_keys WHERE device_id=?', [principal.deviceId])
  ).rows[0];
  if (!device) throw new AppStoreError('app_store_forbidden');
  return {
    sql: `SELECT h.owner_id FROM host_owners h
        JOIN identity_users u ON u.id=h.owner_user_id AND u.tenant_id=h.tenant_id
        JOIN identity_tenants t ON t.id=h.tenant_id
        JOIN host_device_keys d ON d.device_id=h.device_id
        WHERE h.singleton=1 AND h.owner_id=? AND h.device_id=? AND h.tenant_id=?
          AND h.owner_user_id=? AND u.status='active' AND t.status='active' AND d.key_hash=?`,
    params: [
      principal.ownerId,
      principal.deviceId,
      principal.scope.tenantId,
      principal.scope.userId,
      String(device['key_hash'])
    ],
    expectRows: 1,
    beforeCommit: true
  };
}
