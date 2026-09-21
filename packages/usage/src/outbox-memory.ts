import type { UsageEventInput } from './types.js';
import type { UsageOutboxEntry, UsageOutboxStore } from './outbox.js';

/**
 * Process-local outbox: single-node development and tests. Loses queued
 * events on restart — the PG store is the durable acceptance boundary.
 */
export class InMemoryUsageOutboxStore implements UsageOutboxStore {
  private seq = 0;
  private readonly entries = new Map<string, UsageOutboxEntry>();

  async enqueue(event: UsageEventInput, now: string): Promise<void> {
    this.seq += 1;
    const id = `outbox_${this.seq}`;
    this.entries.set(id, {
      id,
      event,
      attempts: 0,
      lastError: null,
      nextAttemptAt: now,
      createdAt: now
    });
  }

  async claimDue(limit: number, now: string, leaseMs: number): Promise<UsageOutboxEntry[]> {
    const due = [...this.entries.values()]
      .filter((entry) => entry.nextAttemptAt <= now)
      .sort((a, b) => a.id.localeCompare(b.id))
      .slice(0, limit);
    const leaseUntil = new Date(Date.parse(now) + leaseMs).toISOString();
    for (const entry of due) {
      // Claim = push the visibility deadline out, matching the PG lease.
      this.entries.set(entry.id, { ...entry, nextAttemptAt: leaseUntil });
    }
    return due;
  }

  async markDelivered(id: string): Promise<void> {
    this.entries.delete(id);
  }

  async markFailed(
    id: string,
    attempts: number,
    error: string,
    nextAttemptAt: string
  ): Promise<void> {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.set(id, { ...entry, attempts, lastError: error, nextAttemptAt });
  }

  async pendingCount(): Promise<number> {
    return this.entries.size;
  }
}
