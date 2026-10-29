import type { SystemCalendarEvent } from '@keeco/contracts';
import { createHash } from 'node:crypto';
import type { AgendaReminderBatch, AgendaReminderReceipt } from '@keeco/contracts';
import { newEntityId } from '@keeco/ids';
import {
  supportedAgendaProviders,
  isSupportedAgendaProvider,
  agendaProviderLabels,
  type AgendaEvent,
  type AgendaEvidenceKind,
  type AgendaSnapshot,
  type AgendaSource
} from '@keeco/contracts';
import { z } from 'zod';
import type { AgendaStore } from './store.js';
import { extractMeetingLinks, meetingJoinUrl } from './links.js';
import type { AgendaMeetingPort } from './meeting-port.js';
import type { FeishuCalendarPort } from '../connections/feishu/index.js';
import type {
  TencentCaldavPort,
  TencentCliCalendarPort
} from '../connections/tencent-meeting/index.js';
import { TENCENT_CLI_CALENDAR } from './tencent-cli-driver.js';
import { groupAgendaOccurrences } from './occurrences.js';
import { discoverCalendars, calendarReferenceKey } from './discovery.js';
import type { AgendaCalendarReference, AgendaBatchConnection } from '@keeco/contracts';
import { agendaTextDraftSchema, agendaTextPrompt, parseAgendaTextOutput } from './text-parser.js';
import { agendaSyncFailure } from './sync-failure.js';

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
  .object({ provider: z.enum(supportedAgendaProviders), label: z.string().trim().min(1).max(100) })
  .strict();
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, agendaPublicMessage: message });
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
  feishu?: FeishuCalendarPort;
  tencentMeeting?: TencentCaldavPort;
  tencentCli?: TencentCliCalendarPort;
  /** A tool-free temporary model conversation through the host's governed gateway. */
  parseText?: (
    accountId: string,
    prompt: string,
    requestId: string,
    signal: AbortSignal,
    revalidate: () => Promise<void>
  ) => Promise<string>;
}

export function createAgendaService(options: AgendaServiceOptions) {
  let closed = false;
  const parsing = new Map<string, AbortController>();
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
    if (source.provider !== 'keeco' && !isSupportedAgendaProvider(source.provider))
      throw fail(409, '该日程来源已停止支持。');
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
      ...(calendar?.meetingCode && /^\d{9,12}$/.test(calendar.meetingCode)
        ? { meetingCode: calendar.meetingCode }
        : {}),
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
  function providerFor(provider: string, calendarId?: string) {
    if (!isSupportedAgendaProvider(provider)) throw fail(400, '仅支持飞书会议和腾讯会议。');
    const service =
      provider === 'feishu'
        ? options.feishu
        : calendarId === TENCENT_CLI_CALENDAR
          ? options.tencentCli
          : options.tencentMeeting;
    if (!service) throw fail(503, '日历连接不可用');
    return service;
  }
  async function assertProvider(accountId: string, source: AgendaSource) {
    if (!source.providerCalendar) throw fail(503, '日历连接不可用');
    await providerFor(source.provider, source.providerCalendar.calendarId).assertConnection(
      accountId,
      source.providerCalendar.connectionId
    );
  }
  async function syncCalendar(accountId: string, sourceId: string): Promise<void> {
    const key = `${accountId}:${sourceId}`;
    const existing = syncFlights.get(key);
    if (existing) return existing;
    const work = (async () => {
      const source = await authorized(accountId, async () => ({
        ...(await sourceFor(accountId, sourceId))
      }));
      if (!source.enabled || !source.providerCalendar) throw fail(409, '日历来源已停用');
      const from = new Date(Date.parse(now()) - 86400000).toISOString();
      const to = new Date(Date.parse(from) + 31 * 86400000).toISOString();
      try {
        const events: SystemCalendarEvent[] = [];
        const cancelledIds = new Set<string>();
        if (source.providerCalendar) {
          await assertProvider(accountId, source);
          const result = await providerFor(
            source.provider,
            source.providerCalendar.calendarId
          ).read(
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
        }
        const seen = new Set<string>(cancelledIds);
        for (const event of events) {
          if (seen.has(event.externalId)) throw fail(502, '日历返回了重复的会议实例');
          seen.add(event.externalId);
        }
        if (source.providerCalendar) await assertProvider(accountId, source);
        await authorized(accountId, async () => {
          const current = await sourceFor(accountId, sourceId);
          if (!current.enabled || current.revision !== source.revision)
            throw fail(409, '日历来源已变更，请重新同步');
          // Mark connected only for this complete, authorized snapshot.
          current.connection = 'connected';
          await options.store.saveSource(accountId, current);
          for (const event of events) {
            const {
              allDay: _allDay,
              calendarDates: _calendarDates,
              meetingCode: _meetingCode,
              ...value
            } = event;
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
          delete current.syncErrorKind;
          await options.store.saveSource(accountId, current);
        });
      } catch (cause) {
        await authorized(accountId, async () => {
          const current = await sourceFor(accountId, sourceId);
          if (current.revision !== source.revision || !current.enabled) return;
          current.connection = 'error';
          Object.assign(current, agendaSyncFailure(cause));
          await options.store.saveSource(accountId, current);
        }).catch(() => {});
        throw cause;
      }
    })().finally(() => syncFlights.delete(key));
    syncFlights.set(key, work);
    return work;
  }
  async function connectProviderCalendar(
    accountId: string,
    provider: string,
    connectionId: string,
    calendarId: string
  ) {
    if (!isSupportedAgendaProvider(provider)) throw fail(400, '仅支持飞书会议和腾讯会议。');
    await authorized(accountId, async () => {});
    const remote = providerFor(provider, calendarId);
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
    const sources = (await options.store.sources(accountId))
      .filter((source) => source.provider === 'keeco' || isSupportedAgendaProvider(source.provider))
      .map((source) => ({ ...source }));
    for (const source of sources)
      if (source.enabled && source.providerCalendar) {
        try {
          await assertProvider(accountId, source);
        } catch {
          source.connection = 'disconnected';
          source.syncError = '日历授权已失效，请重新连接';
          source.syncErrorKind = 'authorization';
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
    'tencent-meeting': options.tencentMeeting,
    tencentCli: options.tencentCli,
    capabilities: () => ({
      meetingSession: !!options.meeting,
      nativeLaunch: !!options.meeting?.openExternal,
      feishuCalendar: !!options.feishu,
      tencentMeetingCalendar: !!options.tencentMeeting,
      tencentMeetingCli: !!options.tencentCli,
      textParsing: !!options.parseText,
      nativeReminders: reminderStatus
    }),
    async discoverCalendars(accountId: string) {
      const sources = await authorized(accountId, () => options.store.sources(accountId));
      return discoverCalendars({
        accountId,
        sources,
        validate: () => authorized(accountId, async () => {}),
        providers: {
          feishu: options.feishu,
          'tencent-meeting': options.tencentCli
            ? {
                status: async (id) => {
                  const cli = await options.tencentCli!.status(id);
                  const calendar = await options.tencentMeeting?.status(id);
                  return { connections: [...cli.connections, ...(calendar?.connections ?? [])] };
                },
                calendars: async (id, connectionId) => {
                  const cli = await options.tencentCli!.status(id);
                  if (cli.connections.some((connection) => connection.id === connectionId))
                    return options.tencentCli!.calendars(id, connectionId);
                  if (!options.tencentMeeting) throw fail(409, '腾讯会议连接不存在。');
                  return options.tencentMeeting.calendars(id, connectionId);
                }
              }
            : options.tencentMeeting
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
              ? (() => {
                  throw fail(410, '系统日历接入已移除。');
                })()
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
        if (isSupportedAgendaProvider(source.provider) && source.enabled && source.providerCalendar)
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
          events: (await options.store.events(accountId))
            .filter((event) => sources.some((source) => source.id === event.sourceId))
            .sort((a, b) => (a.startsAt ?? a.observedAt).localeCompare(b.startsAt ?? b.observedAt))
        };
      });
    },
    async createSource(
      accountId: string,
      body: unknown,
      connection: AgendaSource['connection'] = 'manual'
    ) {
      const input = parse(sourceInput, body);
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
    async parseInvitation(accountId: string, body: unknown) {
      const input = parse(
        z.strictObject({
          text: z.string().trim().min(1).max(20000),
          timeZone: z.string().min(1).max(100)
        }),
        body
      );
      try {
        new Intl.DateTimeFormat('en', { timeZone: input.timeZone });
      } catch {
        throw fail(400, '时区无效，请重新打开日程。');
      }
      await authorized(accountId, async () => {});
      if (!options.parseText) throw fail(503, '日程解析暂不可用，请检查默认会话模型。');
      if (parsing.has(accountId)) throw fail(409, '正在解析，请稍候。');
      const controller = new AbortController();
      parsing.set(accountId, controller);
      const timer = setTimeout(() => controller.abort(), 90000);
      try {
        const revalidate = async () => {
          active();
          await options.validateAccount(accountId);
        };
        const output = await options.parseText(
          accountId,
          agendaTextPrompt(input.text, now(), input.timeZone),
          newEntityId(),
          controller.signal,
          revalidate
        );
        await revalidate();
        if (controller.signal.aborted) throw fail(408, '解析超时，请重试。');
        try {
          return { draft: parseAgendaTextOutput(output, input.text) };
        } catch {
          throw fail(422, '未能解析为有效日程，请补充会议主题、时间或邀请链接后重试。');
        }
      } finally {
        clearTimeout(timer);
        parsing.delete(accountId);
      }
    },
    async saveInvitation(accountId: string, commandKey: string, body: unknown) {
      const draft = parse(agendaTextDraftSchema, body);
      if (!draft.provider || !draft.title) throw fail(400, '请填写会议主题并选择会议平台。');
      const provider = draft.provider;
      const key = parse(z.string().trim().min(1).max(200), commandKey);
      const joinUrl = draft.joinUrl ? meetingJoinUrl(draft.joinUrl) : null;
      if (draft.joinUrl && !joinUrl) throw fail(400, '请填写飞书会议或腾讯会议的 HTTPS 入会链接。');
      if (
        joinUrl &&
        (new URL(joinUrl).hostname === 'meeting.tencent.com') !== (provider === 'tencent-meeting')
      )
        throw fail(400, '会议平台与入会链接不一致。');
      return authorized(accountId, async () => {
        const previous = (await options.store.events(accountId)).find(
          (event) => event.externalId === `invitation:${key}`
        );
        if (previous) return { event: previous };
        let source = (await options.store.sources(accountId)).find(
          (item) => item.provider === provider && item.enabled && item.connection === 'manual'
        );
        if (!source) {
          source = {
            id: newEntityId(),
            provider,
            label: agendaProviderLabels[provider],
            enabled: true,
            connection: 'manual',
            createdAt: now()
          };
          await options.store.saveSource(accountId, source);
        }
        const event = await writeObservation(
          accountId,
          source.id,
          {
            externalId: `invitation:${key}`,
            title: draft.title,
            startsAt: draft.startsAt,
            endsAt: draft.endsAt,
            text: '',
            joinUrl,
            status: 'scheduled',
            revisionAt: now()
          },
          'manual',
          joinUrl
        );
        return { event };
      });
    },
    /** Personal KeeCo entry, not a claim that a provider calendar or attendee was notified. */
    async createPersonalEvent(accountId: string, commandKey: string, body: unknown) {
      const input = parse(newEventInput, body);
      const key = parse(z.string().trim().min(1).max(200), commandKey);
      const observationInput = parse(observation, {
        ...input,
        externalId: `task:${key}`,
        revisionAt: now()
      });
      return authorized(accountId, async () => {
        let source = (await options.store.sources(accountId)).find(
          (item) => item.provider === 'keeco'
        );
        if (!source) {
          source = {
            id: newEntityId(),
            provider: 'keeco',
            label: 'KeeCo 日程',
            enabled: true,
            connection: 'manual',
            createdAt: now()
          };
          await options.store.saveSource(accountId, source);
        }
        if (!source.enabled) throw fail(409, 'KeeCo 日程已停用。');
        const externalId = `task:${key}`;
        const sourceId = source.id;
        const previous = (await options.store.events(accountId)).find(
          (item) => item.sourceId === sourceId && item.externalId === externalId
        );
        if (previous) return previous;
        return writeObservation(accountId, source.id, observationInput, 'manual', null);
      });
    },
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
    async openMeeting(accountId: string, eventId: string) {
      return authorized(accountId, async () => {
        const event = await joinable(accountId, eventId);
        active();
        const launch = options.meeting?.openExternal
          ? ((await options.meeting.openExternal(event.joinUrl!, event.meetingCode)) ?? {
              requested: true as const,
              target: 'external' as const
            })
          : null;
        return { event, launch };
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
        if (!event) return { event: null, nativeLaunch: false };
        if (!options.meeting) throw fail(503, '此宿主暂不支持日程会议。');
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
          await meeting.openExternal(event.joinUrl!, event.meetingCode);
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
      for (const controller of parsing.values()) controller.abort();
    }
  };
}
export type AgendaService = ReturnType<typeof createAgendaService>;
