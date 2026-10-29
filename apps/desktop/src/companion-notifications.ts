import {
  companionNotificationBatchSchema,
  type CompanionNotificationBatch,
  type CompanionNotificationReceipt
} from '@keeco/contracts';
import type { NativeAgendaNotification } from './agenda-notifications.js';

/** OS presentation only. Eligibility and durable delivery receipts belong to the backend. */
export class CompanionSystemNotifications {
  private accountId: string | null = null;
  private heartbeat = 0;
  private disposed = false;
  private readonly entries = new Map<
    string,
    {
      native: NativeAgendaNotification;
      state: 'waiting' | 'shown' | 'failed';
      at: number;
    }
  >();
  constructor(
    private readonly options: {
      supported(): boolean;
      legacyQuiet?(): boolean;
      consumeLegacyQuiet?(): Promise<void>;
      policyChanged?(quiet: boolean): void;
      create(options: { title: string; body: string }): NativeAgendaNotification;
      open(route: string): void;
      now?: () => number;
    }
  ) {}
  private now() {
    return this.options.now?.() ?? performance.now();
  }
  clear() {
    for (const entry of this.entries.values()) {
      try {
        entry.native.close();
      } catch {
        /* OS error detail stays in the host. */
      }
    }
    this.entries.clear();
    this.accountId = null;
  }
  expire() {
    if (this.now() - this.heartbeat > 60_000) this.clear();
  }
  dispose() {
    this.disposed = true;
    this.clear();
  }
  async sync(value: CompanionNotificationBatch): Promise<CompanionNotificationReceipt> {
    const batch = companionNotificationBatchSchema.parse(value);
    this.expire();
    this.heartbeat = this.now();
    if (this.disposed) {
      this.clear();
      return { supported: false, shown: [], failed: [] };
    }
    if (this.options.legacyQuiet?.()) {
      this.clear();
      this.options.policyChanged?.(true);
      if (batch.accountId && batch.policy?.paused && this.options.consumeLegacyQuiet) {
        // Account persistence is acknowledged before removing the old host preference.
        await this.options.consumeLegacyQuiet();
      } else {
        return { supported: this.options.supported(), legacyQuiet: true, shown: [], failed: [] };
      }
    }
    // Missing account policy cannot resume notifications after backend disconnect/upgrade.
    const quiet = !batch.accountId || batch.policy?.quiet !== false;
    this.options.policyChanged?.(quiet);
    if (quiet || !this.options.supported()) {
      this.clear();
      return { supported: this.options.supported(), shown: [], failed: [] };
    }
    if (batch.accountId !== this.accountId) this.clear();
    this.accountId = batch.accountId;
    const desired = new Set(batch.notifications.map((item) => item.id));
    for (const [id, entry] of this.entries)
      if (!desired.has(id)) {
        this.entries.delete(id);
        try {
          entry.native.close();
        } catch {
          /* No native payload leaves the host. */
        }
      }
    for (const item of batch.notifications) {
      let entry = this.entries.get(item.id);
      if (entry && entry.state !== 'shown' && this.now() - entry.at >= 300_000) {
        this.entries.delete(item.id);
        try {
          entry.native.close();
        } catch {
          /* Retry remains bounded. */
        }
        entry = undefined;
      }
      if (entry || !item.announce) continue;
      const current = {
        native: { on() {}, show() {}, close() {} } as NativeAgendaNotification,
        state: 'waiting' as 'waiting' | 'shown' | 'failed',
        at: this.now()
      };
      this.entries.set(item.id, current);
      const valid = () =>
        !this.disposed &&
        this.accountId === batch.accountId &&
        this.entries.get(item.id) === current;
      try {
        const native = this.options.create({ title: '考拉', body: '有新的结果或待处理事项' });
        current.native = native;
        native.on('show', () => {
          if (valid()) current.state = 'shown';
        });
        native.on('failed', () => {
          if (valid()) current.state = 'failed';
        });
        native.on('click', () => {
          this.expire();
          if (valid())
            this.options.open(
              `/session/${item.sessionId}?${
                item.questionId
                  ? `highlightItem=${encodeURIComponent('question:' + item.questionId)}`
                  : 'panel=goals'
              }`
            );
        });
        native.show();
      } catch {
        current.state = 'failed';
      }
    }
    return {
      supported: true,
      shown: [...this.entries].filter(([, entry]) => entry.state === 'shown').map(([id]) => id),
      failed: [...this.entries]
        .filter(
          ([, entry]) =>
            entry.state === 'failed' ||
            (entry.state === 'waiting' && this.now() - entry.at >= 15_000)
        )
        .map(([id]) => id)
    };
  }
}
