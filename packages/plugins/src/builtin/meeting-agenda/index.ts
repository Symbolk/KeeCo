import { startAgendaReminderPump, type AgendaReminderPort } from './reminder-pump.js';
import type { Context, Plugin } from '@keeco/cordis';
import { createAgendaService, type AgendaService, type AgendaServiceOptions } from './service.js';
export * from './calendar-cli-driver.js';
export * from './tencent-cli-driver.js';
export * from './tencent-cli-auth.js';
export * from './caldav-auth.js';
export * from './caldav-api.js';
export * from './caldav-connector.js';
export * from './feishu-auth.js';
export * from './feishu-api.js';
export * from './feishu-connector.js';
export * from './feishu-callback.js';
export * from './service.js';
export * from './store.js';
export * from './links.js';
export * from './meeting-port.js';
export { createSqliteAgendaStore } from './sqlite.js';
export { createPgAgendaStore } from './pg.js';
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
  }
): Plugin.Object {
  return {
    name: 'keeco-meeting-agenda',
    provide: ['meetingAgenda'],
    inject: [],
    apply(ctx: Context) {
      const feishu = options.feishu;
      const tencentMeeting = options.tencentMeeting;
      const tencentCli = options.tencentCli;
      const service = createAgendaService({
        ...options,
        ...(feishu ? { feishu } : {}),
        ...(tencentMeeting ? { tencentMeeting } : {}),
        ...(tencentCli ? { tencentCli } : {})
      });
      ctx.effect(() => {
        let stopped = false;
        let flight: Promise<void> | undefined;
        const tick = () => {
          if (
            stopped ||
            flight ||
            (!feishu && !tencentMeeting && !tencentCli) ||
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
          await flight;
          await reminders?.dispose();
        };
      });
      ctx.provide('meetingAgenda', service);
    }
  };
}

export * from './reminder-pump.js';
export * from './tools.js';
