import type { Pool, PoolClient } from 'pg';
import { PeerSessionScopeSchema, readStoredPeerSessionScope } from '@keeco/contracts';
import { newEntityId, isEntityId } from '@keeco/ids';
import { readAuthenticatedAccount, type AccountAuthentication } from './account-authentication.js';
import {
  readResourceAuthenticatedAccount,
  type DeviceResourceAuthentication
} from './resource-authentication.js';
import { PeerTrustError, type PeerGrant } from './peer-trust.js';

export interface CloudPeerSessionBinding {
  pairingId: string;
  grantId: string;
  revision: number;
  deviceId: string;
  sessionId: string;
  instanceId: string;
  accountId: string;
  credentialGeneration: number;
  authorization?: 'account-device';
}
type Row = {
  id: string;
  pairing_id: string;
  resource_id: string;
  account_id: string;
  device_id: string;
  scope_json: { session: unknown };
  purpose: string;
  expires_at: Date;
  created_at: Date;
  revision: number;
  revoked_at: Date | null;
};
const view = (row: Row): PeerGrant => ({
  id: row.id,
  pairingId: row.pairing_id,
  resourceId: row.resource_id,
  action: 'session.access',
  session: readStoredPeerSessionScope(row.scope_json.session),
  purpose: row.purpose,
  expiresAt: row.expires_at.toISOString(),
  revision: row.revision,
  revoked: row.revoked_at !== null
});
const effectiveNow = `GREATEST(now(),COALESCE((SELECT floor FROM identity_trust_clock WHERE singleton=1),now()))`;

/** PostgreSQL adapter of the existing peer Grant contract. A node never stands
 * in for an account; device-resource proof only identifies the existing pairing. */
export class PgPeerSessionAuthorization {
  constructor(private readonly pool: Pool) {}

  private async instance(db: Pool | PoolClient) {
    await db.query(
      "INSERT INTO identity_system_instances(id,slot) VALUES($1,'local') ON CONFLICT(slot) DO NOTHING",
      [newEntityId()]
    );
    return (
      await db.query<{ id: string }>("SELECT id FROM identity_system_instances WHERE slot='local'")
    ).rows[0]!.id;
  }

  private async pairing(
    db: Pool | PoolClient,
    accountId: string,
    deviceId: string,
    generation: number | null = null,
    lock = false
  ) {
    const result = await db.query<{ id: string }>(
      `SELECT i.id FROM identity_pairing_invitations i
      JOIN identity_login_devices d ON d.id=i.consumed_device_id AND d.account_id=i.account_id
      JOIN identity_accounts a ON a.id=i.account_id AND a.status='active'
      WHERE i.account_id=$1 AND i.consumed_device_id=$2 AND i.purpose='device-connect'
      AND i.revoked_at IS NULL AND d.blocked_at IS NULL
      AND EXISTS(SELECT 1 FROM identity_device_credential_generations g WHERE g.device_id=d.id
        AND g.issued_via='pairing:'||i.id AND g.retired_at IS NULL
        AND ($3::integer IS NULL OR g.generation=$3)
        AND (g.expires_at IS NULL OR g.expires_at>${effectiveNow}))
      ${lock ? 'FOR SHARE OF i,d,a' : ''}`,
      [accountId, deviceId, generation]
    );
    if (result.rows.length !== 1) throw new PeerTrustError('peer_not_authorized');
    return result.rows[0]!.id;
  }

  async approve(
    proof: AccountAuthentication,
    input: {
      deviceId: string;
      session: NonNullable<PeerGrant['session']>;
      purpose: string;
      ttlSeconds: number;
    },
    validateResource: (
      sessionIds: string[],
      actions: NonNullable<PeerGrant['session']>['actions']
    ) => Promise<void>
  ) {
    const scope = PeerSessionScopeSchema.safeParse(input.session);
    if (
      !isEntityId(input.deviceId) ||
      !scope.success ||
      !input.purpose.trim() ||
      input.purpose.length > 120 ||
      !Number.isInteger(input.ttlSeconds) ||
      input.ttlSeconds < 60 ||
      input.ttlSeconds > 86400
    )
      throw new PeerTrustError('peer_grant_scope_invalid', 400);
    if (!(await readAuthenticatedAccount(this.pool, proof)))
      throw new PeerTrustError('peer_local_auth_required', 401);
    await validateResource(scope.data.sessionIds, scope.data.actions);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (!(await readAuthenticatedAccount(client, proof, true)))
        throw new PeerTrustError('peer_local_auth_required', 401);
      const pairingId = await this.pairing(client, proof.accountId, input.deviceId, null, true);
      const instanceId = await this.instance(client);
      // Serialize identical approvals without changing the original grant's expiry.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [pairingId]);
      const scopeJson = JSON.stringify({ session: scope.data });
      const old = (
        await client.query<Row>(
          `SELECT * FROM identity_peer_grants WHERE pairing_id=$1
        AND resource_id=$2 AND account_id=$3 AND scope_json=$4::jsonb AND revoked_at IS NULL FOR UPDATE`,
          [pairingId, instanceId, proof.accountId, scopeJson]
        )
      ).rows[0];
      const time = (await client.query<{ now: Date }>(`SELECT ${effectiveNow} AS now`)).rows[0]!
        .now;
      if (old && old.expires_at > time) {
        if (
          old.purpose !== input.purpose.trim() ||
          old.expires_at.getTime() - old.created_at.getTime() !== input.ttlSeconds * 1000
        )
          throw new PeerTrustError('peer_grant_exists', 409);
        await client.query('COMMIT');
        return view(old);
      }
      if (old)
        await client.query(
          'UPDATE identity_peer_grants SET revoked_at=$2,revision=revision+1 WHERE id=$1',
          [old.id, time]
        );
      const result = await client.query<Row>(
        `INSERT INTO identity_peer_grants
        (id,pairing_id,resource_id,account_id,device_id,action,scope_json,purpose,expires_at,revision,created_at)
        VALUES($1,$2,$3,$4,$5,'session.access',$6,$7,$8,1,$9) RETURNING *`,
        [
          newEntityId(),
          pairingId,
          instanceId,
          proof.accountId,
          input.deviceId,
          scopeJson,
          input.purpose.trim(),
          new Date(time.getTime() + input.ttlSeconds * 1000),
          time
        ]
      );
      await this.audit(client, proof.accountId, result.rows[0]!.id, 'peer.grant.approve', {
        pairingId,
        instanceId,
        scope: scope.data
      });
      await client.query(
        'INSERT INTO identity_trust_clock(singleton,floor) VALUES(1,$1) ON CONFLICT(singleton) DO UPDATE SET floor=GREATEST(identity_trust_clock.floor,EXCLUDED.floor)',
        [time]
      );
      await client.query('COMMIT');
      return view(result.rows[0]!);
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async revoke(proof: AccountAuthentication, grantId: string) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (!(await readAuthenticatedAccount(client, proof, true)))
        throw new PeerTrustError('peer_local_auth_required', 401);
      const result = await client.query(
        `UPDATE identity_peer_grants SET revoked_at=COALESCE(revoked_at,${effectiveNow}),
        revision=revision+CASE WHEN revoked_at IS NULL THEN 1 ELSE 0 END WHERE id=$1 AND account_id=$2 RETURNING id`,
        [grantId, proof.accountId]
      );
      if (result.rowCount !== 1) throw new PeerTrustError('peer_grant_unavailable');
      await this.audit(client, proof.accountId, grantId, 'peer.grant.revoke', {});
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async owned(proof: AccountAuthentication, deviceId: string) {
    if (!(await readAuthenticatedAccount(this.pool, proof)))
      throw new PeerTrustError('peer_local_auth_required', 401);
    const device = await this.pool.query(
      'SELECT 1 FROM identity_login_devices WHERE id=$1 AND account_id=$2',
      [deviceId, proof.accountId]
    );
    if (!device.rowCount) throw new PeerTrustError('peer_resource_denied');
    return (
      await this.pool.query<Row>(
        `SELECT * FROM identity_peer_grants WHERE account_id=$1 AND device_id=$2
      AND revoked_at IS NULL AND expires_at>${effectiveNow} ORDER BY created_at DESC LIMIT 100`,
        [proof.accountId, deviceId]
      )
    ).rows.map(view);
  }

  async connected(proof: DeviceResourceAuthentication, instanceId: string) {
    if (!(await readResourceAuthenticatedAccount(this.pool, proof)))
      throw new PeerTrustError('peer_not_authorized');
    if (instanceId !== (await this.instance(this.pool)))
      throw new PeerTrustError('peer_resource_denied');
    return this.pairing(this.pool, proof.accountId, proof.deviceId, proof.generation);
  }

  async visible(proof: DeviceResourceAuthentication, instanceId: string) {
    const pairingId = await this.connected(proof, instanceId);
    return (
      await this.pool.query<Row>(
        `SELECT * FROM identity_peer_grants WHERE account_id=$1 AND device_id=$2
      AND pairing_id=$3 AND resource_id=$4 AND revoked_at IS NULL AND expires_at>${effectiveNow}
      ORDER BY created_at DESC LIMIT 100`,
        [proof.accountId, proof.deviceId, pairingId, instanceId]
      )
    ).rows.map(view);
  }

  async authorize(
    proof: DeviceResourceAuthentication,
    input: {
      targetDeviceId: string;
      pairingId: string;
      grantId: string;
      sessionId: string;
    },
    action: NonNullable<PeerGrant['session']>['actions'][number]
  ) {
    // The confirmed invitation is the authorization reference for account access.
    // Existing links with a distinct grant ID retain that grant's finite scope.
    const connected = input.grantId === input.pairingId;
    let grant: PeerGrant | null = null;
    if (connected) {
      if ((await this.connected(proof, input.targetDeviceId)) !== input.pairingId)
        throw new PeerTrustError('peer_resource_denied');
    } else {
      grant =
        (await this.visible(proof, input.targetDeviceId)).find(
          (candidate) => candidate.id === input.grantId
        ) ?? null;
      if (
        !grant ||
        grant.pairingId !== input.pairingId ||
        !grant.session?.sessionIds.includes(input.sessionId) ||
        !grant.session.actions.includes(action)
      )
        throw new PeerTrustError('peer_resource_denied');
    }
    return {
      grant,
      binding: {
        pairingId: input.pairingId,
        grantId: input.grantId,
        revision: grant?.revision ?? 1,
        deviceId: proof.deviceId,
        sessionId: input.sessionId,
        instanceId: input.targetDeviceId,
        accountId: proof.accountId,
        credentialGeneration: proof.generation,
        ...(connected ? { authorization: 'account-device' as const } : {})
      } satisfies CloudPeerSessionBinding
    };
  }

  /** Serialize a remote operation with revocation of its authorization and device proof.
   * The business owner uses its normal transaction; these shared locks keep the
   * same authority valid until that owner has committed. */
  async guard<T>(
    binding: CloudPeerSessionBinding,
    action: NonNullable<PeerGrant['session']>['actions'][number],
    work: (client: PoolClient) => Promise<T>,
    actor?: { tenantId: string; userId: string }
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const proof: DeviceResourceAuthentication = {
        kind: 'device-resource',
        accountId: binding.accountId,
        deviceId: binding.deviceId,
        generation: binding.credentialGeneration
      };
      if (
        !(await readResourceAuthenticatedAccount(client, proof, true)) ||
        (await this.pairing(
          client,
          binding.accountId,
          binding.deviceId,
          binding.credentialGeneration,
          true
        )) !== binding.pairingId
      )
        throw new PeerTrustError('peer_not_authorized');
      if (binding.authorization === 'account-device') {
        const instance = await client.query(
          "SELECT 1 FROM identity_system_instances WHERE slot='local' AND id=$1",
          [binding.instanceId]
        );
        if (binding.grantId !== binding.pairingId || binding.revision !== 1 || !instance.rowCount)
          throw new PeerTrustError('peer_resource_denied');
      } else {
        const result = await client.query<Row>(
          `SELECT * FROM identity_peer_grants WHERE id=$1
        AND account_id=$2 AND device_id=$3 AND pairing_id=$4 AND resource_id=$5 AND revision=$6
        AND revoked_at IS NULL AND expires_at>${effectiveNow} FOR SHARE`,
          [
            binding.grantId,
            binding.accountId,
            binding.deviceId,
            binding.pairingId,
            binding.instanceId,
            binding.revision
          ]
        );
        const grant = result.rows[0];
        const session = grant ? readStoredPeerSessionScope(grant.scope_json.session) : null;
        if (!session?.sessionIds.includes(binding.sessionId) || !session.actions.includes(action))
          throw new PeerTrustError('peer_resource_denied');
      }
      if (action !== 'read')
        await client.query(
          `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES($1,$2,'host',$3,'peer.session.request','session',$4,$5,now())`,
          [
            actor?.tenantId ?? '',
            actor?.userId ?? null,
            binding.deviceId,
            binding.sessionId,
            JSON.stringify({
              source: 'peer-device',
              operation: action,
              binding,
              phase: 'authorized'
            })
          ]
        );
      const value = await work(client);
      await client.query('COMMIT');
      return value;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async permitsSession(binding: CloudPeerSessionBinding) {
    try {
      const live = await this.authorize(
        {
          kind: 'device-resource',
          accountId: binding.accountId,
          deviceId: binding.deviceId,
          generation: binding.credentialGeneration
        },
        { ...binding, targetDeviceId: binding.instanceId },
        'input.submit'
      );
      return (
        live.binding.revision === binding.revision &&
        live.binding.authorization === binding.authorization
      );
    } catch {
      return false;
    }
  }

  private async audit(
    db: PoolClient,
    accountId: string,
    id: string,
    action: string,
    payload: unknown
  ) {
    await db.query(
      `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
      VALUES('',NULL,'account',$1,$2,'peer_grant',$3,$4,now())`,
      [accountId, action, id, JSON.stringify(payload)]
    );
  }
}
