import type { Context, Plugin } from '@keeco/cordis';
import { UserTerminalService, type UserTerminalOptions } from './service.js';
export * from './service.js';
export const USER_TERMINAL_VERSION = '0.1.0';
declare module '@keeco/cordis' {
  interface Context {
    userTerminals: UserTerminalService;
  }
}
export function createUserTerminalPlugin(options: UserTerminalOptions): Plugin.Object {
  return {
    name: 'keeco-user-terminal',
    provide: ['userTerminals'],
    async apply(ctx: Context) {
      const service = new UserTerminalService(options);
      await service.initialize();
      ctx.effect(() => () => service.dispose());
      ctx.provide('userTerminals', service);
    }
  };
}
