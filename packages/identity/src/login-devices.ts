import type { Pool, PoolClient } from 'pg';
import { newEntityId } from '@keeco/ids';
import { hashSessionToken } from './store.js';

export interface LoginDeviceMetadata {
  deviceKey?: string | undefined;
  ip: string | null;
  userAgent: string | null;
}
export class LoginDeviceError extends Error {
  constructor(
    readonly code:
      'DEVICE_BLOCKED' | 'DEVICE_NOT_FOUND' | 'PRIMARY_DEVICE_REQUIRED' | 'DEVICE_AUTH_REQUIRED',
    readonly statusCode = 403
  ) {
    super(
      {
        DEVICE_BLOCKED: '此设备已被禁止访问，请在其他设备中恢复访问权限。',
        DEVICE_NOT_FOUND: '未找到此登录设备。',
        PRIMARY_DEVICE_REQUIRED: '请先将其他设备设为主设备。',
        DEVICE_AUTH_REQUIRED: '请重新登录后管理设备。'
      }[code]
    );
  }
}

async function recognizePrimary(client: PoolClient, accountId: string, deviceId: string) {
  const placeholders = await client.query(
    'UPDATE identity_login_devices SET is_primary=false WHERE account_id=$1 AND is_primary AND key_hash IS NULL RETURNING id',
    [accountId]
  );
  if (placeholders.rowCount)
    await client.query('UPDATE identity_login_devices SET is_primary=true WHERE id=$1', [deviceId]);
}

/** Caller holds the account row lock. Both legacy and independent login use this. */
export async function bindLoginDevice(
  client: PoolClient,
  accountId: string,
  metadata: LoginDeviceMetadata
): Promise<string> {
  const keyHash = metadata.deviceKey ? hashSessionToken(metadata.deviceKey) : null;
  const existing = keyHash
    ? (
        await client.query<{ id: string; blocked_at: Date | null }>(
          'SELECT id,blocked_at FROM identity_login_devices WHERE account_id=$1 AND key_hash=$2',
          [accountId, keyHash]
        )
      ).rows[0]
    : null;
  if (existing?.blocked_at) throw new LoginDeviceError('DEVICE_BLOCKED');
  if (existing) {
    await client.query(
      'UPDATE identity_login_devices SET last_ip=$2,user_agent=$3,last_login_at=now(),last_seen_at=now() WHERE id=$1',
      [existing.id, metadata.ip, metadata.userAgent?.slice(0, 1024) ?? null]
    );
    await recognizePrimary(client, accountId, existing.id);
    return existing.id;
  }
  const id = newEntityId();
  await client.query(
    `INSERT INTO identity_login_devices(id,account_id,key_hash,user_agent,first_ip,last_ip,is_primary)
    VALUES($1,$2,$3,$4,$5,$5,NOT EXISTS(SELECT 1 FROM identity_login_devices WHERE account_id=$2))`,
    [id, accountId, keyHash, metadata.userAgent?.slice(0, 1024) ?? null, metadata.ip]
  );
  await recognizePrimary(client, accountId, id);
  return id;
}

export interface LoginDeviceView {
  id: string;
  name: string;
  platform: string;
  browser: string;
  kind: 'desktop' | 'phone' | 'tablet' | 'unknown';
  firstIp: string | null;
  lastIp: string | null;
  firstLoginAt: string;
  lastLoginAt: string;
  lastSeenAt: string;
  primary: boolean;
  blocked: boolean;
  current: boolean;
  online: boolean;
}
export function describeLoginDevice(
  ua: string | null
): Pick<LoginDeviceView, 'name' | 'platform' | 'browser' | 'kind'> {
  const value = ua ?? '';
  const platform = /iPad/i.test(value)
    ? 'iPadOS'
    : /iPhone|iPod/i.test(value)
      ? 'iOS'
      : /Android/i.test(value)
        ? 'Android'
        : /Windows/i.test(value)
          ? 'Windows'
          : /Macintosh|Mac OS/i.test(value)
            ? 'macOS'
            : /Linux/i.test(value)
              ? 'Linux'
              : '未知系统';
  const browser = /Edg[A/]/i.test(value)
    ? 'Edge'
    : /Firefox|FxiOS/i.test(value)
      ? 'Firefox'
      : /Chrome|CriOS/i.test(value)
        ? 'Chrome'
        : /Safari/i.test(value)
          ? 'Safari'
          : '其他客户端';
  const kind =
    platform === 'iPadOS' || (/Android/i.test(value) && !/Mobile/i.test(value))
      ? 'tablet'
      : /iPhone|iPod|Mobile/i.test(value)
        ? 'phone'
        : ['Windows', 'macOS', 'Linux'].includes(platform)
          ? 'desktop'
          : 'unknown';
  return {
    platform,
    browser,
    kind,
    name: platform === '未知系统' ? browser : `${platform} · ${browser}`
  };
}
interface DeviceSession {
  account_id: string;
  device_id: string;
  id: string;
  kind: 'account' | 'legacy';
}
/** All authority comes from the session, never a request's account/tenant ID. */
export class LoginDeviceService {
  constructor(private readonly pool: Pool) {}
  async session(token: string, db: Pool | PoolClient = this.pool): Promise<DeviceSession | null> {
    const result = await db.query<DeviceSession>(
      `SELECT s.account_id,s.device_id,s.id,'account' AS kind FROM identity_account_sessions s
      JOIN identity_account_credentials c ON c.account_id=s.account_id AND c.version=s.credential_version
      JOIN identity_accounts a ON a.id=s.account_id AND a.status='active' AND a.authentication_mode='account'
      JOIN identity_login_devices d ON d.id=s.device_id AND d.account_id=a.id AND d.blocked_at IS NULL
      WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now()
      UNION ALL
      SELECT m.account_id,s.device_id,s.id,'legacy' AS kind FROM identity_sessions s
      JOIN identity_users u ON u.id=s.user_id AND u.status='active'
      JOIN identity_account_memberships m ON m.user_id=u.id AND m.status='linked'
      JOIN identity_accounts a ON a.id=m.account_id AND a.status='active' AND a.authentication_mode='legacy'
      LEFT JOIN identity_tenants t ON t.id=u.tenant_id
      JOIN identity_login_devices d ON d.id=s.device_id AND d.account_id=a.id AND d.blocked_at IS NULL
      WHERE s.token_hash=$1 AND s.revoked_at IS NULL AND s.expires_at>now() AND (u.tenant_id='' OR t.status='active')`,
      [hashSessionToken(token)]
    );
    return result.rows[0] ?? null;
  }
  /** Historical sessions are not hardware identities. Claim only the session
   * actually presented by this browser; never merge by IP or user agent. */
  async recognize(token: string, metadata: LoginDeviceMetadata): Promise<boolean> {
    if (!metadata.deviceKey) return false;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const initial = await this.session(token, client);
      if (!initial) {
        await client.query('ROLLBACK');
        return false;
      }
      await client.query('SELECT id FROM identity_accounts WHERE id=$1 FOR UPDATE', [
        initial.account_id
      ]);
      const source = await this.session(token, client);
      if (!source) {
        await client.query('ROLLBACK');
        return false;
      }
      const old = (
        await client.query<{ key_hash: string | null }>(
          'SELECT key_hash FROM identity_login_devices WHERE id=$1',
          [source.device_id]
        )
      ).rows[0]!;
      if (old.key_hash !== null) {
        await recognizePrimary(client, source.account_id, source.device_id);
        await client.query('COMMIT');
        return false;
      }
      const keyHash = hashSessionToken(metadata.deviceKey);
      const known = (
        await client.query<{ id: string; blocked_at: Date | null }>(
          'SELECT id,blocked_at FROM identity_login_devices WHERE account_id=$1 AND key_hash=$2',
          [source.account_id, keyHash]
        )
      ).rows[0];
      if (known?.blocked_at) throw new LoginDeviceError('DEVICE_BLOCKED');
      const target = known?.id ?? source.device_id;
      if (known) {
        const table = source.kind === 'account' ? 'identity_account_sessions' : 'identity_sessions';
        await client.query(`UPDATE ${table} SET device_id=$2 WHERE id=$1`, [source.id, target]);
        await client.query(
          'UPDATE identity_device_connections SET device_id=$2 WHERE device_id=$1',
          [source.device_id, target]
        );
      } else {
        await client.query(
          'UPDATE identity_login_devices SET key_hash=$2,user_agent=$3 WHERE id=$1',
          [target, keyHash, metadata.userAgent?.slice(0, 1024) ?? null]
        );
      }
      // Replace the automatically chosen historical placeholder, preserving an
      // already recognized primary device and all original session records.
      const primary = (
        await client.query<{ id: string; key_hash: string | null }>(
          'SELECT id,key_hash FROM identity_login_devices WHERE account_id=$1 AND is_primary',
          [source.account_id]
        )
      ).rows[0];
      if (primary?.key_hash === null) {
        await client.query('UPDATE identity_login_devices SET is_primary=false WHERE id=$1', [
          primary.id
        ]);
        await client.query('UPDATE identity_login_devices SET is_primary=true WHERE id=$1', [
          target
        ]);
      }
      await client.query(
        'UPDATE identity_login_devices SET last_ip=$2,last_seen_at=now() WHERE id=$1',
        [target, metadata.ip]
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
  async legacySessions(token: string): Promise<number> {
    const source = await this.session(token);
    if (!source) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
    const result = await this.pool.query<{ count: string }>(
      `SELECT count(*) FROM (
      SELECT s.id FROM identity_account_sessions s JOIN identity_login_devices d ON d.id=s.device_id
      JOIN identity_accounts a ON a.id=d.account_id AND a.authentication_mode='account'
      JOIN identity_account_credentials c ON c.account_id=a.id AND c.version=s.credential_version
      WHERE d.account_id=$1 AND d.key_hash IS NULL AND s.revoked_at IS NULL AND s.expires_at>now()
      UNION ALL SELECT s.id FROM identity_sessions s JOIN identity_login_devices d ON d.id=s.device_id
      JOIN identity_accounts a ON a.id=d.account_id AND a.authentication_mode='legacy'
      JOIN identity_users u ON u.id=s.user_id AND u.status='active'
      LEFT JOIN identity_tenants t ON t.id=u.tenant_id
      WHERE d.account_id=$1 AND d.key_hash IS NULL AND s.revoked_at IS NULL AND s.expires_at>now()
      AND (u.tenant_id='' OR t.status='active')
    ) historical`,
      [source.account_id]
    );
    return Number(result.rows[0]!.count);
  }
  async revokeLegacy(token: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const initial = await this.session(token, client);
      if (!initial) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
      await client.query('SELECT id FROM identity_accounts WHERE id=$1 FOR UPDATE', [
        initial.account_id
      ]);
      const source = await this.session(token, client);
      if (!source) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
      for (const table of ['identity_account_sessions', 'identity_sessions'])
        await client.query(
          `UPDATE ${table} s SET revoked_at=now() FROM identity_login_devices d WHERE d.id=s.device_id AND d.account_id=$1 AND d.key_hash IS NULL AND s.revoked_at IS NULL AND s.id<>$2`,
          [source.account_id, source.id]
        );
      await client.query(
        `DELETE FROM identity_device_connections c USING identity_login_devices d WHERE d.id=c.device_id AND d.account_id=$1 AND d.key_hash IS NULL AND d.id<>$2`,
        [source.account_id, source.device_id]
      );
      await client.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at) VALUES('',NULL,'account',$1,'account.device.revoke_legacy','account',$1,'{}',now())`,
        [source.account_id]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
  async touch(token: string, ip: string | null): Promise<void> {
    const source = await this.session(token);
    if (source)
      await this.pool.query(
        `UPDATE identity_login_devices SET last_seen_at=now(),last_ip=$2 WHERE id=$1 AND (last_seen_at<now()-interval '1 minute' OR last_ip IS DISTINCT FROM $2)`,
        [source.device_id, ip]
      );
  }
  async list(token: string): Promise<LoginDeviceView[]> {
    const source = await this.session(token);
    if (!source) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
    const rows = await this.pool.query<{
      id: string;
      user_agent: string | null;
      first_ip: string | null;
      last_ip: string | null;
      first_login_at: Date;
      last_login_at: Date;
      last_seen_at: Date;
      is_primary: boolean;
      blocked_at: Date | null;
      online: boolean;
    }>(
      `SELECT d.*, (d.blocked_at IS NULL AND EXISTS(SELECT 1 FROM identity_device_connections c WHERE c.device_id=d.id AND c.expires_at>now())) AS online
      FROM identity_login_devices d WHERE account_id=$1 AND key_hash IS NOT NULL ORDER BY is_primary DESC,blocked_at NULLS FIRST,last_seen_at DESC,id`,
      [source.account_id]
    );
    return rows.rows.map((d) => ({
      id: d.id,
      ...describeLoginDevice(d.user_agent),
      firstIp: d.first_ip,
      lastIp: d.last_ip,
      firstLoginAt: d.first_login_at.toISOString(),
      lastLoginAt: d.last_login_at.toISOString(),
      lastSeenAt: d.last_seen_at.toISOString(),
      primary: d.is_primary,
      blocked: !!d.blocked_at,
      current: d.id === source.device_id,
      online: d.online
    }));
  }
  async change(
    token: string,
    deviceId: string,
    action: 'primary' | 'block' | 'allow'
  ): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const initial = await this.session(token, client);
      if (!initial) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
      await client.query('SELECT id FROM identity_accounts WHERE id=$1 FOR UPDATE', [
        initial.account_id
      ]);
      const source = await this.session(token, client);
      if (!source) throw new LoginDeviceError('DEVICE_AUTH_REQUIRED', 401);
      const target = (
        await client.query<{ is_primary: boolean; blocked_at: Date | null }>(
          'SELECT is_primary,blocked_at FROM identity_login_devices WHERE id=$1 AND account_id=$2',
          [deviceId, source.account_id]
        )
      ).rows[0];
      if (!target) throw new LoginDeviceError('DEVICE_NOT_FOUND', 404);
      if (action === 'primary') {
        if (target.blocked_at) throw new LoginDeviceError('DEVICE_BLOCKED');
        await client.query(
          'UPDATE identity_login_devices SET is_primary=false WHERE account_id=$1 AND is_primary',
          [source.account_id]
        );
        await client.query('UPDATE identity_login_devices SET is_primary=true WHERE id=$1', [
          deviceId
        ]);
      } else if (action === 'block') {
        if (target.is_primary) throw new LoginDeviceError('PRIMARY_DEVICE_REQUIRED', 409);
        await client.query(
          'UPDATE identity_login_devices SET blocked_at=COALESCE(blocked_at,now()) WHERE id=$1',
          [deviceId]
        );
        await client.query(
          'UPDATE identity_sessions SET revoked_at=now() WHERE device_id=$1 AND revoked_at IS NULL',
          [deviceId]
        );
        await client.query(
          'UPDATE identity_account_sessions SET revoked_at=now() WHERE device_id=$1 AND revoked_at IS NULL',
          [deviceId]
        );
        await client.query('DELETE FROM identity_device_connections WHERE device_id=$1', [
          deviceId
        ]);
      } else {
        await client.query('UPDATE identity_login_devices SET blocked_at=NULL WHERE id=$1', [
          deviceId
        ]);
      }
      await client.query(
        `INSERT INTO identity_audit_log(tenant_id,actor_user_id,actor_kind,actor_subject_id,action,resource_type,resource_id,payload,created_at)
        VALUES('',NULL,'account',$1,$2,'login_device',$3,'{}',now())`,
        [source.account_id, `account.device.${action}`, deviceId]
      );
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
  async lease(token: string, connectionId: string): Promise<boolean> {
    const source = await this.session(token);
    if (!source) return false;
    await this.pool.query(
      `INSERT INTO identity_device_connections(id,device_id,expires_at) VALUES($1,$2,now()+interval '45 seconds')
      ON CONFLICT(id) DO UPDATE SET expires_at=EXCLUDED.expires_at`,
      [connectionId, source.device_id]
    );
    await this.pool.query(
      `UPDATE identity_login_devices SET last_seen_at=now() WHERE id=$1 AND last_seen_at<now()-interval '15 seconds'`,
      [source.device_id]
    );
    return true;
  }
  async release(connectionId: string): Promise<void> {
    await this.pool.query(
      'DELETE FROM identity_device_connections WHERE id=$1 OR expires_at<now()',
      [connectionId]
    );
  }
}
