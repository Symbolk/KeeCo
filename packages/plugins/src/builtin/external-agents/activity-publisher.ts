import type { ExternalAgentActivity } from '@keeco/contracts';
import type { ExternalAgentStore, StoredExternalActivity } from './store.js';

/** Coalesce complete snapshots, then persist before publishing. One owner per invocation. */
export class ActivityPublisher {
  private pending = new Map<string, ExternalAgentActivity>();
  private writes = Promise.resolve();
  private failure: unknown;
  private timer: ReturnType<typeof setInterval>;
  constructor(
    private readonly store: ExternalAgentStore,
    private readonly sessionId: string,
    private readonly callId: string,
    private readonly present?: (saved: StoredExternalActivity) => Promise<void>,
    onFailure?: (error: unknown) => void
  ) {
    this.timer = setInterval(() => {
      void this.flush().catch((error) => onFailure?.(error));
    }, 80);
    this.timer.unref();
  }
  push(values: ExternalAgentActivity[]) {
    for (const value of values) if (value.kind !== 'input') this.pending.set(value.itemRef, value);
  }
  flush(): Promise<void> {
    if (this.failure) return Promise.reject(this.failure);
    if (!this.pending.size) return this.writes;
    const values = [...this.pending.values()];
    this.pending.clear();
    this.writes = this.writes
      .then(async () => {
        for (const value of values) await this.presentSaved(value);
      })
      .catch((error) => {
        this.failure = error;
        throw error;
      });
    return this.writes;
  }
  private async presentSaved(value: ExternalAgentActivity) {
    const saved = await this.store.saveActivity(this.sessionId, this.callId, value);
    await this.present?.(saved);
  }
  async close() {
    clearInterval(this.timer);
    await this.flush();
  }
}
