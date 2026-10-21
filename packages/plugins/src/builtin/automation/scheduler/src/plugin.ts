import { Service, type Context, type Plugin } from '@keeco/cordis';
import type { Pool } from 'pg';
import { AutomationDispatcher, type AutomationExecutionPort } from './dispatcher.js';
import { PgAutomationStore, type AutomationStore } from './store.js';
import type { AutomationActor, TaskCommand } from './types.js';

export interface AutomationPluginOptions {
  pool?: Pool;
  store?: AutomationStore;
  execution: AutomationExecutionPort;
  tickMs?: number;
  batchSize?: number;
  /** An application worker can drive bounded passes in its own dispatch loop. */
  autoPoll?: boolean;
  now?: () => Date;
  onError?: (error: unknown) => void;
}
declare module '@keeco/cordis' {
  interface Context {
    automation: AutomationHost;
  }
}

/** Borrows the root's pool; bootstrap must drain this service before ending it. */
export class AutomationHost extends Service {
  private readonly store: AutomationStore;
  private readonly dispatcher: AutomationDispatcher;
  private readonly execution: AutomationExecutionPort;
  private readonly operations = new Set<Promise<unknown>>();
  private closing = false;
  private closePromise: Promise<void> | null = null;
  released = false;

  constructor(ctx: Context, options: AutomationPluginOptions) {
    super(ctx, 'automation');
    if (Boolean(options.pool) === Boolean(options.store))
      throw new Error('Automation requires exactly one storage authority');
    this.store = options.store ?? new PgAutomationStore(options.pool!, options.now);
    this.execution = options.execution;
    this.dispatcher = new AutomationDispatcher(
      this.store,
      options.execution,
      options.batchSize === undefined ? {} : { batchSize: options.batchSize }
    );
  }
  private enter<T>(call: () => Promise<T>): Promise<T> {
    if (this.closing) return Promise.reject(new Error('Automation service is closed'));
    const operation = Promise.resolve().then(call);
    this.operations.add(operation);
    void operation.finally(() => this.operations.delete(operation)).catch(() => {});
    return operation;
  }
  /**
   * B08: propagate a pause/delete to this task's in-flight admitted
   * occurrences. Each native Run is canceled through the execution authority
   * (a port without a cancel hook is an honest no-op — the occurrence stays
   * recoverable, never a fake "stopped"), and only a durably recorded stop
   * settles the occurrence, without stealing a live worker's lease. Never
   * throws: the pause/delete is already committed, and one occurrence's
   * propagation failure must not fail it.
   */
  private async cancelInFlight(
    actor: AutomationActor,
    taskId: string,
    reason: string
  ): Promise<number> {
    try {
      let canceled = 0;
      for (const run of await this.store.inFlight(actor, taskId)) {
        try {
          if (!this.execution.cancel) continue;
          const outcome = await this.execution.cancel(run);
          // 'missing' → no native Run to cancel; 'terminal' → it finished on
          // its own; both stay untouched and converge through the normal loop.
          if (outcome === 'missing' || outcome === 'terminal') continue;
          await this.store.settleCanceling(run.id, reason);
          canceled += 1;
        } catch {
          /* This occurrence keeps its status and converges on its own. */
        }
      }
      return canceled;
    } catch {
      return 0;
    }
  }
  list(actor: AutomationActor, limit?: number, includePaused?: boolean) {
    return this.enter(() => this.store.list(actor, limit, includePaused));
  }
  get(actor: AutomationActor, taskId: string) {
    return this.enter(() => this.store.get(actor, taskId));
  }
  findWrite(actor: AutomationActor, key: string) {
    return this.enter(() => this.store.findWrite(actor, key));
  }
  write(actor: AutomationActor, input: TaskCommand, taskId?: string) {
    return this.enter(async () => {
      const task = await this.store.write(actor, input, taskId);
      // B08: disabling a task (pause, or an exhausted one-shot) also stops its
      // admitted in-flight occurrences; pending unclaimed work was already
      // skipped inside the write transaction.
      if (taskId && !task.enabled) await this.cancelInFlight(actor, taskId, 'task_paused');
      return task;
    });
  }
  setEnabled(actor: AutomationActor, taskId: string, enabled: boolean) {
    return this.write(actor, { enabled, patchFields: ['enabled'] }, taskId);
  }
  delete(actor: AutomationActor, taskId: string) {
    return this.enter(async () => {
      await this.store.delete(actor, taskId);
      return this.cancelInFlight(actor, taskId, 'task_deleted');
    });
  }
  listRuns(actor: AutomationActor, taskId?: string, limit?: number) {
    return this.enter(() => this.store.listRuns(actor, taskId, limit));
  }
  runOnce() {
    return this.enter(() => this.dispatcher.runOnce());
  }
  close(): Promise<void> {
    this.closing = true;
    const dispatcherClosed = this.dispatcher.close();
    this.closePromise ??= (async () => {
      // Settled requests (including refusals) no longer own database work.
      await Promise.allSettled([...this.operations, dispatcherClosed]);
      this.released = true;
    })();
    return this.closePromise;
  }
}

export function createAutomationPlugin(options: AutomationPluginOptions): Plugin.Object {
  const tickMs = options.tickMs ?? 2000;
  if (!Number.isInteger(tickMs) || tickMs < 10 || tickMs > 60_000)
    throw new Error('Invalid automation poll interval');
  return {
    name: 'keeco-automation',
    apply(ctx) {
      const service = new AutomationHost(ctx, options);
      ctx.effect(() => {
        const timer =
          options.autoPoll === false
            ? null
            : setInterval(() => {
                void service
                  .runOnce()
                  .catch((error) => {
                    options.onError?.(error);
                  })
                  .catch(() => {});
              }, tickMs);
        timer?.unref();
        return async () => {
          if (timer) clearInterval(timer);
          await service.close();
        };
      }, 'keeco-automation-work');
    }
  };
}
