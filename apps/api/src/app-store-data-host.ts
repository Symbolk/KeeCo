import type { Plugin } from '@keeco/cordis';
import type { mountLocalDataChat } from './local-data-chat.js';

type DataService = Awaited<ReturnType<typeof mountLocalDataChat>>;
interface DataApplicationHost {
  readonly service: DataService;
  readonly active: boolean;
  onDispose(callback: () => void): () => void;
  assertLive(): void;
  probe(): ReturnType<DataService['probe']>;
}
declare module '@keeco/cordis' {
  interface Context {
    dataApplicationHost: DataApplicationHost;
  }
}

/** The root owns the data service; this Cordis scope owns its live application
 * exposure. Disposal removes admission without deleting content or old pins. */
export function createDataApplicationHost(service: DataService): Plugin.Object {
  return {
    name: 'keeco-data-chat',
    provide: ['dataApplicationHost'],
    async apply(ctx) {
      await service.probe();
      let active = true;
      const listeners = new Set<() => void>();
      const dispose = () => {
        active = false;
        for (const listener of listeners) listener();
        listeners.clear();
      };
      ctx.effect(() => {
        const unsubscribe = service.onDispose(dispose);
        return () => {
          unsubscribe();
          dispose();
        };
      });
      ctx.provide('dataApplicationHost', {
        service,
        get active() {
          return active;
        },
        onDispose(callback) {
          if (!active) {
            callback();
            return () => {};
          }
          listeners.add(callback);
          return () => {
            listeners.delete(callback);
          };
        },
        assertLive() {
          if (!active) throw new Error('data_host_unavailable');
          service.assertLive();
        },
        async probe() {
          if (!active) throw new Error('data_host_unavailable');
          const result = await service.probe();
          if (!active) throw new Error('data_host_unavailable');
          return result;
        }
      });
    }
  };
}
