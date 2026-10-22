import { z } from 'zod';
import {
  ConnectorInvokeError,
  type ConnectorAdapter,
  type ConnectorInvokeContext
} from '@keeco/connections';
import { systemCalendarEvent } from '@keeco/contracts';
import { createGoogleCalendarApi, googleCredential, type GoogleCalendarApi } from './google-api.js';

const reference = z.string().min(1).max(1024);
const timestamp = z
  .object({ date: z.iso.date().optional(), dateTime: z.iso.datetime({ offset: true }).optional() })
  .refine((value) => !!value.date !== !!value.dateTime);
const rawEvent = z.object({
  id: reference,
  status: z.enum(['confirmed', 'tentative', 'cancelled']),
  summary: z.string().optional(),
  description: z.string().optional(),
  location: z.string().optional(),
  start: timestamp.optional(),
  end: timestamp.optional(),
  hangoutLink: z.string().optional(),
  conferenceData: z
    .object({
      entryPoints: z
        .array(z.object({ entryPointType: z.string(), uri: z.string().optional() }))
        .optional()
    })
    .optional()
});
const readable = ['reader', 'writer', 'owner', 'writerWithoutPrivateAccess'];
export function createGoogleCalendarConnector(
  api: GoogleCalendarApi = createGoogleCalendarApi()
): ConnectorAdapter {
  async function pages(
    path: string,
    query: URLSearchParams,
    credential: z.infer<typeof googleCredential>,
    context: ConnectorInvokeContext,
    consume: (page: Record<string, unknown>) => void
  ) {
    let cursor = '';
    const seen = new Set<string>();
    for (let page = 0; page < 100; page++) {
      await context.authority?.revalidate();
      if (cursor) query.set('pageToken', cursor);
      const raw = await api.request(`${path}?${query}`, credential.accessToken, context.signal);
      consume(raw);
      const next = z
        .object({ nextPageToken: z.string().min(1).max(4096).optional() })
        .parse(raw).nextPageToken;
      if (!next) {
        await context.authority?.revalidate();
        return;
      }
      if (seen.has(next)) throw new Error('Google 日历分页重复');
      seen.add(next);
      cursor = next;
    }
    throw new Error('Google 日历分页超过限制');
  }
  return {
    id: 'google-calendar',
    title: 'Google 日历',
    operations: [
      { id: 'list-calendars', title: '读取日历列表', effect: 'none', timeoutMs: 60_000 },
      { id: 'read-events', title: '读取日程', effect: 'none', timeoutMs: 60_000 }
    ],
    async connect(input) {
      const credential = googleCredential.parse(input);
      const verified = await api.identity(credential.accessToken);
      if (verified.subject !== credential.subject)
        throw new ConnectorInvokeError('google_identity_mismatch', 'Google 账号与授权结果不一致');
      return { ...credential, ...verified };
    },
    accountLabel: (value) => googleCredential.parse(value).label,
    async updateCredential(value, input) {
      const previous = googleCredential.parse(value),
        next = googleCredential.parse(input);
      const verified = await api.identity(next.accessToken);
      if (
        previous.clientId !== next.clientId ||
        previous.subject !== next.subject ||
        verified.subject !== previous.subject
      )
        throw new ConnectorInvokeError('google_identity_mismatch', '请使用原 Google 账号重新授权');
      return { ...next, ...verified };
    },
    async refresh(value) {
      const previous = googleCredential.parse(value);
      if (previous.refreshExpiresAt !== null && previous.refreshExpiresAt <= api.now())
        return { kind: 'expired' };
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
          cause.code === 'google_reauthorization_required'
        )
          return { kind: 'expired' };
        throw cause;
      }
    },
    async invoke(operation, value, input, context) {
      const credential = googleCredential.parse(value);
      if (credential.expiresAt <= api.now() + 30_000)
        throw new ConnectorInvokeError('google_token_expired', 'Google 授权已过期', true, true);
      if (operation === 'list-calendars') {
        z.object({}).strict().parse(input);
        const calendars: { id: string; title: string }[] = [];
        await pages(
          'users/me/calendarList',
          new URLSearchParams({
            maxResults: '250',
            minAccessRole: 'reader',
            showHidden: 'true',
            showDeleted: 'false'
          }),
          credential,
          context,
          (raw) => {
            const page = z
              .object({
                kind: z.literal('calendar#calendarList'),
                items: z
                  .array(
                    z.object({
                      id: reference,
                      summary: z.string().optional(),
                      summaryOverride: z.string().optional(),
                      accessRole: z.string(),
                      deleted: z.boolean().optional()
                    })
                  )
                  .default([])
              })
              .parse(raw);
            for (const item of page.items)
              if (!item.deleted && readable.includes(item.accessRole))
                calendars.push({
                  id: item.id,
                  title: (item.summaryOverride || item.summary || 'Google 日历').slice(0, 500)
                });
            if (calendars.length > 1000) throw new Error('Google 日历数量超过限制');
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
      await pages(
        `calendars/${encodeURIComponent(request.calendarId)}/events`,
        new URLSearchParams({
          maxResults: '250',
          singleEvents: 'true',
          showDeleted: 'true',
          timeMin: request.from,
          timeMax: request.to,
          timeZone: 'UTC'
        }),
        credential,
        context,
        (raw) => {
          const page = z
            .object({
              kind: z.literal('calendar#events'),
              accessRole: z.string(),
              items: z.array(rawEvent).default([])
            })
            .parse(raw);
          if (!readable.includes(page.accessRole)) throw new Error('Google 日历读取权限不足');
          for (const item of page.items) {
            if (ids.has(item.id)) throw new Error('Google 日历返回重复实例');
            ids.add(item.id);
            if (ids.size > 5000) throw new Error('日程数量超过同步限制');
            // Cancelled resources may only carry their ID. Do not invent title or occurrence time.
            if (item.status === 'cancelled') {
              cancelledIds.push(item.id);
              continue;
            }
            if (!item.start || !item.end || !!item.start.date !== !!item.end.date)
              throw new Error('Google 日程时间无效');
            const links =
              item.conferenceData?.entryPoints
                ?.filter((entry) => entry.entryPointType === 'video')
                .map((entry) => entry.uri) ?? [];
            events.push(
              systemCalendarEvent.parse({
                externalId: item.id,
                title: (item.summary?.trim() || '日程').slice(0, 500),
                text: [item.hangoutLink, ...links, item.location, item.description]
                  .filter(Boolean)
                  .join('\n')
                  .slice(0, 4000),
                startsAt: item.start.date
                  ? `${item.start.date}T00:00:00.000Z`
                  : new Date(item.start.dateTime!).toISOString(),
                endsAt: item.end.date
                  ? `${item.end.date}T00:00:00.000Z`
                  : new Date(item.end.dateTime!).toISOString(),
                ...(item.start.date
                  ? { calendarDates: { start: item.start.date, end: item.end.date } }
                  : {}),
                allDay: !!item.start.date,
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
