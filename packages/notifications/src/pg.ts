import type { Pool, QueryResultRow } from 'pg';
import { pgExecutor } from '@keeco/storage';
import {
  NotificationError,
  type CreateNotification,
  type ListResult,
  type Notification,
  type NotificationLevel
} from './types.js';
import type { NotificationStore } from './store.js';
import { newNotificationId } from './memory.js';

/**
 * PostgreSQL notification store (P15 batch 1), ported from the legacy Go
 * `notifications/repository/postgres`. IDs are allocated in the application
 * as UUID v7, while historical short IDs remain readable. Create keeps the
 * active-owner guard via
 * INSERT … SELECT FROM identity_users WHERE status='active'.
 */

interface NotificationRow extends QueryResultRow {
  id: string;
  tenant_id: string;
  user_id: string;
  title: string;
  body: string;
  level: NotificationLevel;
  action_label: string;
  action_route: string;
  read_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface ListRow extends NotificationRow {
  unread_count: string;
}

const COLUMNS = `id, tenant_id, user_id, title, body, level, action_label, action_route,
  read_at, created_at, updated_at`;

const toNotification = (row: NotificationRow): Notification => ({
  id: row.id,
  tenantId: row.tenant_id,
  userId: row.user_id,
  title: row.title,
  body: row.body,
  level: row.level,
  actionLabel: row.action_label,
  actionRoute: row.action_route,
  readAt: row.read_at instanceof Date ? row.read_at : null,
  createdAt: row.created_at,
  updatedAt: row.updated_at
});

export class PgNotificationStore implements NotificationStore {
  constructor(private readonly pool: Pool) {}

  /** Legacy listSQL: unread count is a window over the full owner scope. */
  async list(tenantId: string, userId: string, limit: number): Promise<ListResult> {
    const result = await pgExecutor(this.pool).query<ListRow>(
      `SELECT ${COLUMNS},
              COUNT(*) FILTER (WHERE read_at IS NULL) OVER () AS unread_count
         FROM app_notifications
        WHERE tenant_id = $1 AND user_id = $2
        ORDER BY created_at DESC, id DESC
        LIMIT $3`,
      [tenantId, userId, limit]
    );
    return {
      data: result.rows.map(toNotification),
      unreadCount: result.rows.length === 0 ? 0 : Number(result.rows[0]!.unread_count)
    };
  }

  /** Legacy markReadSQL: COALESCE keeps the first read timestamp. */
  async markRead(tenantId: string, userId: string, id: string): Promise<Notification> {
    const result = await pgExecutor(this.pool).query<NotificationRow>(
      `UPDATE app_notifications
          SET read_at = COALESCE(read_at, now()), updated_at = now()
        WHERE id = $1 AND tenant_id = $2 AND user_id = $3
        RETURNING ${COLUMNS}`,
      [id, tenantId, userId]
    );
    const row = result.rows[0];
    if (!row) throw new NotificationError('notification_not_found', 'notifications: not found');
    return toNotification(row);
  }

  /** Legacy createSQL: refuses owners that are missing or not active. */
  async create(input: CreateNotification): Promise<Notification> {
    const result = await pgExecutor(this.pool).query<NotificationRow>(
      `INSERT INTO app_notifications (
         id, tenant_id, user_id, title, body, level, action_label, action_route, created_at, updated_at, source_key
       )
       SELECT $3, owner.tenant_id, owner.id, $4, $5, $6, $7, $8, now(), now(), $9
         FROM identity_users owner
        WHERE owner.tenant_id = $1 AND owner.id = $2 AND owner.status = 'active'
        ON CONFLICT (tenant_id,user_id,source_key) DO UPDATE SET id=app_notifications.id
        RETURNING ${COLUMNS}`,
      [
        input.tenantId,
        input.userId,
        newNotificationId(),
        input.title,
        input.body,
        input.level,
        input.actionLabel,
        input.actionRoute,
        input.sourceKey ?? null
      ]
    );
    const row = result.rows[0];
    if (!row)
      throw new NotificationError('notification_not_found', 'notifications: owner not found');
    return toNotification(row);
  }
}
