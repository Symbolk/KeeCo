import type { SqliteOwnerDatabase, SqliteOwnerStatement } from './account-store-sqlite.js';

/** Use the same completed-merge closure for device selection and alias writes.
 * An old id without a retained account is traversable, but cannot become a
 * host_owner_legacy_accounts foreign key. */
export async function localOwnerHistory(
  db: SqliteOwnerDatabase,
  pointer: string,
  cutoff: string | null
) {
  const summary = (
    await db.query(
      `WITH RECURSIVE origin(id,cutoff) AS (VALUES(?,?)),
    prior(id,depth) AS (
      SELECT id,0 FROM origin UNION ALL SELECT h.old_account_id,p.depth+1
      FROM prior p JOIN identity_account_id_history h ON h.new_account_id=p.id CROSS JOIN origin
      WHERE p.depth<65 AND (p.depth=0 OR p.id<>origin.id)
        AND (origin.cutoff IS NULL OR h.merged_at<=origin.cutoff)
    ) SELECT max(p.depth) AS max_depth, max(p.depth>0 AND p.id=origin.id) AS cycle,
        json_group_array(p.id) FILTER (WHERE a.id IS NOT NULL) AS accounts
      FROM prior p CROSS JOIN origin LEFT JOIN identity_accounts a ON a.id=p.id`,
      [pointer, cutoff]
    )
  ).rows[0];
  if (!summary || Number(summary.max_depth) > 64 || Number(summary.cycle) !== 0)
    throw new Error('local_owner_legacy_history_invalid');
  const accounts = String(summary.accounts);
  const legacyPeers = (await db.query('PRAGMA table_info(identity_peer_devices)')).rows.some(
    (row) => row.name === 'account_id'
  );
  const peers = legacyPeers
    ? (
        await db.query(
          'SELECT id FROM identity_peer_devices WHERE account_id IN (SELECT value FROM json_each(?)) LIMIT 2',
          [accounts]
        )
      ).rows
    : [];
  if (peers.length > 1) throw new Error('local_owner_device_identity_ambiguous');
  return { accounts, peerDeviceId: peers.length ? String(peers[0]!.id) : null };
}

export function insertOwnerAliases(
  accounts: string,
  ownerId: string,
  migratedAt: string
): SqliteOwnerStatement {
  return {
    sql: `INSERT INTO host_owner_legacy_accounts(account_id,owner_id,migrated_at)
    SELECT j.value,?,? FROM json_each(?) j WHERE NOT EXISTS (
      SELECT 1 FROM host_owner_legacy_accounts m WHERE m.account_id=j.value AND m.owner_id=?)`,
    params: [ownerId, migratedAt, accounts, ownerId]
  };
}

/** Recover only aliases of the account adopted in the original initialization,
 * using history already present at the time. Later account links confer no local ownership. */
export async function restoreTruncatedOwnerHistory(
  db: SqliteOwnerDatabase,
  ownerId: string,
  deviceId: string
) {
  const original = (
    await db.query(
      `SELECT m.account_id,m.migrated_at FROM host_owner_legacy_accounts m
    JOIN identity_audit_log audit ON audit.resource_id=m.owner_id AND audit.action='host.owner.initialize'
      AND json_extract(audit.payload,'$.legacyAccountId')=m.account_id
    WHERE m.owner_id=? LIMIT 1`,
      [ownerId]
    )
  ).rows[0];
  if (!original) return;
  const migratedAt = String(original.migrated_at);
  const { accounts, peerDeviceId } = await localOwnerHistory(
    db,
    String(original.account_id),
    migratedAt
  );
  if (peerDeviceId && peerDeviceId !== deviceId)
    throw new Error('local_owner_device_identity_ambiguous');
  const missing = await db.query(
    `SELECT 1 FROM json_each(?) j WHERE NOT EXISTS (
    SELECT 1 FROM host_owner_legacy_accounts m WHERE m.account_id=j.value AND m.owner_id=?) LIMIT 1`,
    [accounts, ownerId]
  );
  if (missing.rows.length)
    await db.transaction([insertOwnerAliases(accounts, ownerId, migratedAt)]);
}
