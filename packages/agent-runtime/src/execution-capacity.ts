/** Shared by every execution lane of one authority on this process. Replica
 * allocations remain explicit; this is not a claim of a cluster-wide CPU cap. */
export class ExecutionCapacity {
  private active = 0;
  private readonly waiters: Array<() => void> = [];
  constructor(public limit: number) {}
  tryAcquire(): (() => void) | null {
    if (this.active >= this.limit || this.waiters.length) return null;
    return this.reserve();
  }
  private reserve(): () => void {
    this.active++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.active--;
        if (this.active < this.limit) this.waiters.shift()?.();
      }
    };
  }
  /** Resume admitted work without polling or exceeding the shared lane limit. */
  acquire(signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted();
    const immediate = this.tryAcquire();
    if (immediate) return Promise.resolve(immediate);
    return new Promise((resolve, reject) => {
      const ready = () => {
        signal.removeEventListener('abort', abort);
        resolve(this.reserve());
      };
      const abort = () => {
        const index = this.waiters.indexOf(ready);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(signal.reason);
      };
      this.waiters.push(ready);
      signal.addEventListener('abort', abort, { once: true });
    });
  }
  get inFlight(): number {
    return this.active;
  }
}
export class ExecutionCapacityExceededError extends Error {
  constructor() {
    super('execution_capacity_exceeded');
  }
}
const capacities = new Map<string, ExecutionCapacity>();
export function executionCapacity(authority: string, limit: number): ExecutionCapacity {
  const existing = capacities.get(authority);
  if (existing) {
    existing.limit = Math.min(existing.limit, Math.max(1, limit));
    return existing;
  }
  if (capacities.size >= 128) throw new Error('execution_authority_capacity_exceeded');
  const capacity = new ExecutionCapacity(Math.max(1, limit));
  capacities.set(authority, capacity);
  return capacity;
}
