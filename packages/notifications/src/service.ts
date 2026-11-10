import {
  NotificationError,
  validateCreateNotification,
  validOwner,
  type CreateNotification,
  type ListResult,
  type Notification
} from './types.js';
import type { NotificationStore } from './store.js';
import type { Principal, AuthorizationRequest } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';

/** Data-only invocation port; authorization belongs to the trusted composition. */
export type NotificationInvocation =
  | { kind: 'human' | 'background'; principal: Exclude<Principal, { kind: 'agent-run' }> }
  | {
      kind: 'agent';
      principal: Extract<Principal, { kind: 'agent-run' }>;
      context: NonNullable<AuthorizationRequest['context']>;
      withCommitGuard<T>(action: () => Promise<T>): Promise<T>;
    };
export type NotificationAdmission = <T>(
  invocation: NotificationInvocation,
  owner: { tenantId: string; userId: string },
  capability: string,
  args: Record<string, unknown>,
  action: () => Promise<T>
) => Promise<T>;
export type NotificationReadReceipt = Pick<Notification, 'id' | 'readAt' | 'updatedAt'>;

/**
 * Notification use cases (P15 batch 1), ported from the legacy Go
 * `notifications/service.Service`. Owner scope is mandatory; list limit
 * clamps to default 20 / maximum 50 like the legacy service.
 */

export const DEFAULT_LIST_LIMIT = 20;
export const MAXIMUM_LIST_LIMIT = 50;

export class NotificationService {
  private closed = false;
  private readonly incarnation = newEntityId();
  constructor(
    private readonly store: NotificationStore,
    private readonly managed?: { admission: NotificationAdmission; probe(): Promise<void> }
  ) {}

  static managed(
    store: NotificationStore,
    admission: NotificationAdmission,
    probe: () => Promise<void>
  ) {
    const service = new NotificationService(store, { admission, probe });
    return {
      service,
      producer: { create: (input: CreateNotification) => service.createRow(input) }
    };
  }
  async probe() {
    if (this.closed || !this.managed)
      throw new NotificationError('notification_unavailable', 'Notification host is unavailable.');
    await this.managed.probe();
    if (this.closed)
      throw new NotificationError('notification_unavailable', 'Notification host is unavailable.');
    return { version: '0.1.0', abi: 'keeco-notifications-local-v1', incarnation: this.incarnation };
  }
  dispose() {
    this.closed = true;
  }
  private requireUnbound() {
    if (this.closed || this.managed)
      throw new NotificationError(
        'notification_unavailable',
        'Notification invocation is required.'
      );
  }
  forInvocation(invocation: NotificationInvocation) {
    const execute = <T>(
      tenantId: string,
      userId: string,
      capability: string,
      args: Record<string, unknown>,
      action: () => Promise<T>
    ) => {
      this.requireOwner(tenantId, userId);
      if (this.closed || !this.managed)
        throw new NotificationError(
          'notification_unavailable',
          'Notification invocation is unavailable.'
        );
      return this.managed
        .admission(invocation, { tenantId, userId }, capability, args, async () => {
          if (this.closed)
            throw new NotificationError(
              'notification_unavailable',
              'Notification invocation is unavailable.'
            );
          const result = await action();
          if (this.closed)
            throw new NotificationError(
              'notification_unavailable',
              'Notification invocation is unavailable.'
            );
          return result;
        })
        .then((result) => {
          // The admission owner can still await after the store action completes.
          if (this.closed)
            throw new NotificationError(
              'notification_unavailable',
              'Notification invocation is unavailable.'
            );
          return result;
        });
    };
    return {
      list: (tenantId: string, userId: string, limit = 0) =>
        execute(tenantId, userId, 'notifications.read', limit ? { limit } : {}, () =>
          this.listRows(tenantId, userId, limit)
        ),
      markRead: (tenantId: string, userId: string, id: string): Promise<NotificationReadReceipt> =>
        execute(tenantId, userId, 'notifications.markRead', { id }, async () => {
          const row = await this.markRow(tenantId, userId, id);
          return { id: row.id, readAt: row.readAt, updatedAt: row.updatedAt };
        })
    };
  }

  private requireOwner(tenantId: string, userId: string): void {
    if (!validOwner(tenantId, userId))
      throw new NotificationError('notification_invalid', 'notifications: owner is required');
  }

  async list(tenantId: string, userId: string, limit: number): Promise<ListResult> {
    this.requireUnbound();
    return this.listRows(tenantId, userId, limit);
  }
  private async listRows(tenantId: string, userId: string, limit: number): Promise<ListResult> {
    this.requireOwner(tenantId, userId);
    const clamped =
      !Number.isInteger(limit) || limit <= 0 || limit > MAXIMUM_LIST_LIMIT
        ? DEFAULT_LIST_LIMIT
        : limit;
    return this.store.list(tenantId, userId, clamped);
  }

  async markRead(tenantId: string, userId: string, id: string): Promise<Notification> {
    this.requireUnbound();
    return this.markRow(tenantId, userId, id);
  }
  private async markRow(tenantId: string, userId: string, id: string): Promise<Notification> {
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
    this.requireUnbound();
    return this.createRow(input);
  }
  private async createRow(input: CreateNotification): Promise<Notification> {
    if (this.closed)
      throw new NotificationError('notification_unavailable', 'Notification service is closed.');
    this.requireOwner(input.tenantId, input.userId);
    return this.store.create(validateCreateNotification(input));
  }
}
