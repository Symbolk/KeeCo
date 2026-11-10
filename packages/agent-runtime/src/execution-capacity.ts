/** Shared by every execution lane of one authority on this process. Replica
 * allocations remain explicit; this is not a claim of a cluster-wide CPU cap. */
export class ExecutionCapacity {
  private active = 0;
  constructor(public limit: number) {}
  tryAcquire(): (() => void) | null {
    if (this.active >= this.limit) return null;
    this.active++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.active--;
      }
    };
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
