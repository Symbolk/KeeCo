import type { SessionEvent } from './session.js';

/** Absolute cursor with only the resident working set. No sparse array proportional
 * to lifetime event count, and no partial result masquerades as canonical history. */
export class ResidentEventLog {
  [index: number]: SessionEvent;
  private readonly entries = new Map<number, SessionEvent>();
  length = 0;
  constructor(events: readonly SessionEvent[] = [], count = events.length) {
    this.length = count;
    for (const event of events) this.entries.set(event.seq, event);
    return new Proxy(this, {
      get(target, key, receiver) {
        if (typeof key === 'string' && /^(0|[1-9][0-9]*)$/.test(key))
          return target.entries.get(Number(key));
        return Reflect.get(target, key, receiver);
      }
    });
  }
  push(event: SessionEvent): void {
    if (event.seq !== this.length) throw new Error('resident_log_cursor_mismatch');
    this.entries.set(this.length++, event);
  }
  at(index: number): SessionEvent | undefined {
    return this.entries.get(index < 0 ? this.length + index : index);
  }
  slice(from = 0, to = this.length): SessionEvent[] {
    const result: SessionEvent[] = [];
    for (let seq = from; seq < Math.min(to, this.length); seq++) {
      const event = this.entries.get(seq);
      if (!event) throw new Error('session_history_requires_persistence');
      result.push(event);
    }
    return result;
  }
  resident(): SessionEvent[] {
    return [...this.entries.values()].sort((a, b) => a.seq - b.seq);
  }
  retain(seqs: ReadonlySet<number>, before: number): void {
    for (const seq of this.entries.keys())
      if (seq < before && !seqs.has(seq)) this.entries.delete(seq);
  }
  [Symbol.iterator](): Iterator<SessionEvent> {
    return this.slice()[Symbol.iterator]();
  }
}
