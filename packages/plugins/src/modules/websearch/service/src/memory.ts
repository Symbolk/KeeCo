import type {
  AuditEvent,
  AuditPort,
  PolicyRecord,
  PolicyStore,
  PolicyTransaction,
  ProviderKind,
  ProviderRecord,
  SiemEvent
} from './types.js';
import { defaultPolicy, WebSearchError } from './types.js';

export class InMemoryPolicyStore implements PolicyStore {
  private readonly policies = new Map<string, PolicyRecord>();
  private readonly providers = new Map<ProviderKind, ProviderRecord>([
    ['duckduckgo', { kind: 'duckduckgo', endpoint: 'https://api.duckduckgo.com/', enabled: true }],
    ['bing', { kind: 'bing', endpoint: 'https://cn.bing.com/search', enabled: true }],
    ['serpapi', { kind: 'serpapi', endpoint: 'https://serpapi.com/search.json', enabled: true }]
  ]);
  private readonly locks = new Map<string, Promise<void>>();
  private readonly outbox = new Map<string, SiemEvent & { retryAt: number }>();
  private readonly tenants: Set<string>;
  constructor(
    tenantIds: readonly string[],
    private readonly now: () => number = Date.now
  ) {
    this.tenants = new Set(tenantIds);
  }
  /** Explicit first-party fixture/administration seam; not a wire endpoint or environment inventory. */
  setProvider(provider: ProviderRecord): void {
    this.providers.set(provider.kind, structuredClone(provider));
  }
  async provider(kind: ProviderKind): Promise<ProviderRecord | null> {
    return structuredClone(this.providers.get(kind) ?? null);
  }
  async read(tenantId: string): Promise<PolicyRecord> {
    if (!this.tenants.has(tenantId)) throw new WebSearchError('authentication_error');
    return structuredClone(this.policies.get(tenantId) ?? defaultPolicy(tenantId));
  }
  async transaction<T>(tenantId: string, work: (tx: PolicyTransaction) => Promise<T>): Promise<T> {
    const previous = this.locks.get(tenantId) ?? Promise.resolve();
    let unlock!: () => void;
    const current = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const tail = previous.then(() => current);
    this.locks.set(tenantId, tail);
    await previous;
    try {
      let staged = await this.read(tenantId);
      let saved = false;
      let open = true;
      const effects: Array<() => void> = [];
      try {
        const result = await work({
          tenantId,
          async read() {
            if (!open) throw new WebSearchError('unavailable');
            return structuredClone(staged);
          },
          async save(record) {
            if (!open || record.tenantId !== tenantId) throw new WebSearchError('invalid_request');
            staged = structuredClone(record);
            saved = true;
          },
          stage(commit) {
            if (!open) throw new WebSearchError('unavailable');
            effects.push(commit);
          }
        });
        // Audit adapters prepare/serialize before staging; stage contains only final synchronous publication.
        for (const effect of effects) effect();
        if (saved) this.policies.set(tenantId, staged);
        return result;
      } finally {
        open = false;
      }
    } finally {
      unlock();
      if (this.locks.get(tenantId) === tail) this.locks.delete(tenantId);
    }
  }
  async enqueue(event: SiemEvent): Promise<void> {
    if (!this.tenants.has(event.tenantId)) throw new WebSearchError('authentication_error');
    if (this.outbox.size >= 10000) throw new WebSearchError('unavailable');
    if (!this.outbox.has(event.id))
      this.outbox.set(event.id, { ...structuredClone(event), retryAt: 0 });
  }
  async pending(limit: number): Promise<SiemEvent[]> {
    return [...this.outbox.values()]
      .filter((event) => event.retryAt <= this.now())
      .slice(0, limit)
      .map(({ retryAt: _retryAt, ...event }) => structuredClone(event));
  }
  async finish(event: SiemEvent, delivered: boolean): Promise<void> {
    const row = this.outbox.get(event.id);
    if (!row || row.attempts !== event.attempts) return;
    if (delivered) this.outbox.delete(event.id);
    else
      this.outbox.set(event.id, {
        ...row,
        attempts: row.attempts + 1,
        retryAt: this.now() + Math.min(3600000, 1000 * 2 ** Math.min(row.attempts, 12))
      });
  }
}
export class InMemoryWebSearchAudit implements AuditPort {
  private readonly records: AuditEvent[] = [];
  get entries(): AuditEvent[] {
    return structuredClone(this.records);
  }
  async record(event: AuditEvent, tx?: PolicyTransaction): Promise<void> {
    const record = structuredClone(event);
    if (tx) {
      if (!tx.stage || tx.client || tx.tenantId !== event.tenantId)
        throw new WebSearchError('unavailable');
      tx.stage(() => {
        this.records.push(record);
      });
    } else this.records.push(record);
  }
}
