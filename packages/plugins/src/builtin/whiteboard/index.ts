import type { Plugin } from '@keeco/cordis';
import { WhiteboardService } from './service.js';
import type { WhiteboardStore } from './store.js';
export * from './model.js';
export * from './service.js';
export * from './store.js';
export * from './tools.js';
declare module '@keeco/cordis' {
  interface Context {
    whiteboard: WhiteboardService;
  }
}
export function createWhiteboardPlugin(store: WhiteboardStore): Plugin.Object {
  return {
    name: 'keeco-whiteboard',
    provide: ['whiteboard'],
    apply(ctx) {
      const service = new WhiteboardService(store);
      ctx.provide('whiteboard', service);
      ctx.effect(() => () => service.dispose());
    }
  };
}
