import { randomBytes } from 'node:crypto';
import {
  NotificationError,
  type CreateNotification,
  type ListResult,
  type Notification,
  type NotificationLevel
} from './types.js';
import type { NotificationStore } from './store.js';

/**
 * In-memory notification store (P15 batch 1): same ordering and unread-count
 * semantics as the PostgreSQL adapter. Deviation: there is no user table, so
 * the legacy active-owner guard on Create does not apply here.
 */

const ID_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** Legacy gen_short_id(): 12 alphanumeric characters, rejection-sampled. */
export function newNotificationId(): string {
  let id = '';
  while (id.length < 12) {
    for (const byte of randomBytes(16)) {
      if (byte < 248) id += ID_ALPHABET[byte % 62];
      if (id.length === 12) break;
    }
  }
  return id;
}

interface StoredNotification {
  id: string;
  tenantId: string;
  userId: string;
  title: string;
  body: string;
  level: NotificationLevel;
  actionLabel: string;
  actionRoute: string;
  readAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const toNotification = (stored: StoredNotification): Notification => ({
  ...stored,
  readAt: stored.readAt === null ? null : new Date(stored.readAt.getTime()),
  createdAt: new Date(stored.createdAt.getTime()),
  updatedAt: new Date(stored.updatedAt.getTime())
});

export class InMemoryNotificationStore implements NotificationStore {
  private readonly rows: StoredNotification[] = [];
  private lastTimestamp = 0;

  /** Monotonic clock: created_at DESC ordering must survive same-ms creates. */
  private tick(): Date {
    const now = Date.now();
    this.lastTimestamp = Math.max(now, this.lastTimestamp + 1);
    return new Date(this.lastTimestamp);
  }

  list(tenantId: string, userId: string, limit: number): Promise<ListResult> {
    const owned = this.rows
      .filter((row) => row.tenantId === tenantId && row.userId === userId)
      .sort((left, right) => {
        const byTime = right.createdAt.getTime() - left.createdAt.getTime();
        return byTime !== 0 ? byTime : left.id < right.id ? 1 : left.id > right.id ? -1 : 0;
      });
    return Promise.resolve({
      data: owned.slice(0, limit).map(toNotification),
      unreadCount: owned.filter((row) => row.readAt === null).length
    });
  }

  markRead(tenantId: string, userId: string, id: string): Promise<Notification> {
    const row = this.rows.find(
      (entry) => entry.id === id && entry.tenantId === tenantId && entry.userId === userId
    );
    if (!row)
      return Promise.reject(
        new NotificationError('notification_not_found', 'notifications: not found')
      );
    const now = new Date();
    if (row.readAt === null) row.readAt = now;
    row.updatedAt = now;
    return Promise.resolve(toNotification(row));
  }

  create(input: CreateNotification): Promise<Notification> {
    const now = this.tick();
    const row: StoredNotification = {
      id: newNotificationId(),
      tenantId: input.tenantId,
      userId: input.userId,
      title: input.title,
      body: input.body,
      level: input.level as NotificationLevel,
      actionLabel: input.actionLabel,
      actionRoute: input.actionRoute,
      readAt: null,
      createdAt: now,
      updatedAt: now
    };
    this.rows.push(row);
    return Promise.resolve(toNotification(row));
  }
}
