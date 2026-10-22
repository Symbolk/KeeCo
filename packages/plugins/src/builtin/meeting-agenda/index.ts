import { startAgendaReminderPump, type AgendaReminderPort } from './reminder-pump.js';
import type { Context, Plugin } from '@keeco/cordis';
import { createAgendaService, type AgendaService, type AgendaServiceOptions } from './service.js';
import { createFeishuAuth, type FeishuAuthOptions } from './feishu-auth.js';
import { createFeishuCalendarConnector } from './feishu-connector.js';
import { createGoogleAuth, type GoogleAuthOptions } from './google-auth.js';
import { createGoogleCalendarConnector } from './google-connector.js';
import { createOutlookAuth, type OutlookAuthOptions } from './outlook-auth.js';
import { createOutlookCalendarConnector } from './outlook-connector.js';
import { createDingTalkAuth, type DingTalkAuthOptions } from './dingtalk-auth.js';
import { createDingTalkCalendarConnector } from './dingtalk-connector.js';
import { createCaldavAuth, type CaldavAuthOptions } from './caldav-auth.js';
import { createCaldavConnector } from './caldav-connector.js';
export * from './caldav-auth.js';
export * from './caldav-api.js';
export * from './caldav-connector.js';
export * from './dingtalk-auth.js';
export * from './dingtalk-api.js';
export * from './dingtalk-connector.js';
export * from './outlook-auth.js';
export * from './outlook-api.js';
export * from './outlook-connector.js';
export * from './google-auth.js';
export * from './google-api.js';
export * from './google-connector.js';
export * from './feishu-auth.js';
export * from './feishu-api.js';
export * from './feishu-connector.js';
export * from './feishu-callback.js';
export * from './service.js';
export * from './store.js';
export * from './links.js';
export * from './meeting-port.js';
export { createSqliteAgendaStore } from './sqlite.js';
declare module '@keeco/cordis' {
  interface Context {
    meetingAgenda: AgendaService;
  }
}
export const MEETING_AGENDA_PLUGIN_VERSION = '0.1.0';
export function createMeetingAgendaPlugin(
  options: AgendaServiceOptions & {
    reminders?: AgendaReminderPort;
    calendarAccount?: () => Promise<string | null>;
    feishuAuth?: Omit<FeishuAuthOptions, 'connections'>;
    googleAuth?: Omit<GoogleAuthOptions, 'connections'>;
    outlookAuth?: Omit<OutlookAuthOptions, 'connections'>;
    dingtalkAuth?: Omit<DingTalkAuthOptions, 'connections'>;
    wecomAuth?: Omit<CaldavAuthOptions, 'connections'>;
    tencentMeetingAuth?: Omit<CaldavAuthOptions, 'connections'>;
  }
): Plugin.Object {
  return {
    name: 'keeco-meeting-agenda',
    provide: ['meetingAgenda'],
    inject:
      options.feishuAuth ||
      options.googleAuth ||
      options.outlookAuth ||
      options.dingtalkAuth ||
      options.wecomAuth ||
      options.tencentMeetingAuth
        ? ['connections']
        : [],
    apply(ctx: Context) {
      const feishu = options.feishuAuth
        ? createFeishuAuth({ ...options.feishuAuth, connections: ctx.connections })
        : undefined;
      if (feishu) ctx.connections.register(createFeishuCalendarConnector(options.feishuAuth?.api));
      const google = options.googleAuth
        ? createGoogleAuth({ ...options.googleAuth, connections: ctx.connections })
        : undefined;
      if (google) ctx.connections.register(createGoogleCalendarConnector(options.googleAuth?.api));
      const outlook = options.outlookAuth
        ? createOutlookAuth({ ...options.outlookAuth, connections: ctx.connections })
        : undefined;
      if (outlook)
        ctx.connections.register(createOutlookCalendarConnector(options.outlookAuth?.api));
      const dingtalk = options.dingtalkAuth
        ? createDingTalkAuth({ ...options.dingtalkAuth, connections: ctx.connections })
        : undefined;
      if (dingtalk)
        ctx.connections.register(createDingTalkCalendarConnector(options.dingtalkAuth?.api));
      const wecom = options.wecomAuth
        ? createCaldavAuth({ ...options.wecomAuth, connections: ctx.connections }, 'wecom')
        : undefined;
      if (wecom) ctx.connections.register(createCaldavConnector('wecom', options.wecomAuth?.api));
      const tencentMeeting = options.tencentMeetingAuth
        ? createCaldavAuth(
            { ...options.tencentMeetingAuth, connections: ctx.connections },
            'tencent-meeting'
          )
        : undefined;
      if (tencentMeeting)
        ctx.connections.register(
          createCaldavConnector('tencent-meeting', options.tencentMeetingAuth?.api)
        );
      const service = createAgendaService({
        ...options,
        ...(feishu ? { feishu } : {}),
        ...(google ? { google } : {}),
        ...(outlook ? { outlook } : {}),
        ...(dingtalk ? { dingtalk } : {}),
        ...(wecom ? { wecom } : {}),
        ...(tencentMeeting ? { tencentMeeting } : {})
      });
      ctx.effect(() => {
        let stopped = false;
        let flight: Promise<void> | undefined;
        const tick = () => {
          if (
            stopped ||
            flight ||
            (!options.systemCalendar &&
              !feishu &&
              !google &&
              !outlook &&
              !dingtalk &&
              !wecom &&
              !tencentMeeting) ||
            !options.calendarAccount
          )
            return;
          flight = (async () => {
            const accountId = await options.calendarAccount!();
            if (!stopped && accountId) await service.syncCalendars(accountId);
          })()
            .catch(() => {})
            .finally(() => {
              flight = undefined;
            });
        };
        const timer = setInterval(tick, 60_000);
        timer.unref();
        tick();
        const reminders = options.reminders
          ? startAgendaReminderPump(service, options.reminders)
          : undefined;
        return async () => {
          stopped = true;
          clearInterval(timer);
          service.dispose();
          feishu?.dispose();
          google?.dispose();
          outlook?.dispose();
          dingtalk?.dispose();
          wecom?.dispose();
          tencentMeeting?.dispose();
          await flight;
          await reminders?.dispose();
        };
      });
      ctx.provide('meetingAgenda', service);
    }
  };
}

export * from './reminder-pump.js';
