import type { Context, Plugin } from '@keeco/cordis';
import {
  createMeetingService,
  type MeetingService,
  type MeetingServiceOptions
} from './service.js';
export * from './service.js';
export * from './store.js';
export { createSqliteMeetingStore } from './sqlite.js';
export { createPgMeetingStore } from './pg.js';

declare module '@keeco/cordis' {
  interface Context {
    meeting: MeetingService;
  }
}
export const MEETING_PLUGIN_VERSION = '0.1.0';
export function createMeetingPlugin(options: MeetingServiceOptions): Plugin.Object {
  return {
    name: 'keeco-meeting',
    provide: ['meeting'],
    async apply(ctx: Context) {
      const service = await createMeetingService(options);
      ctx.effect(() => () => service.dispose());
      ctx.provide('meeting', service);
    }
  };
}
