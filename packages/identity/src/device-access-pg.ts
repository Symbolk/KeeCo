import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import { hashSessionToken } from './store.js';
import type { DeviceAuthorizationPort } from './device-authorization.js';

/** Durable node identity shared by the Web host and its execution workers. */
export async function serverInstanceId(pool: Pool): Promise<string> {
  await pool.query(
    "INSERT INTO identity_system_instances(id,slot) VALUES($1,'local') ON CONFLICT(slot) DO NOTHING",
    [newEntityId()]
  );
  const result = await pool.query<{ id: string }>(
    "SELECT id FROM identity_system_instances WHERE slot='local'"
  );
  return result.rows[0]!.id;
}
/** Account facts for the Web-to-device handoff. No role or management authority is exported. */
export class PgDeviceAccess {
  constructor(
    private readonly pool: Pool,
    private readonly devices: DeviceAuthorizationPort
  ) {}

  instanceId(): Promise<string> {
    return serverInstanceId(this.pool);
  }

  async list(accountId: string) {
    return (
      await this.pool.query<{ id: string; name: string; revoked: boolean }>(
        `
      SELECT d.id,COALESCE(d.user_agent,'KeeCo') name,
        (d.blocked_at IS NOT NULL OR NOT EXISTS (SELECT 1 FROM identity_device_credential_generations g WHERE g.device_id=d.id AND g.retired_at IS NULL)) revoked
      FROM identity_login_devices d WHERE d.account_id=$1
      AND EXISTS (SELECT 1 FROM identity_device_credential_generations g WHERE g.device_id=d.id AND g.issued_via LIKE 'pairing:%')
      ORDER BY d.first_login_at DESC`,
        [accountId]
      )
    ).rows;
  }

  async preview(code: string) {
    const row = (
      await this.pool.query<{
        account_id: string;
        display_name: string;
        tenant_id: string;
        expires_at: Date;
      }>(
        `
      SELECT a.id account_id,c.display_name,u.tenant_id,i.expires_at
      FROM identity_pairing_invitations i
      JOIN identity_accounts a ON a.id=i.account_id AND a.status='active'
      JOIN identity_account_credentials c ON c.account_id=a.id
      JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
      JOIN identity_login_devices d ON d.id=i.issuing_device_id AND d.blocked_at IS NULL
      WHERE i.code_hash=$1 AND i.purpose='device-connect' AND i.revoked_at IS NULL
      AND i.consumed_at IS NULL AND i.expires_at>now() AND i.attempts<i.max_attempts`,
        [hashSessionToken(code)]
      )
    ).rows[0];
    return row
      ? {
          instanceId: await this.instanceId(),
          accountId: row.account_id,
          displayName: row.display_name,
          tenantId: row.tenant_id,
          enterprises: await this.enterprises(row.account_id),
          expiresAt: row.expires_at.toISOString()
        }
      : null;
  }

  async invitationState(accountId: string, invitationId: string) {
    const row = (
      await this.pool.query<{
        consumed_at: Date | null;
        revoked_at: Date | null;
        expired: boolean;
      }>(
        `SELECT consumed_at,revoked_at,expires_at<=GREATEST(now(),COALESCE((SELECT floor FROM identity_trust_clock WHERE singleton=1),now())) AS expired
       FROM identity_pairing_invitations WHERE id=$1 AND account_id=$2 AND purpose='device-connect'`,
        [invitationId, accountId]
      )
    ).rows[0];
    if (!row) return null;
    return {
      state: row.consumed_at
        ? 'used'
        : row.revoked_at
          ? 'revoked'
          : row.expired
            ? 'expired'
            : 'pending'
    };
  }

  async identity(deviceKey: string) {
    const principal = await this.devices.resolveDevicePrincipal({ deviceKey });
    if (!principal) return null;
    return {
      instanceId: await this.instanceId(),
      accountId: principal.accountId,
      deviceId: principal.deviceId,
      enterprises: await this.enterprises(principal.accountId)
    };
  }

  private async enterprises(accountId: string) {
    const result = await this.pool.query<{ id: string; name: string }>(
      `
      SELECT DISTINCT t.id,t.name FROM identity_account_memberships m
      JOIN identity_users u ON u.id=m.user_id AND u.status='active'
      JOIN identity_tenants t ON t.id=m.tenant_id AND t.status='active' AND t.kind='organization'
      WHERE m.account_id=$1 AND m.status='linked' ORDER BY t.name,t.id`,
      [accountId]
    );
    return result.rows;
  }

  async revoke(deviceKey: string, pairingCode?: string): Promise<boolean> {
    if (pairingCode) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const invitation = (
          await client.query<{ account_id: string; consumed_device_id: string | null }>(
            'SELECT account_id,consumed_device_id FROM identity_pairing_invitations WHERE code_hash=$1 FOR UPDATE',
            [hashSessionToken(pairingCode)]
          )
        ).rows[0];
        if (!invitation) {
          await client.query('ROLLBACK');
          return false;
        }
        // Serialize against consume's CAS. Cancellation also wins if the HTTP consume reply was lost.
        await client.query(
          'UPDATE identity_pairing_invitations SET revoked_at=COALESCE(revoked_at,now()) WHERE code_hash=$1',
          [hashSessionToken(pairingCode)]
        );
        if (invitation.consumed_device_id) {
          await client.query(
            'UPDATE identity_login_devices SET blocked_at=COALESCE(blocked_at,now()) WHERE id=$1 AND account_id=$2',
            [invitation.consumed_device_id, invitation.account_id]
          );
          await client.query(
            'UPDATE identity_account_sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE device_id=$1',
            [invitation.consumed_device_id]
          );
          await client.query(
            'UPDATE identity_device_credential_generations SET retired_at=COALESCE(retired_at,now()) WHERE device_id=$1',
            [invitation.consumed_device_id]
          );
        }
        await client.query(
          `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES('',NULL,'account',$1,'account.device.cancel_handoff','account',$1,'{}',now())`,
          [invitation.account_id]
        );
        await client.query('COMMIT');
        return true;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }
    }
    const principal = await this.devices.resolveDevicePrincipal({ deviceKey });
    if (!principal) return false;
    return this.revokeOwned(principal.accountId, principal.deviceId);
  }

  async revokeOwned(accountId: string, deviceId: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const own = await client.query(
        `SELECT d.id FROM identity_login_devices d WHERE d.id=$1 AND d.account_id=$2 AND NOT d.is_primary
        AND EXISTS (SELECT 1 FROM identity_device_credential_generations g WHERE g.device_id=d.id AND g.issued_via LIKE 'pairing:%') FOR UPDATE`,
        [deviceId, accountId]
      );
      if (!own.rowCount) {
        await client.query('ROLLBACK');
        return false;
      }
      await client.query(
        'UPDATE identity_login_devices SET blocked_at=COALESCE(blocked_at,now()) WHERE id=$1 AND account_id=$2',
        [deviceId, accountId]
      );
      await client.query(
        'UPDATE identity_account_sessions SET revoked_at=COALESCE(revoked_at,now()) WHERE device_id=$1',
        [deviceId]
      );
      await client.query(
        'UPDATE identity_device_credential_generations SET retired_at=COALESCE(retired_at,now()) WHERE device_id=$1',
        [deviceId]
      );
      await client.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES('',NULL,'account',$1,'account.device.self_revoke','login_device',$2,'{}',now())`,
        [accountId, deviceId]
      );
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}
