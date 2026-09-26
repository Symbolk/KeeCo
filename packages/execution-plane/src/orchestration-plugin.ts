import { Service, type Context, type Plugin } from 'cordis';
import { CollaborationService, type CollaborationServiceOptions } from '@keeco/collaboration';
import './agent-run-plugin.js';

declare module 'cordis' {
  interface Context {
    orchestration: OrchestrationHost;
  }
}

/** Admission and draining only. Plans, branches, receipts and recovery stay in Collaboration. */
export class OrchestrationHost extends Service {
  readonly service: CollaborationService;
  private readonly pending = new Set<Promise<unknown>>();
  private readonly subscriptions = new Set<() => void>();
  private closing = false;
  private closePromise: Promise<void> | null = null;
  released = false;

  constructor(ctx: Context, options: CollaborationServiceOptions) {
    super(ctx, 'orchestration');
    const service = new CollaborationService(options);
    // Bind to the domain instance so an admitted operation can finish its internal
    // calls after admission closes. Cached route references still use this gate.
    const methods = new Map<PropertyKey, unknown>();
    this.service = new Proxy(service, {
      get: (target, key, receiver) => {
        if (key === 'subscribeEvents') {
          return (...args: Parameters<CollaborationService['subscribeEvents']>) => {
            if (this.closing) throw new Error('Orchestration plugin is closed');
            const unsubscribe = target.subscribeEvents(...args);
            let active = true;
            const dispose = () => {
              if (!active) return;
              unsubscribe();
              active = false;
              this.subscriptions.delete(dispose);
            };
            this.subscriptions.add(dispose);
            return dispose;
          };
        }
        const value: unknown = Reflect.get(target, key, receiver);
        if (typeof value !== 'function' || key === 'constructor') return value;
        if (!methods.has(key)) {
          methods.set(key, (...args: unknown[]) => {
            if (this.closing) return Promise.reject(new Error('Orchestration plugin is closed'));
            const task = Promise.resolve().then(() => Reflect.apply(value, target, args));
            this.pending.add(task);
            void task.finally(() => this.pending.delete(task)).catch(() => {});
            return task;
          });
        }
        return methods.get(key);
      }
    });
  }

  close(): Promise<void> {
    this.closing = true;
    this.closePromise ??= (async () => {
      await Promise.allSettled([...this.pending]);
      for (const unsubscribe of this.subscriptions) unsubscribe();
      this.released = true;
    })();
    return this.closePromise;
  }
}

export function createOrchestrationPlugin(
  options: Omit<CollaborationServiceOptions, 'runs'>
): Plugin.Object {
  return {
    name: 'keeco-orchestration',
    inject: ['agentRuns'],
    apply(ctx) {
      const host = new OrchestrationHost(ctx, { ...options, runs: ctx.agentRuns.runs });
      ctx.effect(() => () => host.close(), 'orchestration-operations');
    }
  };
}
