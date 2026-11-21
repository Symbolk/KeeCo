import type { Plugin } from '@keeco/cordis';
export interface DataPluginService {
  assertLive(): void;
  probe(): Promise<{ version: string; abi: string; incarnation: string }>;
  onDispose(callback: () => void): () => void;
}

export interface DataPluginHost {
  readonly service: DataPluginService;
  readonly active: boolean;
  onDispose(callback: () => void): () => void;
  assertLive(): void;
  probe(): ReturnType<DataPluginService['probe']>;
}

/** The root owns the data service; this Cordis scope owns its live plugin
 * exposure. Disposal removes admission without deleting content or old pins. */
export function createDataPluginHost(service: DataPluginService): Plugin.Object {
  return {
    name: 'keeco-data-chat',
    provide: ['dataPluginHost'],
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
      const host: DataPluginHost = {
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
      };
      ctx.provide('dataPluginHost', host);
    }
  };
}
