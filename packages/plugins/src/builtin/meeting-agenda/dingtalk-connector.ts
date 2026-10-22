import { z } from 'zod';
import { ConnectorInvokeError, type ConnectorAdapter } from '@keeco/connections';
import { systemCalendarEvent } from '@keeco/contracts';
import {
  createDingTalkCalendarApi,
  dingtalkCredential,
  dingtalkReference,
  type DingTalkCalendarApi
} from './dingtalk-api.js';

const reference = z.string().min(1).max(1024);
function readableCalendars(raw: unknown) {
  const { response } = z
    .object({
      response: z.object({
        calendars: z
          .array(
            z.object({
              id: dingtalkReference,
              summary: z.string().max(500),
              type: z.string(),
              privilege: z.string()
            })
          )
          .max(128)
      })
    })
    .parse(raw);
  const ids = new Set<string>(),
    rawIds = new Set<string>();
  return response.calendars.flatMap((calendar) => {
    // Keep the documented primary alias so existing sources and sessions retain their IDs.
    const id = calendar.type === 'primary' ? 'primary' : calendar.id;
    if (ids.has(id) || rawIds.has(calendar.id)) throw new Error('钉钉日历标识重复');
    ids.add(id);
    rawIds.add(calendar.id);
    if (
      !['primary', 'shared', 'subscribed'].includes(calendar.type) ||
      !['reader', 'writer', 'owner', 'VIEW_DETAIL'].includes(calendar.privilege)
    )
      return [];
    return [{ id, title: calendar.summary.trim() || '钉钉日历' }];
  });
}
const timestamp = z.object({
  date: z.iso.date().optional(),
  dateTime: z.iso.datetime({ offset: true }).optional(),
  timeZone: z.string().optional()
});
const event = z.object({
  id: reference.optional(),
  seriesMasterId: z.string().max(1024).optional(),
  originStart: z.object({ dateTime: z.iso.datetime({ offset: true }) }).optional(),
  summary: z.string().optional(),
  description: z.string().optional(),
  start: timestamp.optional(),
  end: timestamp.optional(),
  isAllDay: z.boolean().optional(),
  status: z.enum(['confirmed', 'cancelled']),
  onlineMeetingInfo: z.object({ url: z.string().optional() }).optional(),
  location: z.object({ displayName: z.string().optional() }).optional()
});
/** Protocol tuple, not a KeeCo entity ID: stable even when a virtual occurrence gets a new event ID. */
function externalReference(value: z.infer<typeof event>) {
  if (value.seriesMasterId) {
    if (!value.originStart) throw new Error('钉钉循环日程缺少原始实例时间');
    return JSON.stringify([
      'occurrence',
      value.seriesMasterId,
      new Date(value.originStart.dateTime).toISOString()
    ]);
  }
  if (!value.id) throw new Error('钉钉日程缺少标识');
  return JSON.stringify(['event', value.id]);
}
export function createDingTalkCalendarConnector(
  api: DingTalkCalendarApi = createDingTalkCalendarApi()
): ConnectorAdapter {
  return {
    id: 'dingtalk-calendar',
    title: '钉钉日历',
    operations: [
      { id: 'list-calendars', title: '读取日历列表', effect: 'none', timeoutMs: 60_000 },
      { id: 'read-events', title: '读取日程', effect: 'none', timeoutMs: 60_000 }
    ],
    async connect(input) {
      const value = dingtalkCredential.parse(input),
        verified = await api.identity(value.accessToken);
      if (verified.subject !== value.subject || verified.unionId !== value.unionId)
        throw new ConnectorInvokeError('dingtalk_identity_mismatch', '钉钉账号与授权结果不一致');
      await api.probe(value.accessToken);
      return { ...value, ...verified };
    },
    accountLabel: (value) => dingtalkCredential.parse(value).label,
    async updateCredential(value, input) {
      const previous = dingtalkCredential.parse(value),
        next = dingtalkCredential.parse(input);
      const verified = await api.identity(next.accessToken);
      if (
        previous.clientId !== next.clientId ||
        previous.subject !== next.subject ||
        previous.unionId !== next.unionId ||
        verified.subject !== previous.subject ||
        verified.unionId !== previous.unionId
      )
        throw new ConnectorInvokeError('dingtalk_identity_mismatch', '请使用原钉钉账号重新授权');
      await api.probe(next.accessToken);
      return { ...next, ...verified };
    },
    async refresh(value) {
      const previous = dingtalkCredential.parse(value);
      try {
        const next = await api.token(
          previous,
          { grant_type: 'refresh_token', refresh_token: previous.refreshToken },
          previous
        );
        if (next.subject !== previous.subject || next.unionId !== previous.unionId)
          return { kind: 'expired' };
        return { kind: 'refreshed', credential: next };
      } catch (cause) {
        if (cause instanceof ConnectorInvokeError && cause.code === 'dingtalk_token_expired')
          return { kind: 'expired' };
        throw cause;
      }
    },
    async invoke(operation, value, input, context) {
      const credential = dingtalkCredential.parse(value);
      if (credential.expiresAt <= api.now() + 30_000)
        throw new ConnectorInvokeError('dingtalk_token_expired', '钉钉授权已过期', true, true);
      await context.authority?.revalidate();
      if (operation === 'list-calendars') {
        z.object({}).strict().parse(input);
        const calendars = readableCalendars(
          await api.calendars(credential.accessToken, credential.unionId, context.signal)
        );
        await context.authority?.revalidate();
        return { calendars };
      }
      if (operation !== 'read-events') throw new Error('日历操作无效');
      const request = z
        .object({ calendarId: dingtalkReference, from: z.iso.datetime(), to: z.iso.datetime() })
        .strict()
        .refine(
          (item) =>
            Date.parse(item.to) > Date.parse(item.from) &&
            Date.parse(item.to) - Date.parse(item.from) <= 31 * 86400000
        )
        .parse(input);
      const calendars = readableCalendars(
        await api.calendars(credential.accessToken, credential.unionId, context.signal)
      );
      await context.authority?.revalidate();
      if (!calendars.some((calendar) => calendar.id === request.calendarId))
        throw new ConnectorInvokeError(
          'dingtalk_calendar_unavailable',
          '钉钉日历已移除或没有详情读取权限'
        );
      const query = new URLSearchParams({
        timeMin: request.from,
        timeMax: request.to,
        maxResults: '100',
        maxAttendees: '1'
      });
      const events: z.infer<typeof systemCalendarEvent>[] = [],
        cancelledIds: string[] = [];
      const cursors = new Set<string>(),
        ids = new Set<string>();
      for (let page = 0; page < 100; page++) {
        await context.authority?.revalidate();
        const result = z
          .object({ events: z.array(event), nextToken: z.string().max(4096).nullish() })
          .parse(
            await api.events(
              credential.accessToken,
              credential.unionId,
              request.calendarId,
              query,
              context.signal
            )
          );
        for (const item of result.events) {
          const externalId = externalReference(item);
          if (ids.has(externalId)) throw new Error('钉钉日历返回重复实例');
          ids.add(externalId);
          if (ids.size > 5000) throw new Error('日程数量超过同步限制');
          if (item.status === 'cancelled') {
            cancelledIds.push(externalId);
            continue;
          }
          const { start, end } = item;
          if (
            !start ||
            !end ||
            (item.isAllDay ? !start.date || !end.date : !start.dateTime || !end.dateTime)
          )
            throw new Error('钉钉日程时间无效');
          events.push(
            systemCalendarEvent.parse({
              externalId,
              title: (item.summary?.trim() || '日程').slice(0, 500),
              text: [item.onlineMeetingInfo?.url, item.location?.displayName, item.description]
                .filter(Boolean)
                .join('\n')
                .slice(0, 4000),
              startsAt: item.isAllDay
                ? `${start.date}T00:00:00.000Z`
                : new Date(start.dateTime!).toISOString(),
              endsAt: item.isAllDay
                ? `${end.date}T00:00:00.000Z`
                : new Date(end.dateTime!).toISOString(),
              allDay: !!item.isAllDay,
              ...(item.isAllDay ? { calendarDates: { start: start.date, end: end.date } } : {}),
              status: 'scheduled',
              revisionAt: new Date(api.now()).toISOString()
            })
          );
        }
        if (!result.nextToken) {
          await context.authority?.revalidate();
          return { events, cancelledIds };
        }
        if (cursors.has(result.nextToken)) throw new Error('钉钉日历分页重复');
        cursors.add(result.nextToken);
        query.set('nextToken', result.nextToken);
      }
      throw new Error('钉钉日历分页超过限制');
    }
  };
}
