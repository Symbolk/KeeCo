import { z } from 'zod';
import { systemCalendarEvent } from '@keeco/contracts';
import { ConnectorInvokeError, type ConnectorAdapter } from '@keeco/connections';
import { createFeishuApi, feishuCredential, type FeishuApi } from './feishu-api.js';

/** Registered with KeeCo's shared account/credential authority by the agenda plugin. */
export function createFeishuCalendarConnector(
  api: FeishuApi = createFeishuApi()
): ConnectorAdapter {
  return {
    id: 'feishu-calendar',
    title: '飞书日历',
    operations: [
      { id: 'list-calendars', title: '读取日历列表', effect: 'none', timeoutMs: 60_000 },
      { id: 'read-events', title: '读取日程', effect: 'none', timeoutMs: 30_000 }
    ],
    async connect(input) {
      const credential = feishuCredential.parse(input);
      const verified = await api.identity(credential.accessToken);
      if (verified.subject !== credential.subject || verified.tenant !== credential.tenant)
        throw new Error('飞书账号与授权结果不一致');
      return { ...credential, ...verified };
    },
    accountLabel: (credential) => feishuCredential.parse(credential).label,
    async updateCredential(value, input) {
      const previous = feishuCredential.parse(value);
      const next = feishuCredential.parse(input);
      const verified = await api.identity(next.accessToken);
      if (
        next.clientId !== previous.clientId ||
        next.subject !== previous.subject ||
        next.tenant !== previous.tenant ||
        verified.subject !== previous.subject ||
        verified.tenant !== previous.tenant
      )
        throw new ConnectorInvokeError('feishu_identity_mismatch', '请使用原飞书账号重新授权');
      return { ...next, ...verified };
    },
    async refresh(value) {
      const previous = feishuCredential.parse(value);
      if (previous.refreshExpiresAt <= api.now()) return { kind: 'expired' };
      // A refresh token rotates once. An uncertain exchange must require fresh consent, not replay it.
      let next;
      try {
        next = await api.token(previous, {
          grant_type: 'refresh_token',
          refresh_token: previous.refreshToken
        });
      } catch {
        return { kind: 'expired' };
      }
      if (next.subject !== previous.subject || next.tenant !== previous.tenant)
        return { kind: 'expired' };
      return { kind: 'refreshed', credential: next };
    },
    async invoke(operation, value, input, context) {
      const credential = feishuCredential.parse(value);
      if (credential.expiresAt <= api.now() + 30_000)
        throw new ConnectorInvokeError('feishu_token_expired', '飞书授权已过期', true, true);
      if (operation === 'read-events') {
        const request = z
          .object({
            calendarId: z.string().min(1).max(1024),
            from: z.iso.datetime(),
            to: z.iso.datetime()
          })
          .strict()
          .refine(
            (item) =>
              Date.parse(item.to) > Date.parse(item.from) &&
              Date.parse(item.to) - Date.parse(item.from) <= 31 * 86400000
          )
          .parse(input);
        await context.authority?.revalidate();
        const query = new URLSearchParams({
          start_time: String(Math.floor(Date.parse(request.from) / 1000)),
          end_time: String(Math.floor(Date.parse(request.to) / 1000))
        });
        const raw = await api.request(
          `calendar/v4/calendars/${encodeURIComponent(request.calendarId)}/events/instance_view?${query}`,
          credential.accessToken,
          undefined,
          context.signal
        );
        const time = z
          .object({
            timestamp: z.string().regex(/^\d+$/).optional(),
            date: z.iso.date().optional()
          })
          .refine((item) => Boolean(item.timestamp) !== Boolean(item.date));
        const data = z
          .object({
            items: z
              .array(
                z.object({
                  event_id: z.string().min(1).max(1024),
                  summary: z.string().optional(),
                  description: z.string().optional(),
                  status: z.enum(['confirmed', 'tentative', 'cancelled']),
                  start_time: time,
                  end_time: time,
                  vchat: z.object({ meeting_url: z.string().optional() }).optional(),
                  location: z.object({ name: z.string().optional() }).optional()
                })
              )
              .max(999)
          })
          .parse(raw['data']);
        const instant = (item: z.infer<typeof time>) =>
          item.timestamp
            ? new Date(Number(item.timestamp) * 1000).toISOString()
            : `${item.date}T00:00:00.000Z`;
        const events = data.items.map((item) =>
          systemCalendarEvent.parse({
            externalId: item.event_id,
            title: (item.summary?.trim() || '日程').slice(0, 500),
            text: [item.vchat?.meeting_url, item.location?.name, item.description]
              .filter(Boolean)
              .join('\n')
              .slice(0, 4000),
            startsAt: instant(item.start_time),
            endsAt: instant(item.end_time),
            revisionAt: new Date(api.now()).toISOString(),
            allDay: !!item.start_time.date,
            status: item.status === 'cancelled' ? 'cancelled' : 'scheduled'
          })
        );
        await context.authority?.revalidate();
        return { events };
      }
      if (operation !== 'list-calendars' || Object.keys(input).length)
        throw new Error('日历操作无效');
      const calendars: { id: string; title: string }[] = [];
      const seen = new Set<string>();
      let cursor = '';
      let pages = 0;
      do {
        if (++pages > 100) throw new Error('飞书日历分页超过限制');
        await context.authority?.revalidate();
        const raw = await api.request(
          `calendar/v4/calendars?page_size=100${cursor ? `&page_token=${encodeURIComponent(cursor)}` : ''}`,
          credential.accessToken,
          undefined,
          context.signal
        );
        const data = z
          .object({
            calendar_list: z.array(
              z.object({
                calendar_id: z.string().min(1),
                summary: z.string(),
                type: z.string(),
                role: z.string()
              })
            ),
            has_more: z.boolean(),
            page_token: z.string().optional()
          })
          .parse(raw['data']);
        for (const item of data.calendar_list) {
          if (
            ['primary', 'shared', 'resource'].includes(item.type) &&
            ['reader', 'writer', 'owner'].includes(item.role)
          )
            calendars.push({ id: item.calendar_id, title: item.summary || '未命名日历' });
        }
        if (calendars.length > 1000) throw new Error('飞书日历数量超过限制');
        cursor = data.has_more ? (data.page_token ?? '') : '';
        if (data.has_more && (!cursor || seen.has(cursor))) throw new Error('飞书日历分页不完整');
        if (cursor) seen.add(cursor);
      } while (cursor);
      await context.authority?.revalidate();
      return { calendars };
    }
  };
}
