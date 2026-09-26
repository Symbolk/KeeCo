import { Service, type Context, type Plugin } from 'cordis';
import { DEFAULT_RUN_BUDGET } from '@keeco/agent-runtime';
import { QuotaGuard, type RateWindowFactory } from '@keeco/quota';
import {
  NonModelUsageMetering,
  ResilientUsageStore,
  UsageMeter,
  UsageOutboxFlusher,
  type NonModelUsageLedger,
  type UsageOutboxStore,
  type UsagePricingResolver,
  type UsageStore
} from '@keeco/usage';

export interface BudgetPluginOptions {
  windows: RateWindowFactory;
  /** No durable ledger means metering is unavailable, never a fake zero balance. */
  usage: { store: UsageStore & NonModelUsageLedger; outbox: UsageOutboxStore } | null;
  pricing?: UsagePricingResolver | null;
  onError?: (message: string) => void;
}

declare module 'cordis' {
  interface Context {
    budget: BudgetHost;
  }
}

/** Execution bounds, atomic rate admission and durable usage share one plugin owner.
 * Financial reservations/hard spending caps are not implemented by these authorities.
 */
export class BudgetHost extends Service {
  readonly defaultRunBudget = Object.freeze({ ...DEFAULT_RUN_BUDGET });
  readonly quota: QuotaGuard;
  readonly ledger: ResilientUsageStore | null;
  readonly meter: UsageMeter | null;
  readonly nonModel: NonModelUsageMetering | null;
  readonly flusher: UsageOutboxFlusher | null;
  private readonly pending = new Set<Promise<unknown>>();
  private closing = false;
  private closePromise: Promise<void> | null = null;
  released = false;

  constructor(ctx: Context, options: BudgetPluginOptions) {
    super(ctx, 'budget');
    const enter = <T>(work: () => Promise<T>) => this.enter(work);
    this.quota = new QuotaGuard({
      forTenant: (tenantId) => ({
        consume: (...args) => enter(() => options.windows.forTenant(tenantId).consume(...args))
      })
    });
    this.ledger = options.usage
      ? new ResilientUsageStore(options.usage.store, options.usage.outbox)
      : null;
    this.meter = this.ledger
      ? new (class extends UsageMeter {
          override record(...args: Parameters<UsageMeter['record']>) {
            return enter(() => super.record(...args));
          }
        })(this.ledger, options.pricing ?? null)
      : null;
    // Replay to the primary ledger: flushing back through the resilient store
    // could mark a failed/re-enqueued write delivered without a primary receipt.
    this.flusher = options.usage
      ? new UsageOutboxFlusher(options.usage.outbox, options.usage.store, {
          onError: options.onError
        })
      : null;
    this.nonModel = options.usage
      ? new NonModelUsageMetering(options.usage.store, { onError: options.onError, admit: enter })
      : null;
  }

  start(): void {
    if (this.closing) throw new Error('Budget plugin is closed');
    this.flusher?.start();
    this.nonModel?.start();
  }

  close(): Promise<void> {
    this.closing = true;
    this.flusher?.stop();
    this.nonModel?.flusher.stop();
    this.closePromise ??= (async () => {
      await Promise.allSettled([...this.pending]);
      const results = await Promise.allSettled([this.flusher?.close(), this.nonModel?.close()]);
      const failures = results.filter((r) => r.status === 'rejected');
      if (failures.length)
        throw new AggregateError(
          failures.map((r) => r.reason),
          'Budget cleanup failed'
        );
      this.released = true;
    })();
    return this.closePromise;
  }

  private enter<T>(work: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('Budget plugin is closed'));
    const task = Promise.resolve().then(work);
    this.pending.add(task);
    void task.finally(() => this.pending.delete(task)).catch(() => {});
    return task;
  }
}

export function createBudgetPlugin(options: BudgetPluginOptions): Plugin.Object {
  return {
    name: 'keeco-budget',
    apply(ctx) {
      const host = new BudgetHost(ctx, options);
      ctx.effect(() => () => host.close(), 'budget-metering');
      host.start();
    }
  };
}
