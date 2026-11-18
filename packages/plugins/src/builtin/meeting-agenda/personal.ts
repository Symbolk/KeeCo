import { z } from 'zod';
import { newEntityId } from '@keeco/ids';
import { sha256Hex } from '@keeco/contracts/sha256';
import type { AgendaEvent } from '@keeco/contracts';
import type { AgendaStore } from './store.js';
import { agendaWriteConflict } from './store.js';
import { agendaEventMutationSchema } from './mutations.js';
import { personalAgendaInput } from '@keeco/contracts';
export { personalAgendaInput } from '@keeco/contracts';
export { agendaEventMutationSchema } from './mutations.js';
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, agendaPublicMessage: message });
/** Personal calendar writes share the original source/event store and compare-and-swap authority. Caller supplies admission and coordination. */
export function personalAgenda(store: AgendaStore, now = () => new Date().toISOString()) {
  return {
    async create(
      owner: string,
      commandKey: string,
      body: unknown,
      beforeCommit?: () => Promise<void>
    ): Promise<AgendaEvent> {
      const parsed = personalAgendaInput.safeParse(body);
      if (!parsed.success) throw fail(400, '日程参数无效，请检查名称和起止时间。');
      const input = parsed.data,
        key = z.string().trim().min(1).max(200).parse(commandKey);
      let source = (await store.sources(owner)).find((s) => s.provider === 'keeco');
      if (!source) {
        source = {
          id: newEntityId(),
          provider: 'keeco',
          label: 'KeeCo 日程',
          enabled: true,
          connection: 'manual',
          createdAt: now()
        };
        await store.saveSource(owner, source);
      }
      if (!source.enabled || source.connection !== 'manual') throw fail(409, 'KeeCo 日程已停用。');
      const externalId = 'task:' + key,
        digest = sha256Hex(JSON.stringify(input));
      const previous = (await store.events(owner)).find(
        (e) => e.sourceId === source.id && e.externalId === externalId
      );
      if (previous) {
        if (
          previous.commandPayloadDigest
            ? previous.commandPayloadDigest !== digest
            : previous.title !== input.title ||
              previous.startsAt !== input.startsAt ||
              previous.endsAt !== input.endsAt ||
              input.text !== '' ||
              input.participants !== undefined ||
              input.reminderMinutesBefore !== undefined ||
              (input.timeZone ?? null) !== (previous.timeZone ?? null) ||
              (input.location?.name ?? null) !== (previous.location?.name ?? null) ||
              (input.location?.address ?? null) !== (previous.location?.address ?? null)
        )
          throw fail(409, '原请求已创建日程，当前修改尚未保存。');
        return previous;
      }
      const event: AgendaEvent = {
        id: newEntityId(),
        sourceId: source.id,
        externalId,
        title: input.title,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        ...(input.timeZone ? { timeZone: input.timeZone } : {}),
        ...(input.location
          ? {
              location: {
                name: input.location.name,
                ...(input.location.address ? { address: input.location.address } : {})
              }
            }
          : {}),
        ...(input.text ? { description: input.text } : {}),
        ...(input.participants !== undefined ? { participants: input.participants } : {}),
        ...(input.reminderMinutesBefore !== undefined
          ? { reminderMinutesBefore: input.reminderMinutesBefore }
          : {}),
        joinUrl: null,
        status: 'scheduled',
        evidence: 'manual',
        observedAt: now(),
        revisionAt: now(),
        dismissedUntil: null,
        commandPayloadDigest: digest
      };
      await beforeCommit?.();
      await store.saveEvent(owner, event, { source, event: null });
      return event;
    },
    async mutate(
      owner: string,
      sourceId: string,
      eventId: string,
      body: unknown
    ): Promise<AgendaEvent> {
      const input = agendaEventMutationSchema.parse(body),
        source = (await store.sources(owner)).find((s) => s.id === sourceId);
      const event = (await store.events(owner)).find(
        (e) => e.id === eventId && e.sourceId === sourceId
      );
      if (!source || !event) throw fail(404, '日程不存在或不可访问。');
      if (source.provider !== 'keeco' || source.connection !== 'manual' || !source.enabled)
        throw fail(403, '当前来源不允许此操作。');
      const digest = sha256Hex(JSON.stringify(input));
      if (event.personalMutation?.commandKey === input.commandKey) {
        if (event.personalMutation.digest !== digest) throw agendaWriteConflict();
        return event;
      }
      if (event.revisionAt !== input.expectedRevisionAt || event.status === 'cancelled')
        throw agendaWriteConflict();
      const updated: AgendaEvent = {
        ...event,
        revisionAt: new Date(
          Math.max(Date.parse(now()), Date.parse(event.revisionAt) + 1)
        ).toISOString(),
        personalMutation: { commandKey: input.commandKey, digest }
      };
      if (input.kind === 'delete') updated.status = 'cancelled';
      else {
        if (input.changes.title) updated.title = input.changes.title;
        if (input.changes.location)
          updated.location = {
            name: input.changes.location.name,
            ...(input.changes.location.address ? { address: input.changes.location.address } : {})
          };
        if (input.changes.location === null) delete updated.location;
        if (input.changes.description !== undefined)
          updated.description = input.changes.description;
        if (input.changes.participants !== undefined)
          updated.participants = input.changes.participants;
        if (input.changes.reminderMinutesBefore !== undefined)
          updated.reminderMinutesBefore = input.changes.reminderMinutesBefore;
        const time = input.changes.time;
        if (time?.kind === 'timed') {
          updated.startsAt = new Date(time.startsAt).toISOString();
          updated.endsAt = new Date(time.endsAt).toISOString();
          updated.timeZone = time.timeZone;
          updated.allDay = false;
          delete updated.calendarDates;
        }
        if (time?.kind === 'all-day') {
          updated.calendarDates = { start: time.startDate, end: time.endDate };
          updated.allDay = true;
          updated.startsAt = time.startDate + 'T00:00:00.000Z';
          updated.endsAt = time.endDate + 'T00:00:00.000Z';
        }
      }
      if (
        updated.status !== event.status ||
        updated.title !== event.title ||
        updated.startsAt !== event.startsAt ||
        updated.endsAt !== event.endsAt ||
        updated.allDay !== event.allDay ||
        updated.reminderMinutesBefore !== event.reminderMinutesBefore
      )
        delete updated.nativeReminderKey;
      await store.saveEvent(owner, updated, { source, event });
      return updated;
    },
    async dismiss(owner: string, eventId: string, until: string) {
      if (!Number.isFinite(Date.parse(until)) || Date.parse(until) <= Date.parse(now()))
        throw fail(400, '提醒时间必须晚于当前时间。');
      const event = (await store.events(owner)).find((e) => e.id === eventId),
        source =
          event &&
          (await store.sources(owner)).find(
            (s) =>
              s.id === event.sourceId &&
              s.provider === 'keeco' &&
              s.enabled &&
              s.connection === 'manual'
          );
      if (!event || !source) throw fail(404, '日程不存在或不可访问。');
      const next = { ...event, dismissedUntil: new Date(until).toISOString() };
      await store.saveEvent(owner, next, { source, event });
      return next;
    },
    async snapshot(owner: string) {
      const sources = await store.sources(owner);
      const enabled = new Set(
        sources
          .filter((s) => s.enabled && s.connection === 'manual' && s.provider === 'keeco')
          .map((s) => s.id)
      );
      return {
        sources: sources.filter((s) => enabled.has(s.id)),
        events: (await store.events(owner)).filter((e) => enabled.has(e.sourceId))
      };
    }
  };
}
