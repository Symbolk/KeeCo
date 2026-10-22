import { z } from 'zod';
import {
  ConnectorInvokeError,
  type ConnectorAdapter,
  type ConnectorInvokeContext
} from '@keeco/connections';
import { systemCalendarEvent } from '@keeco/contracts';
import {
  createOutlookCalendarApi,
  outlookCredential,
  type OutlookCalendarApi
} from './outlook-api.js';

const graph = 'https://graph.microsoft.com/v1.0/';
const reference = z
  .string()
  .min(1)
  .max(1024)
  .refine((value) => value !== '.' && value !== '..');
const timestamp = z.object({ dateTime: z.iso.datetime({ local: true }), timeZone: z.string() });
const rawEvent = z.object({
  id: reference,
  isCancelled: z.boolean(),
  subject: z.string().nullable().optional(),
  type: z.enum(['singleInstance', 'occurrence', 'exception', 'seriesMaster']).optional(),
  start: timestamp.optional(),
  end: timestamp.optional(),
  isAllDay: z.boolean().optional(),
  originalStartTimeZone: z.string().optional(),
  changeKey: z.string().optional(),
  body: z.object({ contentType: z.string(), content: z.string() }).optional(),
  bodyPreview: z.string().optional(),
  location: z.object({ displayName: z.string().nullable().optional() }).optional(),
  onlineMeeting: z.object({ joinUrl: z.string().optional() }).nullable().optional(),
  onlineMeetingUrl: z.string().nullable().optional()
});
function utc(value: z.infer<typeof timestamp>) {
  if (value.timeZone !== 'UTC') throw new Error('Outlook 返回了未确认的时区');
  return new Date(
    value.dateTime.endsWith('Z') ? value.dateTime : `${value.dateTime}Z`
  ).toISOString();
}
export function createOutlookCalendarConnector(
  api: OutlookCalendarApi = createOutlookCalendarApi()
): ConnectorAdapter {
  async function pages(
    path: string,
    query: URLSearchParams,
    credential: z.infer<typeof outlookCredential>,
    context: ConnectorInvokeContext,
    consume: (page: Record<string, unknown>) => Promise<void>
  ) {
    const first = new URL(`${graph}${path}?${query}`);
    let url = first;
    const seen = new Set<string>();
    for (let page = 0; page < 100; page++) {
      // Follow the opaque nextLink verbatim, but never forward credentials to another origin,
      // mailbox, calendar or operation. All subsequent requests retain the Prefer headers.
      if (
        url.origin !== first.origin ||
        url.pathname !== first.pathname ||
        url.username ||
        url.password ||
        url.hash ||
        [...url.searchParams.keys()].some(
          (key) => !query.has(key) && !['$skip', '$skiptoken'].includes(key)
        ) ||
        [...query].some(
          ([key, value]) =>
            url.searchParams.has(key) &&
            (url.searchParams.getAll(key).length !== 1 || url.searchParams.get(key) !== value)
        )
      )
        throw new Error('Outlook 日历分页地址无效');
      if (seen.has(url.href)) throw new Error('Outlook 日历分页重复');
      seen.add(url.href);
      await context.authority?.revalidate();
      const raw = await api.request(url.href, credential.accessToken, context.signal);
      await consume(raw);
      const next = z
        .object({ '@odata.nextLink': z.string().min(1).max(8192).optional() })
        .parse(raw)['@odata.nextLink'];
      if (!next) {
        await context.authority?.revalidate();
        return;
      }
      url = new URL(next);
    }
    throw new Error('Outlook 日历分页超过限制');
  }
  return {
    id: 'outlook-calendar',
    title: 'Outlook 日历',
    operations: [
      { id: 'list-calendars', title: '读取日历列表', effect: 'none', timeoutMs: 60_000 },
      { id: 'read-events', title: '读取日程', effect: 'none', timeoutMs: 60_000 }
    ],
    async connect(input) {
      const credential = outlookCredential.parse(input);
      const verified = await api.identity(credential.accessToken);
      if (verified.subject !== credential.subject)
        throw new ConnectorInvokeError(
          'outlook_identity_mismatch',
          'Microsoft 账号与授权结果不一致'
        );
      return { ...credential, ...verified };
    },
    accountLabel: (value) => outlookCredential.parse(value).label,
    async updateCredential(value, input) {
      const previous = outlookCredential.parse(value),
        next = outlookCredential.parse(input);
      const verified = await api.identity(next.accessToken);
      if (
        previous.clientId !== next.clientId ||
        previous.subject !== next.subject ||
        verified.subject !== previous.subject
      )
        throw new ConnectorInvokeError(
          'outlook_identity_mismatch',
          '请使用原 Microsoft 账号重新授权'
        );
      return { ...next, ...verified };
    },
    async refresh(value) {
      const previous = outlookCredential.parse(value);
      try {
        const next = await api.token(
          previous,
          { grant_type: 'refresh_token', refresh_token: previous.refreshToken },
          previous
        );
        if (next.subject !== previous.subject) return { kind: 'expired' };
        return { kind: 'refreshed', credential: next };
      } catch (cause) {
        if (
          cause instanceof ConnectorInvokeError &&
          cause.code === 'outlook_reauthorization_required'
        )
          return { kind: 'expired' };
        throw cause;
      }
    },
    async invoke(operation, value, input, context) {
      const credential = outlookCredential.parse(value);
      if (credential.expiresAt <= api.now() + 30_000)
        throw new ConnectorInvokeError('outlook_token_expired', 'Outlook 授权已过期', true, true);
      if (operation === 'list-calendars') {
        z.object({}).strict().parse(input);
        const calendars: { id: string; title: string }[] = [];
        await pages(
          'me/calendars',
          new URLSearchParams({ $top: '250', $select: 'id,name,canViewPrivateItems' }),
          credential,
          context,
          async (raw) => {
            const page = z
              .object({
                value: z.array(
                  z.object({
                    id: reference,
                    name: z.string(),
                    canViewPrivateItems: z.boolean().optional()
                  })
                )
              })
              .parse(raw);
            for (const item of page.value)
              calendars.push({ id: item.id, title: (item.name || 'Outlook 日历').slice(0, 500) });
            if (calendars.length > 1000) throw new Error('Outlook 日历数量超过限制');
          }
        );
        return { calendars };
      }
      if (operation !== 'read-events') throw new Error('日历操作无效');
      const request = z
        .object({ calendarId: reference, from: z.iso.datetime(), to: z.iso.datetime() })
        .strict()
        .refine(
          (item) =>
            Date.parse(item.to) > Date.parse(item.from) &&
            Date.parse(item.to) - Date.parse(item.from) <= 31 * 86400000
        )
        .parse(input);
      const events: z.infer<typeof systemCalendarEvent>[] = [],
        cancelledIds: string[] = [];
      const ids = new Set<string>();
      const path = `me/calendars/${encodeURIComponent(request.calendarId)}`;
      await pages(
        `${path}/calendarView`,
        new URLSearchParams({ startDateTime: request.from, endDateTime: request.to, $top: '250' }),
        credential,
        context,
        async (raw) => {
          const page = z.object({ value: z.array(rawEvent) }).parse(raw);
          for (const item of page.value) {
            if (ids.has(item.id)) throw new Error('Outlook 日历返回重复实例');
            ids.add(item.id);
            if (ids.size > 5000) throw new Error('日程数量超过同步限制');
            if (item.isCancelled) {
              cancelledIds.push(item.id);
              continue;
            }
            if (item.type === 'seriesMaster' || !item.start || !item.end)
              throw new Error('Outlook 日程实例无效');
            const startsAt = utc(item.start),
              endsAt = utc(item.end);
            let calendarDates: { start: string; end: string } | undefined;
            if (item.isAllDay) {
              // UTC conversion can move an all-day date into the previous day. Ask Graph to
              // render this occurrence in its original zone, including Windows zone names.
              const zone = item.originalStartTimeZone;
              if (!zone || !item.changeKey) throw new Error('Outlook 全天日程缺少时区或版本');
              await context.authority?.revalidate();
              const detail = rawEvent.parse(
                await api.request(
                  `${graph}${path}/events/${encodeURIComponent(item.id)}`,
                  credential.accessToken,
                  context.signal,
                  zone
                )
              );
              if (
                detail.id !== item.id ||
                detail.changeKey !== item.changeKey ||
                !detail.isAllDay ||
                detail.isCancelled ||
                !detail.start ||
                !detail.end ||
                detail.start.timeZone !== zone ||
                detail.end.timeZone !== zone ||
                !/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0+)?Z?$/.test(detail.start.dateTime) ||
                !/^\d{4}-\d{2}-\d{2}T00:00:00(?:\.0+)?Z?$/.test(detail.end.dateTime)
              )
                throw new Error('Outlook 全天日程已变化，请重新同步');
              calendarDates = {
                start: detail.start.dateTime.slice(0, 10),
                end: detail.end.dateTime.slice(0, 10)
              };
            }
            events.push(
              systemCalendarEvent.parse({
                externalId: item.id,
                title: (item.subject?.trim() || '日程').slice(0, 500),
                text: [
                  item.onlineMeeting?.joinUrl,
                  item.onlineMeetingUrl,
                  item.location?.displayName,
                  item.body?.contentType.toLowerCase() === 'text'
                    ? item.body.content
                    : item.bodyPreview
                ]
                  .filter(Boolean)
                  .join('\n')
                  .slice(0, 4000),
                startsAt,
                endsAt,
                allDay: !!item.isAllDay,
                ...(calendarDates ? { calendarDates } : {}),
                status: 'scheduled',
                revisionAt: new Date(api.now()).toISOString()
              })
            );
          }
        }
      );
      return { events, cancelledIds };
    }
  };
}
