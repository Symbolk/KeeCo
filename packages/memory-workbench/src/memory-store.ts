/**
 * In-memory memory-workbench store (P16 batch 5): same contract as the PG
 * adapter for tests. Mirrors the legacy SQL semantics — insert-only import
 * with digest conflict, exact source/kind/status filters, case-insensitive
 * keyword over Title/Summary/RawMarkdown, occurred_at DESC NULLS LAST
 * ordering, and the begin/finish push-attempt protocol.
 */
import { MemoryWorkbenchError } from './types.js';
import type { MemoryItemQueryFilter, MemoryPushAttempt, MemoryWorkbenchItem } from './types.js';
import type { MemoryWorkbenchStore } from './ports.js';

function clone(item: MemoryWorkbenchItem): MemoryWorkbenchItem {
  return {
    ...item,
    links: item.links.map((link) => ({ ...link })),
    latestPush: item.latestPush ? { ...item.latestPush } : null
  };
}

function matches(item: MemoryWorkbenchItem, filter: MemoryItemQueryFilter): boolean {
  if (filter.source !== '' && item.source !== filter.source) return false;
  if (filter.kind !== '' && item.kind !== filter.kind) return false;
  if (filter.pluginStatus !== '' && item.pluginStatus !== filter.pluginStatus) return false;
  const keyword = filter.keyword.trim().toLowerCase();
  if (keyword !== '') {
    const haystack = `${item.title}\n${item.summary}\n${item.rawMarkdown}`.toLowerCase();
    if (!haystack.includes(keyword)) return false;
  }
  if (filter.from && (!item.occurredAt || item.occurredAt < filter.from)) return false;
  if (filter.to && (!item.occurredAt || item.occurredAt > filter.to)) return false;
  return true;
}

export class InMemoryMemoryWorkbenchStore implements MemoryWorkbenchStore {
  private readonly items = new Map<string, MemoryWorkbenchItem>();
  private readonly attempts = new Map<string, MemoryPushAttempt>();

  private key(tenantId: string, userId: string, itemId: string): string {
    return `${tenantId}/${userId}/${itemId}`;
  }

  async put(
    tenantId: string,
    userId: string,
    items: MemoryWorkbenchItem[]
  ): Promise<MemoryWorkbenchItem[]> {
    const result: MemoryWorkbenchItem[] = [];
    const staged: { key: string; item: MemoryWorkbenchItem }[] = [];
    for (const item of items) {
      const key = this.key(tenantId, userId, item.id);
      const existing = this.items.get(key);
      if (existing) {
        if (existing.contentDigest !== item.contentDigest) {
          throw new MemoryWorkbenchError(
            'memory_workbench_conflict',
            'Memory content or synchronization revision conflicts.'
          );
        }
        result.push(clone(existing));
        continue;
      }
      const stored = clone(item);
      stored.revision = 1;
      stored.updatedAt = new Date();
      staged.push({ key, item: stored });
      result.push(clone(stored));
    }
    // Legacy single-transaction semantics: stage everything, commit at once.
    for (const { key, item } of staged) {
      this.items.set(key, item);
    }
    return result;
  }

  async get(tenantId: string, userId: string, id: string): Promise<MemoryWorkbenchItem> {
    const item = this.items.get(this.key(tenantId, userId, id));
    if (!item) {
      throw new MemoryWorkbenchError(
        'memory_workbench_item_not_found',
        'Memory item was not found.'
      );
    }
    return clone(item);
  }

  async list(
    tenantId: string,
    userId: string,
    filter: MemoryItemQueryFilter
  ): Promise<MemoryWorkbenchItem[]> {
    const prefix = `${tenantId}/${userId}/`;
    const result: MemoryWorkbenchItem[] = [];
    for (const [key, item] of this.items) {
      if (key.startsWith(prefix) && matches(item, filter)) {
        result.push(clone(item));
      }
    }
    result.sort((a, b) => {
      if (a.occurredAt === null && b.occurredAt === null) return a.id < b.id ? -1 : 1;
      if (a.occurredAt === null) return 1;
      if (b.occurredAt === null) return -1;
      const delta = b.occurredAt.getTime() - a.occurredAt.getTime();
      return delta !== 0 ? delta : a.id < b.id ? -1 : 1;
    });
    return result;
  }

  async beginPush(
    tenantId: string,
    userId: string,
    attempt: MemoryPushAttempt
  ): Promise<{ attempt: MemoryPushAttempt; invoke: boolean }> {
    const itemKey = this.key(tenantId, userId, attempt.itemId);
    const item = this.items.get(itemKey);
    if (!item) {
      throw new MemoryWorkbenchError(
        'memory_workbench_item_not_found',
        'Memory item was not found.'
      );
    }
    const attemptKey = `${itemKey}/${attempt.pluginId}`;
    const existing = this.attempts.get(attemptKey);
    if (existing) {
      return { attempt: { ...existing }, invoke: false };
    }
    const stored = { ...attempt };
    this.attempts.set(attemptKey, stored);
    item.pluginStatus = 'pending';
    item.latestPush = { ...attempt };
    item.revision += 1;
    item.updatedAt = attempt.startedAt;
    return { attempt: { ...attempt }, invoke: true };
  }

  async finishPush(tenantId: string, userId: string, attempt: MemoryPushAttempt): Promise<void> {
    const itemKey = this.key(tenantId, userId, attempt.itemId);
    const item = this.items.get(itemKey);
    if (!item) {
      throw new MemoryWorkbenchError(
        'memory_workbench_item_not_found',
        'Memory item was not found.'
      );
    }
    const attemptKey = `${itemKey}/${attempt.pluginId}`;
    const existing = this.attempts.get(attemptKey);
    // Legacy UPDATE ... AND status='pending': a settled attempt conflicts.
    if (!existing || existing.status !== 'pending' || existing.id !== attempt.id) {
      throw new MemoryWorkbenchError(
        'memory_workbench_conflict',
        'Memory content or synchronization revision conflicts.'
      );
    }
    this.attempts.set(attemptKey, { ...attempt });
    item.pluginStatus = attempt.status;
    item.latestPush = { ...attempt };
    item.revision += 1;
    item.updatedAt = new Date();
  }
}
