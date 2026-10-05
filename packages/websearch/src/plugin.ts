import { Service, type Context, type Plugin } from '@keeco/cordis';
import { WebSearchService, type WebSearchOptions } from './service.js';
declare module '@keeco/cordis' {
  interface Context {
    websearch: WebSearchHost;
  }
}
export class WebSearchHost extends Service {
  readonly service: WebSearchService;
  constructor(ctx: Context, options: WebSearchOptions) {
    super(ctx, 'websearch');
    this.service = new WebSearchService(options);
  }
}
export function createWebSearchPlugin(options: WebSearchOptions): Plugin.Object {
  return {
    name: 'keeco-websearch',
    apply(ctx) {
      const host = new WebSearchHost(ctx, options);
      ctx.effect(() => {
        const timer = setInterval(() => {
          void host.service.flushNotifications().catch(() => undefined);
        }, 10000);
        timer.unref();
        return () => {
          clearInterval(timer);
          return host.service.close();
        };
      });
    }
  };
}
