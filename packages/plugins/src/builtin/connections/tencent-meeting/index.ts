import type { Context, Plugin } from '@keeco/cordis';
import {
  createTencentCliAuth,
  type TencentCliAuth,
  type TencentCliAuthOptions
} from './tencent-cli-auth.js';
import { createVaultTencentCliDriver } from './vault-driver.js';
import { createCaldavAuth, type CaldavAuthOptions } from './caldav-auth.js';
import { createCaldavConnector } from './caldav-connector.js';
export * from './tencent-cli-auth.js';
export * from './tencent-cli-driver.js';
export * from './vault-driver.js';
export * from './caldav-auth.js';
export * from './caldav-api.js';
export * from './caldav-connector.js';
export type TencentCliCalendarPort = Pick<
  TencentCliAuth,
  'status' | 'calendars' | 'read' | 'assertConnection'
>;
export type TencentCaldavPort = Pick<
  ReturnType<typeof createCaldavAuth>,
  'status' | 'calendars' | 'read' | 'assertConnection'
>;
export interface TencentMeetingConnection {
  cli: TencentCliAuth;
  calendar: ReturnType<typeof createCaldavAuth>;
}
declare module '@keeco/cordis' {
  interface Context {
    tencentMeetingConnection: TencentMeetingConnection;
  }
}
export function createTencentMeetingConnectionPlugin(options: {
  root: string;
  actor: TencentCliAuthOptions['actor'];
  driver?: TencentCliAuthOptions['driver'];
  calendarApi?: CaldavAuthOptions['api'];
}): Plugin.Object {
  return {
    name: 'keeco-connector-tencent-meeting',
    inject: ['connections', 'credentials'],
    provide: ['tencentMeetingConnection'],
    apply(ctx: Context) {
      const shared = { actor: options.actor, store: ctx.credentials, connections: ctx.connections };
      const cli = createTencentCliAuth({
        ...shared,
        driver: options.driver ?? createVaultTencentCliDriver(options.root, shared)
      });
      const calendar = createCaldavAuth(
        { ...shared, ...(options.calendarApi ? { api: options.calendarApi } : {}) },
        'tencent-meeting'
      );
      ctx.connections.register(cli.adapter);
      ctx.connections.register(createCaldavConnector('tencent-meeting', options.calendarApi));
      ctx.effect(() => async () => {
        calendar.dispose();
        await cli.dispose();
      });
      ctx.provide('tencentMeetingConnection', { cli, calendar });
    }
  };
}
