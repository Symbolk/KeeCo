import {
  systemCalendarReply,
  type SystemCalendarPort,
  type SystemCalendarEvent
} from '@keeco/contracts';
import { createHash } from 'node:crypto';
import type { AgendaReminderBatch, AgendaReminderReceipt } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import {
  agendaProviders,
  type AgendaEvent,
  type AgendaEvidenceKind,
  type AgendaSnapshot,
  type AgendaSource
} from '@keeco/contracts';
import { z } from 'zod';
import type { AgendaStore } from './store.js';
import { extractMeetingLinks, meetingJoinUrl } from './links.js';
import type { AgendaMeetingPort } from './meeting-port.js';
import type { FeishuAuth } from './feishu-auth.js';
import type { GoogleAuth } from './google-auth.js';
import type { OutlookAuth } from './outlook-auth.js';
import type { DingTalkAuth } from './dingtalk-auth.js';
import type { CaldavAuth } from './caldav-auth.js';
import { groupAgendaOccurrences } from './occurrences.js';
import { discoverCalendars, calendarReferenceKey } from './discovery.js';
import type { AgendaCalendarReference, AgendaBatchConnection } from '@keeco/contracts';

const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value).toISOString());
const observation = z
  .object({
    externalId: z.string().trim().min(1).max(1024),
    title: z.string().trim().min(1).max(500),
    text: z.string().max(20000).default(''),
    startsAt: instant.nullable().default(null),
    endsAt: instant.nullable().default(null),
    joinUrl: z.string().max(4096).nullable().default(null),
    status: z.enum(['scheduled', 'cancelled']).default('scheduled'),
    revisionAt: instant
  })
  .strict()
  .refine(
    (value) => !value.endsAt || (value.startsAt && value.endsAt > value.startsAt),
    '结束时间必须晚于开始时间'
  );
const newEventInput = z
  .object({
    title: z.string().trim().min(1).max(500),
    text: z.string().max(20000).default(''),
    startsAt: instant.nullable().default(null),
    endsAt: instant.nullable().default(null)
  })
  .strict();
const sourceInput = z
  .object({ provider: z.enum(agendaProviders), label: z.string().trim().min(1).max(100) })
  .strict();
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw fail(400, '日程参数无效，请检查标题和带时区的起止时间。');
  return parsed.data;
}

export interface AgendaServiceOptions {
  store: AgendaStore;
  /** Host revalidates the authoritative account on every read and mutation. */
  validateAccount: (accountId: string) => Promise<void>;
  now?: () => Date;
  meeting?: AgendaMeetingPort;
  systemCalendar?: SystemCalendarPort;
  feishu?: FeishuAuth;
  google?: GoogleAuth;
  outlook?: OutlookAuth;
  dingtalk?: DingTalkAuth;
  wecom?: CaldavAuth;
  tencentMeeting?: CaldavAuth;
}

export function createAgendaService(options: AgendaServiceOptions) {
  let closed = false;
  const now = () => (options.now?.() ?? new Date()).toISOString();
  const active = () => {
    if (closed) throw fail(503, '日程插件暂不可用。');
  };
  async function authorized<T>(accountId: string, action: () => Promise<T>) {
    active();
    await options.validateAccount(accountId);
    return options.store.coordinate(accountId, async () => {
      active();
      await options.validateAccount(accountId);
      return action();
    });
  }
  async function projectFor(accountId: string, create = false) {
    const meeting = options.meeting;
    if (!meeting) throw fail(503, '日程项目服务暂不可用。');
    let projectId = await options.store.projectId(accountId);
    if (!projectId && create) {
      projectId = await meeting.ensureProject(accountId);
      active();
      await options.store.saveProjectId(accountId, projectId);
    }
    if (projectId) await meeting.assertProject(accountId, projectId);
    return projectId;
  }
  async function sourceFor(accountId: string, sourceId: string) {
    const source = (await options.store.sources(accountId)).find((item) => item.id === sourceId);
    if (!source) throw fail(404, '日程来源不存在。');
    return source;
  }
  async function eventFor(accountId: string, eventId: string) {
    const event = (await options.store.events(accountId)).find((item) => item.id === eventId);
    if (!event) throw fail(404, '日程不存在。');
    return event;
  }
  async function joinable(accountId: string, eventId: string, requireLink = true) {
    const event = await eventFor(accountId, eventId);
    const source = await sourceFor(accountId, event.sourceId);
    if (source.providerCalendar) await assertProvider(accountId, source);
    if (!source.enabled || !['manual', 'connected'].includes(source.connection))
      throw fail(409, '日程来源已停用或失去授权。');
    if (event.calendarMissing) throw fail(409, '日程已移出同步范围或被删除，请同步后重试。');
    if (event.status === 'cancelled' || (event.endsAt && event.endsAt <= now()))
      throw fail(409, '会议已取消或结束。');
    if (requireLink && (!event.joinUrl || !meetingJoinUrl(event.joinUrl)))
      throw fail(409, '日程没有可用会议链接。');
    return event;
  }
  async function ingest(
    accountId: string,
    sourceId: string,
    body: unknown,
    evidence: AgendaEvidenceKind
  ) {
    const input = parse(observation, body);
    const candidates = extractMeetingLinks(input.text);
    const joinUrl = input.joinUrl
      ? meetingJoinUrl(input.joinUrl)
      : candidates.length === 1
        ? candidates[0]!
        : null;
    if (input.joinUrl && !joinUrl) throw fail(400, '会议链接不是支持的 HTTPS 入会地址。');
    return authorized(accountId, () =>
      writeObservation(accountId, sourceId, input, evidence, joinUrl)
    );
  }
  async function writeObservation(
    accountId: string,
    sourceId: string,
    input: z.infer<typeof observation>,
    evidence: AgendaEvidenceKind,
    joinUrl: string | null,
    calendar?: SystemCalendarEvent
  ) {
    const source = await sourceFor(accountId, sourceId);
    if (!source.enabled || (evidence !== 'manual' && source.connection !== 'connected'))
      throw fail(409, '日程来源已停用或尚未连接。');
    if (evidence === 'manual' && source.connection !== 'manual')
      throw fail(409, '自动同步来源不能写入手动记录。');
    if (input.revisionAt > now()) throw fail(400, '日程修订时间不能晚于当前时间。');
    const previous = (await options.store.events(accountId)).find(
      (item) => item.sourceId === sourceId && item.externalId === input.externalId
    );
    if (!calendar && previous && input.revisionAt <= previous.revisionAt) return previous;
    if (options.meeting) await projectFor(accountId, true);
    const event: AgendaEvent = {
      ...(previous?.nativeReminderKey && previous.status === input.status
        ? { nativeReminderKey: previous.nativeReminderKey }
        : {}),
      ...(previous?.meetingBinding ? { meetingBinding: previous.meetingBinding } : {}),
      ...(previous?.launchRequestedAt && previous.joinUrl === joinUrl
        ? { launchRequestedAt: previous.launchRequestedAt }
        : {}),
      ...(calendar
        ? {
            allDay: calendar.allDay,
            calendarMissing: false,
            ...(calendar.calendarDates ? { calendarDates: calendar.calendarDates } : {})
          }
        : {}),
      id: previous?.id ?? newEntityId(),
      sourceId,
      externalId: input.externalId,
      title: input.title,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      joinUrl,
      status: input.status,
      evidence,
      observedAt: now(),
      revisionAt: input.revisionAt,
      dismissedUntil:
        previous && previous.startsAt === input.startsAt ? previous.dismissedUntil : null
    };
    await options.store.saveEvent(accountId, event);
    return event;
  }
  const syncFlights = new Map<string, Promise<void>>();
  function providerFor(provider: string) {
    const service =
      provider === 'feishu'
        ? options.feishu
        : provider === 'google'
          ? options.google
          : provider === 'outlook'
            ? options.outlook
            : provider === 'dingtalk'
              ? options.dingtalk
              : provider === 'wecom'
                ? options.wecom
                : provider === 'tencent-meeting'
                  ? options.tencentMeeting
                  : undefined;
    if (!service) throw fail(503, '日历连接不可用');
    return service;
  }
  async function assertProvider(accountId: string, source: AgendaSource) {
    if (!source.providerCalendar) throw fail(503, '日历连接不可用');
    await providerFor(source.provider).assertConnection(
      accountId,
      source.providerCalendar.connectionId
    );
  }
  async function calendarCall(request: Parameters<SystemCalendarPort>[0]) {
    if (!options.systemCalendar) return { permission: 'unavailable' as const };
    return systemCalendarReply.parse(await options.systemCalendar(request));
  }
  async function syncCalendar(accountId: string, sourceId: string): Promise<void> {
    const key = `${accountId}:${sourceId}`;
    const existing = syncFlights.get(key);
    if (existing) return existing;
    const work = (async () => {
      const source = await authorized(accountId, async () => ({
        ...(await sourceFor(accountId, sourceId))
      }));
      if (!source.enabled || (!source.systemCalendarId && !source.providerCalendar))
        throw fail(409, '日历来源已停用');
      const from = new Date(Date.parse(now()) - 86400000).toISOString();
      const to = new Date(Date.parse(from) + 31 * 86400000).toISOString();
      try {
        const events: SystemCalendarEvent[] = [];
        const cancelledIds = new Set<string>();
        let cursor: string | undefined;
        const cursors = new Set<string>();
        if (source.providerCalendar) {
          await assertProvider(accountId, source);
          const result = await providerFor(source.provider).read(
            accountId,
            source.providerCalendar.connectionId,
            source.providerCalendar.calendarId,
            from,
            to
          );
          events.push(...result.events);
          for (const id of result.cancelledIds) {
            if (cancelledIds.has(id)) throw fail(502, '日历返回重复取消记录');
            cancelledIds.add(id);
          }
        } else
          do {
            active();
            await options.validateAccount(accountId);
            const page = await calendarCall({
              action: 'read',
              calendarId: source.systemCalendarId!,
              from,
              to,
              ...(cursor ? { cursor } : {})
            });
            if (page.permission !== 'granted' || !page.events)
              throw fail(403, '请授权读取系统日历');
            events.push(...page.events);
            if (events.length > 5000) throw fail(400, '日程数量超过同步限制');
            cursor = page.cursor;
            if (cursor && cursors.has(cursor)) throw fail(502, '日历分页异常');
            if (cursor) cursors.add(cursor);
          } while (cursor);
        const seen = new Set<string>(cancelledIds);
        for (const event of events) {
          if (seen.has(event.externalId)) throw fail(502, '日历返回了重复的会议实例');
          seen.add(event.externalId);
        }
        if (source.providerCalendar) await assertProvider(accountId, source);
        else if ((await calendarCall({ action: 'status' })).permission !== 'granted')
          throw fail(403, '系统日历授权已失效');
        await authorized(accountId, async () => {
          const current = await sourceFor(accountId, sourceId);
          if (!current.enabled || current.revision !== source.revision)
            throw fail(409, '日历来源已变更，请重新同步');
          // Mark connected only for this complete, authorized snapshot.
          current.connection = 'connected';
          await options.store.saveSource(accountId, current);
          for (const event of events) {
            const { allDay: _allDay, calendarDates: _calendarDates, ...value } = event;
            const input = parse(observation, value);
            const links = extractMeetingLinks(input.text);
            await writeObservation(
              accountId,
              sourceId,
              input,
              'calendar',
              links.length === 1 ? links[0]! : null,
              event
            );
          }
          // Absence does not prove cancellation: an event may have moved outside this window.
          for (const event of await options.store.events(accountId)) {
            if (event.sourceId === sourceId && cancelledIds.has(event.externalId)) {
              await options.store.saveEvent(accountId, {
                ...event,
                status: 'cancelled',
                calendarMissing: false,
                revisionAt: now(),
                observedAt: now()
              });
              continue;
            }
            if (
              event.sourceId === sourceId &&
              event.startsAt &&
              event.startsAt >= from &&
              event.startsAt < to &&
              !seen.has(event.externalId)
            )
              await options.store.saveEvent(accountId, { ...event, calendarMissing: true });
          }
          current.lastSyncedAt = now();
          delete current.syncError;
          await options.store.saveSource(accountId, current);
        });
      } catch (cause) {
        await authorized(accountId, async () => {
          const current = await sourceFor(accountId, sourceId);
          if (current.revision !== source.revision || !current.enabled) return;
          current.connection = 'error';
          current.syncError = source.providerCalendar
            ? '同步失败，请检查日历授权后重试'
            : '同步失败，请检查系统日历权限后重试';
          await options.store.saveSource(accountId, current);
        }).catch(() => {});
        throw cause;
      }
    })().finally(() => syncFlights.delete(key));
    syncFlights.set(key, work);
    return work;
  }
  async function connectSystemCalendar(accountId: string, calendarId: string) {
    await authorized(accountId, async () => {});
    const result = await calendarCall({ action: 'list' });
    const calendar = result.calendars?.find((item) => item.id === calendarId);
    if (result.permission !== 'granted' || !calendar)
      throw fail(403, '日历不可用，请重新授权并选择');
    return authorized(accountId, async () => {
      const old = (await options.store.sources(accountId)).find(
        (item) => item.systemCalendarId === calendarId
      );
      const source: AgendaSource = {
        ...old,
        id: old?.id ?? newEntityId(),
        provider: 'system-calendar',
        label: calendar.title.slice(0, 100) || '系统日历',
        createdAt: old?.createdAt ?? now(),
        enabled: true,
        connection: 'disconnected',
        systemCalendarId: calendarId,
        revision: (old?.revision ?? 0) + 1
      };
      await options.store.saveSource(accountId, source);
      return source;
    });
  }
  async function connectProviderCalendar(
    accountId: string,
    provider: 'feishu' | 'google' | 'outlook' | 'dingtalk' | 'wecom' | 'tencent-meeting',
    connectionId: string,
    calendarId: string
  ) {
    await authorized(accountId, async () => {});
    const remote = providerFor(provider);
    const result = await remote.calendars(accountId, connectionId);
    const calendar = result.calendars.find((item) => item.id === calendarId);
    if (!calendar) throw fail(403, '日历不可用，请重新选择');
    return authorized(accountId, async () => {
      await remote.assertConnection(accountId, connectionId);
      const old = (await options.store.sources(accountId)).find(
        (item) =>
          item.provider === provider &&
          item.providerCalendar?.connectionId === connectionId &&
          item.providerCalendar.calendarId === calendarId
      );
      const source: AgendaSource = {
        ...old,
        id: old?.id ?? newEntityId(),
        provider,
        label: calendar.title.slice(0, 100) || '日历',
        createdAt: old?.createdAt ?? now(),
        enabled: true,
        connection: 'disconnected',
        providerCalendar: { connectionId, calendarId },
        revision: (old?.revision ?? 0) + 1
      };
      await options.store.saveSource(accountId, source);
      return source;
    });
  }
  let reminderStatus: 'unavailable' | 'ready' | 'failed' = 'unavailable';
  async function snapshotSources(accountId: string) {
    const sources = (await options.store.sources(accountId)).map((source) => ({ ...source }));
    for (const source of sources)
      if (source.enabled && source.providerCalendar) {
        try {
          await assertProvider(accountId, source);
        } catch {
          source.connection = 'disconnected';
          source.syncError = '日历授权已失效，请重新连接';
        }
      }
    return sources;
  }
  async function dueOccurrences(accountId: string) {
    const sources = await snapshotSources(accountId);
    const enabled = new Set(
      sources
        .filter((item) => item.enabled && ['manual', 'connected'].includes(item.connection))
        .map((item) => item.id)
    );
    const time = Date.parse(now());
    return groupAgendaOccurrences(await options.store.events(accountId), sources)
      .map((group) => {
        const dismissedUntil =
          group.members
            .map((event) => event.dismissedUntil)
            .filter((value): value is string => !!value)
            .sort()
            .at(-1) ?? null;
        return { ...group, event: { ...group.event, dismissedUntil } };
      })
      .filter(({ event }) => {
        if (
          !enabled.has(event.sourceId) ||
          event.calendarMissing ||
          event.allDay ||
          event.status !== 'scheduled' ||
          (event.dismissedUntil && Date.parse(event.dismissedUntil) > time)
        )
          return false;
        if (event.endsAt && Date.parse(event.endsAt) <= time) return false;
        if (event.dismissedUntil && time - Date.parse(event.dismissedUntil) < 5 * 60_000)
          return true;
        if (!event.startsAt)
          return (
            event.evidence === 'notification' && time - Date.parse(event.observedAt) < 5 * 60_000
          );
        const start = Date.parse(event.startsAt);
        return start <= time + 5 * 60_000 && start >= time - 15 * 60_000;
      });
  }
  return {
    feishu: options.feishu,
    google: options.google,
    outlook: options.outlook,
    dingtalk: options.dingtalk,
    wecom: options.wecom,
    'tencent-meeting': options.tencentMeeting,
    capabilities: () => ({
      meetingSession: !!options.meeting,
      nativeLaunch: !!options.meeting?.openExternal,
      feishuCalendar: !!options.feishu,
      googleCalendar: !!options.google,
      outlookCalendar: !!options.outlook,
      dingtalkCalendar: !!options.dingtalk,
      wecomCalendar: !!options.wecom,
      tencentMeetingCalendar: !!options.tencentMeeting,
      nativeReminders: reminderStatus
    }),
    async systemCalendars(accountId: string, authorize = false) {
      await authorized(accountId, async () => {});
      if (authorize) await calendarCall({ action: 'authorize' });
      const result = await calendarCall({ action: 'list' });
      await authorized(accountId, async () => {});
      return result;
    },
    connectSystemCalendar,
    async discoverCalendars(accountId: string) {
      const sources = await authorized(accountId, () => options.store.sources(accountId));
      return discoverCalendars({
        accountId,
        sources,
        systemCalendar: calendarCall,
        validate: () => authorized(accountId, async () => {}),
        providers: {
          feishu: options.feishu,
          google: options.google,
          outlook: options.outlook,
          dingtalk: options.dingtalk,
          wecom: options.wecom,
          'tencent-meeting': options.tencentMeeting
        }
      });
    },
    async connectCalendars(
      accountId: string,
      references: AgendaCalendarReference[]
    ): Promise<AgendaBatchConnection> {
      if (!references.length || references.length > 32) throw fail(400, '每次请选择 1–32 本日历');
      const unique = new Map(
        references.map((reference) => [calendarReferenceKey(reference), reference])
      );
      const results: AgendaBatchConnection['results'] = [];
      for (const reference of unique.values()) {
        // Stop on account/plugin revocation; provider failures alone may be partial.
        await authorized(accountId, async () => {});
        try {
          const source =
            reference.provider === 'system-calendar'
              ? await connectSystemCalendar(accountId, reference.calendarId)
              : await connectProviderCalendar(
                  accountId,
                  reference.provider,
                  reference.connectionId,
                  reference.calendarId
                );
          results.push({ reference, sourceId: source.id });
          // Existing sync flights serialize per source; persisted sources are also
          // picked up by the Cordis timer after restart or a failed first read.
          void syncCalendar(accountId, source.id).catch(() => {});
        } catch {
          results.push({ reference, error: '连接失败，请重新发现或授权' });
        }
      }
      await authorized(accountId, async () => {});
      return { results };
    },
    syncCalendar,
    connectProviderCalendar,
    connectFeishuCalendar: (accountId: string, connectionId: string, calendarId: string) =>
      connectProviderCalendar(accountId, 'feishu', connectionId, calendarId),
    async syncCalendars(accountId: string) {
      const sources = await authorized(accountId, () => options.store.sources(accountId));
      for (const source of sources) {
        if (source.enabled && (source.systemCalendarId || source.providerCalendar))
          await syncCalendar(accountId, source.id).catch(() => {});
      }
    },
    async project(accountId: string, create = false) {
      return authorized(accountId, async () => ({
        projectId: await projectFor(accountId, create)
      }));
    },
    async available(accountId: string) {
      return authorized(accountId, async () => true);
    },
    async snapshot(accountId: string): Promise<AgendaSnapshot> {
      return authorized(accountId, async () => {
        const sources = await snapshotSources(accountId);
        return {
          sources,
          events: (await options.store.events(accountId)).sort((a, b) =>
            (a.startsAt ?? a.observedAt).localeCompare(b.startsAt ?? b.observedAt)
          )
        };
      });
    },
    async createSource(
      accountId: string,
      body: unknown,
      connection: AgendaSource['connection'] = 'manual'
    ) {
      const input = parse(sourceInput, body);
      if (input.provider === 'system-calendar') throw fail(400, '请从系统日历选择来源');
      return authorized(accountId, async () => {
        const source: AgendaSource = {
          ...input,
          id: newEntityId(),
          enabled: true,
          connection,
          createdAt: now()
        };
        await options.store.saveSource(accountId, source);
        return source;
      });
    },
    async setEnabled(accountId: string, sourceId: string, enabled: boolean) {
      return authorized(accountId, async () => {
        const source = await sourceFor(accountId, sourceId);
        source.enabled = parse(z.boolean(), enabled);
        source.revision = (source.revision ?? 0) + 1;
        await options.store.saveSource(accountId, source);
        return source;
      });
    },
    ingest,
    async createEvent(accountId: string, sourceId: string, commandKey: string, body: unknown) {
      const input = parse(newEventInput, body);
      const key = parse(z.string().trim().min(1).max(200), commandKey);
      // This is an idempotency reference, not a client-assigned entity identity.
      return ingest(
        accountId,
        sourceId,
        { ...input, externalId: `invitation:${key}`, revisionAt: now() },
        'manual'
      );
    },
    async dismiss(accountId: string, eventId: string, until: unknown) {
      const dismissedUntil = parse(instant, until);
      return authorized(accountId, async () => {
        if (dismissedUntil <= now()) throw fail(400, '提醒时间必须晚于当前时间。');
        const event = await eventFor(accountId, eventId);
        const group = groupAgendaOccurrences(
          await options.store.events(accountId),
          await snapshotSources(accountId)
        ).find((item) => item.members.some((member) => member.id === event.id))!;
        for (const member of group.members) {
          member.dismissedUntil = dismissedUntil;
          await options.store.saveEvent(accountId, member);
        }
        return { ...event, dismissedUntil };
      });
    },
    async join(accountId: string, eventId: string) {
      return authorized(accountId, async () => {
        const event = await joinable(accountId, eventId);
        // This is a validated handoff, not evidence that the external application joined or recorded.
        return { event };
      });
    },
    async prepareMeeting(accountId: string, eventId: string) {
      return authorized(accountId, async () => {
        const meeting = options.meeting;
        if (!meeting) throw fail(503, '会议会话服务暂不可用。');
        const requested = await joinable(accountId, eventId, false);
        const group = groupAgendaOccurrences(
          await options.store.events(accountId),
          await snapshotSources(accountId)
        ).find((item) => item.members.some((member) => member.id === requested.id))!;
        const event = await joinable(accountId, group.event.id, false);
        if (!event.meetingBinding) {
          event.meetingBinding = { sessionId: newEntityId(), state: 'reserved' };
          await options.store.saveEvent(accountId, event);
        }
        const projectId = (await projectFor(accountId, true))!;
        const binding = event.meetingBinding;
        if (binding.state === 'reserved') {
          await meeting.ensureSession(accountId, {
            id: binding.sessionId,
            title: event.title,
            projectId
          });
          active();
          binding.state = 'ready';
          await options.store.saveEvent(accountId, event);
        } else await meeting.assertSession(accountId, binding.sessionId, projectId);
        return { event, sessionId: binding.sessionId };
      });
    },
    async sessionMeeting(accountId: string, sessionId: string) {
      return authorized(accountId, async () => {
        const event = (await options.store.events(accountId)).find(
          (item) =>
            item.meetingBinding?.sessionId === sessionId && item.meetingBinding.state === 'ready'
        );
        if (!event || !options.meeting) throw fail(404, '该会话没有关联日程。');
        const projectId = await projectFor(accountId);
        if (!projectId) throw fail(409, '日程项目关联不存在。');
        await options.meeting.assertSession(accountId, sessionId, projectId);
        return { event, nativeLaunch: !!options.meeting.openExternal };
      });
    },
    async launchMeeting(accountId: string, eventId: string, sessionId: string) {
      return authorized(accountId, async () => {
        const meeting = options.meeting;
        if (!meeting?.openExternal) throw fail(503, '当前桌面宿主不支持打开会议，请更新客户端。');
        const event = await joinable(accountId, eventId);
        if (event.meetingBinding?.sessionId !== sessionId || event.meetingBinding.state !== 'ready')
          throw fail(409, '会议会话关联已变化，请重新打开日程。');
        const projectId = await projectFor(accountId);
        if (!projectId) throw fail(409, '日程项目关联不存在。');
        await meeting.assertSession(accountId, sessionId, projectId);
        active();
        if (
          !event.launchRequestedAt ||
          Date.parse(now()) - Date.parse(event.launchRequestedAt) >= 5000
        ) {
          await meeting.openExternal(event.joinUrl!);
          event.launchRequestedAt = now();
          await options.store.saveEvent(accountId, event);
        }
        return { event, launch: 'requested' as const };
      });
    },
    async due(accountId: string) {
      return authorized(accountId, async () =>
        (await dueOccurrences(accountId)).map((group) => group.event)
      );
    },
    async syncReminders(
      accountId: string,
      send: (batch: AgendaReminderBatch) => Promise<AgendaReminderReceipt>
    ) {
      return authorized(accountId, async () => {
        try {
          // A restored or archived project is resolved by the native project authority.
          const projectId = await projectFor(accountId);
          if (!projectId) {
            const receipt = await send({ accountId, reminders: [] });
            reminderStatus = receipt.supported ? 'ready' : 'unavailable';
            return;
          }
          const entries = (await dueOccurrences(accountId)).map(({ event, members }) => ({
            event,
            members,
            revision: createHash('sha256')
              .update(
                JSON.stringify([
                  event.title,
                  event.startsAt,
                  event.endsAt,
                  event.joinUrl,
                  event.dismissedUntil,
                  event.startsAt ? null : event.observedAt
                ])
              )
              .digest('hex')
          }));
          // Undelivered reminders come first so a large batch can make progress over heartbeats.
          const acknowledged = (entry: (typeof entries)[number]) =>
            entry.members.some((member) => member.nativeReminderKey === entry.revision);
          entries.sort((a, b) => Number(acknowledged(a)) - Number(acknowledged(b)));
          const selected = entries.slice(0, 32);
          const receipt = await send({
            accountId,
            reminders: selected.map((entry) => ({
              eventId: entry.event.id,
              revision: entry.revision,
              title: entry.event.title,
              startsAt: entry.event.startsAt,
              announce: !acknowledged(entry)
            }))
          });
          active();
          await options.validateAccount(accountId);
          reminderStatus = !receipt.supported
            ? 'unavailable'
            : receipt.failed.length
              ? 'failed'
              : 'ready';
          for (const entry of selected) {
            const { event, revision, members } = entry;
            if (
              receipt.supported &&
              !receipt.failed.some(
                (item) => item.eventId === event.id && item.revision === revision
              ) &&
              (acknowledged(entry) ||
                receipt.shown.some(
                  (item) => item.eventId === event.id && item.revision === revision
                ))
            ) {
              for (const member of members)
                if (member.nativeReminderKey !== revision) {
                  member.nativeReminderKey = revision;
                  await options.store.saveEvent(accountId, member);
                }
            }
          }
        } catch (error) {
          reminderStatus = 'failed';
          await send({ accountId: null, reminders: [] }).catch(() => {});
          throw error;
        }
      });
    },
    dispose() {
      closed = true;
    }
  };
}
export type AgendaService = ReturnType<typeof createAgendaService>;
