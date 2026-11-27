import type { AgendaReminderBatch, AgendaReminderReceipt } from '@keeco/contracts';

export interface NativeAgendaNotification {
  on(event: 'show' | 'failed' | 'click', listener: () => void): unknown;
  show(): void;
  close(): void;
}
const entityId = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const digest = /^[a-f0-9]{64}$/;
export function parseAgendaReminderBatch(value: unknown): AgendaReminderBatch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const input = value as Record<string, unknown>;
  if (Object.keys(input).some((key) => !['accountId', 'reminders'].includes(key))) return null;
  if (
    input.accountId !== null &&
    (typeof input.accountId !== 'string' || !entityId.test(input.accountId))
  )
    return null;
  if (
    !Array.isArray(input.reminders) ||
    input.reminders.length > 32 ||
    (input.accountId === null && input.reminders.length)
  )
    return null;
  const seen = new Set<string>();
  for (const item of input.reminders) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    if (
      Object.keys(item).some(
        (key) => !['eventId', 'revision', 'title', 'startsAt', 'announce'].includes(key)
      )
    )
      return null;
    if (
      typeof item.eventId !== 'string' ||
      !entityId.test(item.eventId) ||
      seen.has(item.eventId) ||
      typeof item.revision !== 'string' ||
      !digest.test(item.revision) ||
      typeof item.title !== 'string' ||
      !item.title.trim() ||
      item.title.length > 500 ||
      (item.startsAt !== null &&
        (typeof item.startsAt !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}T.*Z$/.test(item.startsAt) ||
          !Number.isFinite(Date.parse(item.startsAt)))) ||
      typeof item.announce !== 'boolean'
    )
      return null;
    seen.add(item.eventId);
  }
  return input as unknown as AgendaReminderBatch;
}

/** OS adapter only. The Cordis plugin owns eligibility, revisions and durable receipts. */
export class AgendaNotifications {
  private accountId: string | null = null;
  private heartbeat = 0;
  private closed = false;
  private entries = new Map<
    string,
    {
      revision: string;
      notification: NativeAgendaNotification;
      state: 'waiting' | 'shown' | 'failed';
      attemptedAt: number;
    }
  >();
  constructor(
    private readonly options: {
      supported: () => boolean;
      create: (options: { title: string; body: string }) => NativeAgendaNotification;
      open: (eventId: string) => void;
      now?: () => number;
    }
  ) {}
  private now() {
    return this.options.now?.() ?? performance.now();
  }
  private remove(id: string) {
    const entry = this.entries.get(id);
    this.entries.delete(id);
    try {
      entry?.notification.close();
    } catch {
      /* No native error detail leaves the host. */
    }
  }
  clear() {
    for (const id of this.entries.keys()) this.remove(id);
    this.accountId = null;
  }
  nextExpiryDelayMs(): number | null {
    if (this.closed || this.entries.size === 0) return null;
    return Math.max(0, 60_000 - (this.now() - this.heartbeat));
  }
  expire() {
    if (this.now() - this.heartbeat > 60_000) this.clear();
  }
  sync(input: AgendaReminderBatch): AgendaReminderReceipt {
    if (this.closed) return { supported: false, shown: [], failed: [] };
    this.expire();
    this.heartbeat = this.now();
    if (!this.options.supported()) {
      this.clear();
      return { supported: false, shown: [], failed: [] };
    }
    if (this.accountId !== input.accountId) this.clear();
    this.accountId = input.accountId;
    const desired = new Map(input.reminders.map((item) => [item.eventId, item]));
    for (const [id, entry] of this.entries) {
      if (desired.get(id)?.revision !== entry.revision) this.remove(id);
    }
    for (const item of input.reminders) {
      let existing = this.entries.get(item.eventId);
      // Unsupported/blocked notifications are not retried every heartbeat.
      if (existing && existing.state !== 'shown' && this.now() - existing.attemptedAt >= 300_000) {
        this.remove(item.eventId);
        existing = undefined;
      }
      if (existing || !item.announce) continue;
      const title =
        [...item.title]
          .map((char) => (char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127 ? ' ' : char))
          .join('')
          .trim() || '会议提醒';
      const body = item.startsAt
        ? new Date(item.startsAt).toLocaleTimeString('zh-CN', {
            hour: '2-digit',
            minute: '2-digit'
          }) + ' · 查看会议'
        : '查看会议';
      try {
        const notification = this.options.create({ title, body });
        const entry = {
          revision: item.revision,
          notification,
          state: 'waiting' as 'waiting' | 'shown' | 'failed',
          attemptedAt: this.now()
        };
        this.entries.set(item.eventId, entry);
        const current = () =>
          !this.closed &&
          this.accountId === input.accountId &&
          this.entries.get(item.eventId) === entry;
        notification.on('show', () => {
          if (current()) entry.state = 'shown';
        });
        notification.on('failed', () => {
          if (current()) entry.state = 'failed';
        });
        notification.on('click', () => {
          this.expire();
          if (current()) this.options.open(item.eventId);
        });
        notification.show();
      } catch {
        // Keep a failed receipt in memory for bounded retry, without leaking OS errors.
        const existing = this.entries.get(item.eventId);
        if (existing) existing.state = 'failed';
        else
          this.entries.set(item.eventId, {
            revision: item.revision,
            notification: { on() {}, show() {}, close() {} },
            state: 'failed',
            attemptedAt: this.now()
          });
      }
    }
    return {
      supported: true,
      shown: [...this.entries]
        .filter(([, entry]) => entry.state === 'shown')
        .map(([eventId, entry]) => ({ eventId, revision: entry.revision })),
      failed: [...this.entries]
        .filter(
          ([, entry]) =>
            entry.state === 'failed' ||
            (entry.state === 'waiting' && this.now() - entry.attemptedAt >= 15_000)
        )
        .map(([eventId, entry]) => ({ eventId, revision: entry.revision }))
    };
  }
  dispose() {
    this.closed = true;
    this.clear();
  }
}
