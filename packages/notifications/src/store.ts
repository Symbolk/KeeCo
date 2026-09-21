import type { CreateNotification, ListResult, Notification } from './types.js';

/**
 * Notification store contract (P15 batch 1), ported from the legacy Go
 * `notifications/service.Repository`. Tenant and user scope are explicit on
 * every operation; unreadCount is the owner's TOTAL unread count (the legacy
 * window function counts before LIMIT applies).
 */
export interface NotificationStore {
  list(tenantId: string, userId: string, limit: number): Promise<ListResult>;
  /** Legacy MarkRead: COALESCE(read_at, now()) — re-reading stays idempotent. */
  markRead(tenantId: string, userId: string, id: string): Promise<Notification>;
  /**
   * Legacy Create: the PostgreSQL adapter additionally guards on an active
   * owner row (INSERT … SELECT FROM users WHERE status='active'); the memory
   * adapter has no user table and skips that guard.
   */
  create(input: CreateNotification): Promise<Notification>;
}
