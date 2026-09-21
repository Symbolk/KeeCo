import {
  NotificationError,
  validateCreateNotification,
  validOwner,
  type CreateNotification,
  type ListResult,
  type Notification
} from './types.js';
import type { NotificationStore } from './store.js';

/**
 * Notification use cases (P15 batch 1), ported from the legacy Go
 * `notifications/service.Service`. Owner scope is mandatory; list limit
 * clamps to default 20 / maximum 50 like the legacy service.
 */

export const DEFAULT_LIST_LIMIT = 20;
export const MAXIMUM_LIST_LIMIT = 50;

export class NotificationService {
  constructor(private readonly store: NotificationStore) {}

  private requireOwner(tenantId: string, userId: string): void {
    if (!validOwner(tenantId, userId))
      throw new NotificationError('notification_invalid', 'notifications: owner is required');
  }

  async list(tenantId: string, userId: string, limit: number): Promise<ListResult> {
    this.requireOwner(tenantId, userId);
    const clamped =
      !Number.isInteger(limit) || limit <= 0 || limit > MAXIMUM_LIST_LIMIT
        ? DEFAULT_LIST_LIMIT
        : limit;
    return this.store.list(tenantId, userId, clamped);
  }

  async markRead(tenantId: string, userId: string, id: string): Promise<Notification> {
    this.requireOwner(tenantId, userId);
    // Legacy parity: only emptiness is rejected here; malformed ids miss the
    // UPDATE and surface as notification_not_found.
    const trimmed = id.trim();
    if (trimmed === '')
      throw new NotificationError('notification_invalid', 'notifications: id is required');
    return this.store.markRead(tenantId, userId, trimmed);
  }

  /** Internal port for other modules; no public REST route exists (legacy parity). */
  async create(input: CreateNotification): Promise<Notification> {
    this.requireOwner(input.tenantId, input.userId);
    return this.store.create(validateCreateNotification(input));
  }
}
