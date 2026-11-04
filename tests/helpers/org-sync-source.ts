import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import {
  OrgSyncError,
  type OrgSnapshot,
  type OrgSyncSourceProof,
  type OrgSyncSourceAuthority
} from '@keeco/identity';

/** Isolated source ledger for domain transaction tests, not a platform adapter. */
export async function orgSyncTestSource(pool: Pool, tenantId: string, loginHostname = '') {
  await pool.query(
    'CREATE TABLE IF NOT EXISTS isolated_org_source (id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,binding_digest TEXT NOT NULL,active BOOLEAN NOT NULL)'
  );
  const reference = newEntityId();
  const bindingDigest = 'sha256:' + createHash('sha256').update(reference).digest('hex');
  await pool.query('INSERT INTO isolated_org_source VALUES ($1,$2,$3,true)', [
    reference,
    tenantId,
    bindingDigest
  ]);
  const authority: OrgSyncSourceAuthority = {
    async verify(client, { proof }) {
      if (proof.authority !== 'isolated-source-ledger')
        throw new OrgSyncError('org_source_changed', 'Wrong source authority', 409);
      const rows = await client.query(
        'SELECT id FROM isolated_org_source WHERE id=$1 AND tenant_id=$2 AND binding_digest=$3 AND active FOR SHARE',
        [proof.reference, proof.tenantId, proof.bindingDigest]
      );
      if (!rows.rowCount)
        throw new OrgSyncError('org_source_changed', 'Directory source changed', 409);
    }
  };
  const prove = (snapshot: OrgSnapshot, lifetimeMs = 60000): OrgSnapshot => {
    const sourceProof: OrgSyncSourceProof = {
      version: 'keeco-org-source-v1',
      tenantId,
      provider: 'feishu',
      externalOrgId: snapshot.externalOrgId,
      loginHostname,
      authority: 'isolated-source-ledger',
      reference,
      bindingDigest,
      observedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + lifetimeMs).toISOString()
    };
    return { ...structuredClone(snapshot), sourceProof };
  };
  return { reference, authority, prove };
}
