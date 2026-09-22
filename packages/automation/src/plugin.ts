import { Service, type Context, type Plugin } from 'cordis';
import type { Pool } from 'pg';
import { AutomationDispatcher, type AutomationExecutionPort } from './dispatcher.js';
import { PgAutomationStore } from './store.js';
import type { AutomationActor, TaskCommand } from './types.js';

export interface AutomationPluginOptions {
  pool: Pool;
  execution: AutomationExecutionPort;
  tickMs?: number;
  batchSize?: number;
  /** An application worker can drive bounded passes in its own dispatch loop. */
  autoPoll?: boolean;
  now?: () => Date;
  onError?: (error: unknown) => void;
}
declare module 'cordis' {
  interface Context {
    automation: AutomationHost;
  }
}

/** Borrows the root's pool; bootstrap must drain this service before ending it. */
export class AutomationHost extends Service {
  private readonly store: PgAutomationStore;
  private readonly dispatcher: AutomationDispatcher;
  private readonly operations = new Set<Promise<unknown>>();
  private closing = false;
  private closePromise: Promise<void> | null = null;
  released = false;

  constructor(ctx: Context, options: AutomationPluginOptions) {
    super(ctx, 'automation');
    this.store = new PgAutomationStore(options.pool, options.now);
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
    return this.enter(() => this.store.write(actor, input, taskId));
  }
  setEnabled(actor: AutomationActor, taskId: string, enabled: boolean) {
    return this.enter(() => this.store.setEnabled(actor, taskId, enabled));
  }
  delete(actor: AutomationActor, taskId: string) {
    return this.enter(() => this.store.delete(actor, taskId));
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
