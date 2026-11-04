import { newEntityId } from '@keeco/ids';
import {
  NotificationError,
  type CreateNotification,
  type Notification,
  type NotificationLevel
} from './types.js';
import type { NotificationStore } from './store.js';

interface Database {
  query(
    sql: string,
    params?: (string | number | null)[]
  ): Promise<{ rows: Record<string, unknown>[] }>;
  migrate(domain: string, version: number, statements: { sql: string }[]): Promise<void>;
}
const map = (row: Record<string, unknown>): Notification => ({
  id: String(row.id),
  tenantId: String(row.tenant_id),
  userId: String(row.user_id),
  title: String(row.title),
  body: String(row.body),
  level: row.level as NotificationLevel,
  actionLabel: String(row.action_label),
  actionRoute: String(row.action_route),
  readAt: row.read_at === null ? null : new Date(String(row.read_at)),
  createdAt: new Date(String(row.created_at)),
  updatedAt: new Date(String(row.updated_at))
});

/** Same notification contract; only persistence differs from the server adapter. */
export class SqliteNotificationStore implements NotificationStore {
  constructor(private readonly db: Database) {}
  static async open(db: Database) {
    await db.migrate('notifications', 1, [
      {
        sql: `CREATE TABLE app_notifications (
      id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL,
      title TEXT NOT NULL, body TEXT NOT NULL, level TEXT NOT NULL,
      action_label TEXT NOT NULL, action_route TEXT NOT NULL, source_key TEXT,
      read_at TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(tenant_id,user_id,source_key))`
      },
      {
        sql: 'CREATE INDEX app_notifications_owner_created_idx ON app_notifications(tenant_id,user_id,created_at DESC,id DESC)'
      }
    ]);
    await db.migrate('notification-system-delivery', 1, [
      {
        sql: `CREATE TABLE notification_system_delivery (
        notification_id TEXT PRIMARY KEY REFERENCES app_notifications(id) ON DELETE CASCADE,
        status TEXT NOT NULL CHECK(status IN ('shown','failed')), attempted_at TEXT NOT NULL)`
      }
    ]);
    return new SqliteNotificationStore(db);
  }
  async list(tenantId: string, userId: string, limit: number) {
    const result = await this.db.query(
      `SELECT *, SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END) OVER () AS unread_count
      FROM app_notifications WHERE tenant_id=? AND user_id=? ORDER BY created_at DESC,id DESC LIMIT ?`,
      [tenantId, userId, limit]
    );
    return { data: result.rows.map(map), unreadCount: Number(result.rows[0]?.unread_count ?? 0) };
  }
  async markRead(tenantId: string, userId: string, id: string) {
    const now = new Date().toISOString();
    const result = await this.db.query(
      'UPDATE app_notifications SET read_at=COALESCE(read_at,?),updated_at=? WHERE tenant_id=? AND user_id=? AND id=? RETURNING *',
      [now, now, tenantId, userId, id]
    );
    if (!result.rows[0])
      throw new NotificationError('notification_not_found', 'notifications: not found');
    return map(result.rows[0]);
  }
  async create(input: CreateNotification) {
    const now = new Date().toISOString();
    const result = await this.db.query(
      `INSERT INTO app_notifications
      (id,tenant_id,user_id,title,body,level,action_label,action_route,source_key,created_at,updated_at)
      SELECT ?,u.tenant_id,u.id,?,?,?,?,?,?,?,? FROM identity_users u
      WHERE u.tenant_id=? AND u.id=? AND u.status='active'
      ON CONFLICT(tenant_id,user_id,source_key) DO UPDATE SET id=app_notifications.id RETURNING *`,
      [
        newEntityId(),
        input.title,
        input.body,
        input.level,
        input.actionLabel,
        input.actionRoute,
        input.sourceKey ?? null,
        now,
        now,
        input.tenantId,
        input.userId
      ]
    );
    if (!result.rows[0])
      throw new NotificationError('notification_not_found', 'notifications: owner not found');
    return map(result.rows[0]);
  }
}
