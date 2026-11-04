import type { Plugin } from '@keeco/cordis';
import type { mountLocalDataChat } from './local-data-chat.js';

type DataService = Awaited<ReturnType<typeof mountLocalDataChat>>;
interface DataApplicationHost {
  readonly service: DataService;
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
      ctx.effect(() => () => {
        active = false;
      });
      ctx.provide('dataApplicationHost', {
        service,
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
