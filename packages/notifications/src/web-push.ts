import { createHash, ECDH } from 'node:crypto';
import type { Pool } from 'pg';
import { newEntityId } from '@keeco/ids';
import { notificationPushSubscriptionSchema, type NotificationPushStatus } from '@keeco/contracts';
import { assertPushEndpoint, type WebPushTransport } from './web-push-transport.js';

export interface PushActor {
  accountId: string;
  sessionId: string;
}
interface Cipher {
  encrypt(value: string, aad?: Uint8Array): string;
  decrypt(value: string, aad?: Uint8Array): string;
}
export class NotificationPushError extends Error {
  constructor(
    readonly code: string,
    readonly status: number
  ) {
    super(code);
  }
}
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const aad = (id: string) => Buffer.from(`notification-push:${id}`);
// Subscription lifetime never outlives its authenticated login or account/device revocation.
const live = `SELECT 1 FROM identity_account_sessions s
  JOIN identity_accounts a ON a.id=s.account_id AND a.status='active'
  JOIN identity_account_credentials c ON c.account_id=a.id AND c.version=s.credential_version
  JOIN identity_users u ON u.id=a.owner_user_id AND u.status='active'
  LEFT JOIN identity_login_devices device ON device.id=s.device_id
  WHERE s.id=p.session_id AND s.account_id=p.account_id AND s.revoked_at IS NULL
    AND s.expires_at>now() AND device.blocked_at IS NULL`;

/** Account subscriptions and delivery receipts; no alternate notification or task authority. */
export class NotificationWebPush {
  constructor(
    private readonly options: {
      pool: Pool;
      cipher: Cipher;
      transport: WebPushTransport;
      eligible(
        accountId: string,
        notification: { tenantId: string; userId: string; route: string }
      ): Promise<boolean>;
    }
  ) {}

  async status(actor: PushActor): Promise<NotificationPushStatus> {
    const { rows } = await this.options.pool.query(
      `SELECT p.id,(SELECT d.status FROM notification_push_deliveries d WHERE d.subscription_id=p.id
        ORDER BY d.updated_at DESC LIMIT 1) AS last_status
      FROM notification_push_subscriptions p WHERE p.account_id=$1 AND p.session_id=$2 AND EXISTS(${live})`,
      [actor.accountId, actor.sessionId]
    );
    return {
      available: true,
      publicKey: this.options.transport.publicKey,
      subscriptions: rows.map((row) => ({ id: row.id, lastStatus: row.last_status }))
    };
  }

  async subscribe(actor: PushActor, value: unknown): Promise<{ id: string }> {
    const subscription = notificationPushSubscriptionSchema.parse(value);
    try {
      assertPushEndpoint(subscription.endpoint);
    } catch {
      throw new NotificationPushError('push_endpoint_invalid', 400);
    }
    // A browser endpoint has one canonical owner even with an explicit default port or dot segments.
    subscription.endpoint = new URL(subscription.endpoint).href;
    try {
      ECDH.convertKey(Buffer.from(subscription.keys.p256dh, 'base64url'), 'prime256v1');
    } catch {
      throw new NotificationPushError('push_subscription_invalid', 400);
    }
    if (subscription.expirationTime != null && subscription.expirationTime <= Date.now())
      throw new NotificationPushError('push_subscription_expired', 400);
    const client = await this.options.pool.connect();
    try {
      await client.query('BEGIN');
      const valid = await client.query(
        `SELECT a.id FROM identity_accounts a
        JOIN (VALUES ($1::text,$2::text)) AS p(account_id,session_id) ON a.id=p.account_id
        WHERE EXISTS(${live}) FOR UPDATE OF a`,
        [actor.accountId, actor.sessionId]
      );
      if (!valid.rows.length) throw new NotificationPushError('authentication_required', 401);
      await client.query(
        `DELETE FROM notification_push_subscriptions p WHERE endpoint_hash=$1 AND NOT EXISTS(${live})`,
        [digest(subscription.endpoint)]
      );
      const old = (
        await client.query(
          'SELECT id,account_id FROM notification_push_subscriptions WHERE endpoint_hash=$1',
          [digest(subscription.endpoint)]
        )
      ).rows[0];
      if (old && old.account_id !== actor.accountId)
        throw new NotificationPushError('push_subscription_conflict', 409);
      const count = Number(
        (
          await client.query(
            'SELECT count(*) AS count FROM notification_push_subscriptions WHERE account_id=$1',
            [actor.accountId]
          )
        ).rows[0].count
      );
      if (!old && count >= 10) throw new NotificationPushError('push_subscription_limit', 409);
      const id = old?.id ?? newEntityId();
      const sealed = this.options.cipher.encrypt(JSON.stringify(subscription), aad(id));
      if (old)
        await client.query(
          'UPDATE notification_push_subscriptions SET session_id=$2,subscription_sealed=$3,updated_at=now() WHERE id=$1',
          [id, actor.sessionId, sealed]
        );
      else
        await client.query(
          `INSERT INTO notification_push_subscriptions(id,account_id,session_id,endpoint_hash,subscription_sealed)
        VALUES($1,$2,$3,$4,$5)`,
          [id, actor.accountId, actor.sessionId, digest(subscription.endpoint), sealed]
        );
      await client.query('COMMIT');
      return { id };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async unsubscribe(actor: PushActor, id: string) {
    await this.options.pool.query(
      'DELETE FROM notification_push_subscriptions WHERE id=$1 AND account_id=$2 AND session_id=$3',
      [id, actor.accountId, actor.sessionId]
    );
  }

  async pump(): Promise<void> {
    const { pool } = this.options;
    await pool.query(`DELETE FROM notification_push_subscriptions p WHERE NOT EXISTS(${live})`);
    const candidates = await pool.query(`SELECT p.id AS subscription_id,n.id AS notification_id
      FROM notification_push_subscriptions p
      JOIN identity_accounts a ON a.id=p.account_id
      JOIN identity_users u ON u.id=a.owner_user_id
      JOIN app_notifications n ON n.user_id=u.id AND n.tenant_id=u.tenant_id
      WHERE n.source_key LIKE 'companion:%' AND n.read_at IS NULL AND n.created_at>=date_trunc('milliseconds',p.created_at)
        AND n.created_at>now()-interval '1 day' AND EXISTS(${live})
        AND NOT EXISTS(SELECT 1 FROM notification_push_deliveries d WHERE d.subscription_id=p.id AND d.notification_id=n.id)
      ORDER BY n.created_at LIMIT 50`);
    for (const row of candidates.rows)
      await pool.query(
        `INSERT INTO notification_push_deliveries(id,subscription_id,notification_id)
      VALUES($1,$2,$3) ON CONFLICT(subscription_id,notification_id) DO NOTHING`,
        [newEntityId(), row.subscription_id, row.notification_id]
      );
    const token = newEntityId();
    const claimed = await pool.query(
      `UPDATE notification_push_deliveries SET lease_token=$1,lease_until=now()+interval '60 seconds'
      WHERE id IN (SELECT id FROM notification_push_deliveries WHERE status='pending' AND next_attempt_at<=now()
        AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_attempt_at LIMIT 4 FOR UPDATE SKIP LOCKED)
      RETURNING id`,
      [token]
    );
    await Promise.all(claimed.rows.map((row) => this.deliver(row.id, token)));
  }

  private async deliver(id: string, token: string) {
    const { pool, cipher, transport, eligible } = this.options;
    const row = (
      await pool.query(
        `SELECT d.*,p.account_id,p.subscription_sealed,p.id AS subscription_id,
        p.session_id AS subscription_session_id,
        n.tenant_id,n.user_id,n.action_route,n.read_at,n.created_at
      FROM notification_push_deliveries d JOIN notification_push_subscriptions p ON p.id=d.subscription_id
      JOIN app_notifications n ON n.id=d.notification_id
      WHERE d.id=$1 AND d.lease_token=$2 AND EXISTS(${live})`,
        [id, token]
      )
    ).rows[0];
    if (!row) return;
    const finish = (status: string, error: string | null, seconds: number, attempt: boolean) =>
      pool.query(
        `UPDATE notification_push_deliveries SET status=$3,last_error=$4,lease_token=NULL,lease_until=NULL,
       attempts=attempts+$6,next_attempt_at=now()+($5*interval '1 second'),updated_at=now() WHERE id=$1 AND lease_token=$2`,
        [id, token, status, error, seconds, attempt ? 1 : 0]
      );
    const retireSubscription = async (attempt: boolean) => {
      const removed = await pool.query(
        `DELETE FROM notification_push_subscriptions p
        WHERE p.id=$1 AND p.account_id=$2 AND p.session_id=$3 AND p.subscription_sealed=$4
          AND EXISTS(SELECT 1 FROM notification_push_deliveries d
            WHERE d.id=$5 AND d.subscription_id=p.id AND d.lease_token=$6)`,
        [
          row.subscription_id,
          row.account_id,
          row.subscription_session_id,
          row.subscription_sealed,
          id,
          token
        ]
      );
      // A late response describes only the subscription used by this attempt.
      // Preserve a replacement and let the original delivery retry its current facts.
      if (!removed.rowCount) await finish('pending', 'notification_not_current', 60, attempt);
    };
    if (row.read_at || Date.now() - new Date(row.created_at).getTime() > 86_400_000) {
      await finish('failed', 'notification_obsolete', 0, false);
      return;
    }
    let dispatched = false;
    try {
      if (
        !(await eligible(row.account_id, {
          tenantId: row.tenant_id,
          userId: row.user_id,
          route: row.action_route
        }))
      ) {
        await finish('pending', 'notification_not_allowed', 60, false);
        return;
      }
      // Eligibility can await Session/resource authority. Recheck the exact facts
      // it evaluated before handing any payload to the external transport.
      const current = await pool.query(
        `SELECT 1 FROM notification_push_deliveries d
        JOIN notification_push_subscriptions p ON p.id=d.subscription_id
        JOIN app_notifications n ON n.id=d.notification_id
        WHERE d.id=$1 AND d.lease_token=$2 AND d.status='pending' AND d.lease_until>now()
          AND p.id=$3 AND p.account_id=$4 AND p.session_id=$5 AND p.subscription_sealed=$6
          AND n.id=$7 AND n.tenant_id=$8 AND n.user_id=$9 AND n.action_route=$10
          AND n.read_at IS NULL AND n.created_at>now()-interval '1 day'
          AND n.source_key LIKE 'companion:%' AND EXISTS(${live})`,
        [
          id,
          token,
          row.subscription_id,
          row.account_id,
          row.subscription_session_id,
          row.subscription_sealed,
          row.notification_id,
          row.tenant_id,
          row.user_id,
          row.action_route
        ]
      );
      if (!current.rows.length) {
        await finish('pending', 'notification_not_current', 60, false);
        return;
      }
      const subscription = notificationPushSubscriptionSchema.parse(
        JSON.parse(cipher.decrypt(row.subscription_sealed, aad(row.subscription_id)))
      );
      if (subscription.expirationTime != null && subscription.expirationTime <= Date.now()) {
        await retireSubscription(false);
        return;
      }
      // No task body or account identity leaves the application. Push service acceptance is not a display receipt.
      dispatched = true;
      await transport.send(
        subscription,
        JSON.stringify({ version: 1, id: row.notification_id, route: row.action_route }),
        digest(row.notification_id).slice(0, 32)
      );
      await finish('accepted', null, 0, true);
    } catch (error) {
      if (!dispatched) {
        // Authority/storage failures are not endpoint responses or send attempts.
        await finish('pending', 'push_validation_unavailable', 60, false);
        return;
      }
      const code = Number((error as { statusCode?: unknown } | null)?.statusCode);
      if (code === 404 || code === 410) {
        await retireSubscription(true);
        return;
      }
      const retryable = !Number.isFinite(code) || code === 408 || code === 429 || code >= 500;
      const retry = retryable && row.attempts < 4;
      await finish(
        retry ? 'pending' : 'failed',
        retry ? 'push_retry_pending' : 'push_delivery_failed',
        Math.min(3600, 60 * 2 ** row.attempts),
        true
      );
    }
  }
}
