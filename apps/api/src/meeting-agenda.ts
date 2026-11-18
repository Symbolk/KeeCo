import { PluginUnavailableError } from './plugin-errors.js';
import type { FastifyInstance, FastifyRequest, FastifyError, FastifyReply } from 'fastify';
import type { AgendaService, AgendaInvocation } from '@keeco/plugins/builtin/meeting-agenda';
import { z } from 'zod';

const command = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('mutate-event'),
    sourceId: z.string().uuidv7(),
    eventId: z.string().uuidv7(),
    mutation: z.unknown()
  }),
  z.strictObject({
    action: z.literal('create-personal-event'),
    commandKey: z.string().min(1).max(200),
    event: z.unknown()
  }),
  z.strictObject({
    action: z.literal('connect-tencent-meetings'),
    connectionId: z.string().uuidv7()
  }),
  z.strictObject({
    action: z.literal('parse-invitation'),
    text: z.string().trim().min(1).max(20000),
    timeZone: z.string().min(1).max(100)
  }),
  z.strictObject({
    action: z.literal('save-invitation'),
    commandKey: z.string().min(1).max(200),
    draft: z.unknown()
  }),
  z.object({ action: z.literal('discover-calendars') }).strict(),
  z
    .object({
      action: z.literal('connect-calendars'),
      calendars: z
        .array(
          z.strictObject({
            provider: z.enum(['feishu', 'tencent-meeting']),
            connectionId: z.string().uuid(),
            calendarId: z.string().min(1).max(1024)
          })
        )
        .min(1)
        .max(32)
    })
    .strict(),
  z
    .object({
      action: z.literal('connect-caldav-calendar'),
      provider: z.enum(['tencent-meeting']),
      connectionId: z.string().uuid(),
      calendarId: z.string().min(1).max(1024)
    })
    .strict(),
  z
    .object({
      action: z.literal('connect-feishu-calendar'),
      connectionId: z.string().uuid(),
      calendarId: z.string().min(1).max(1024)
    })
    .strict(),
  z.object({ action: z.literal('open-project') }).strict(),
  z.object({ action: z.literal('sync-calendar'), sourceId: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal('create-event'),
      sourceId: z.string().uuid(),
      commandKey: z.string().min(1).max(200),
      event: z.unknown()
    })
    .strict(),
  z
    .object({ action: z.literal('create-source'), provider: z.string(), label: z.string() })
    .strict(),
  z
    .object({ action: z.literal('set-enabled'), sourceId: z.string().uuid(), enabled: z.boolean() })
    .strict(),
  z
    .object({ action: z.literal('import'), sourceId: z.string().uuid(), event: z.unknown() })
    .strict(),
  z
    .object({ action: z.literal('dismiss'), eventId: z.string().uuid(), until: z.string() })
    .strict(),
  z.object({ action: z.literal('join'), eventId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('open-meeting'), eventId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('prepare-meeting'), eventId: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal('launch-meeting'),
      eventId: z.string().uuid(),
      sessionId: z.string().uuid()
    })
    .strict()
]);
const fail = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode, agendaPublicMessage: message });

/** Host authentication remains authoritative; renderer input cannot claim native notification evidence. */
export function mountMeetingAgenda(
  app: FastifyInstance,
  resolve: () => AgendaService | undefined,
  accountFor: (request: FastifyRequest) => string | undefined,
  invocationFor?: (request: FastifyRequest) => AgendaInvocation | null
) {
  const errorHandler = (error: FastifyError, request: FastifyRequest, reply: FastifyReply) => {
    const trusted = error as FastifyError & { agendaPublicMessage?: string };
    if (!trusted.agendaPublicMessage) return reply.send(error);
    return reply.code(trusted.statusCode ?? 500).send({
      error: {
        code: trusted.code ?? 'agenda_request_failed',
        message: trusted.agendaPublicMessage,
        requestId: request.id
      }
    });
  };
  function service(request: FastifyRequest) {
    const current = resolve();
    if (!current) throw new PluginUnavailableError('日程插件');
    const invocation = invocationFor?.(request);
    return invocation ? current.forInvocation(invocation) : current;
  }
  function account(request: FastifyRequest) {
    const id = accountFor(request);
    if (!id) throw fail(401, '需要有效账号。');
    return id;
  }
  const localRange = z
    .strictObject({ from: z.iso.date(), until: z.iso.date() })
    .refine(
      (range) =>
        range.from < range.until &&
        Date.parse(range.until) - Date.parse(range.from) <= 62 * 86400000
    );
  app.get('/api/v1/meeting-agenda', { errorHandler }, (request) => {
    const query = request.query ?? {};
    const range = Object.keys(query).length ? localRange.safeParse(query) : undefined;
    if (range && !range.success) throw fail(400, '日程查询范围无效。');
    return service(request).snapshot(account(request), undefined, range?.data);
  });
  app.get('/api/v1/meeting-agenda/capability', { errorHandler }, async (request) => {
    // The same account validation as data reads; do not expose availability anonymously.
    await service(request).available(account(request));
    return { available: true, version: '0.1.0', ...service(request).capabilities() };
  });
  app.get<{ Params: { sessionId: string } }>(
    '/api/v1/meeting-agenda/sessions/:sessionId',
    { errorHandler },
    (request) => service(request).sessionMeeting(account(request), request.params.sessionId)
  );
  app.get('/api/v1/meeting-agenda/project', { errorHandler }, (request) =>
    service(request).project(account(request))
  );
  app.get('/api/v1/meeting-agenda/due', { errorHandler }, async (request) => ({
    events: await service(request).due(account(request))
  }));
  app.post('/api/v1/meeting-agenda', { bodyLimit: 64 * 1024, errorHandler }, async (request) => {
    let sameOrigin = false;
    try {
      sameOrigin =
        Boolean(request.headers.origin) &&
        new URL(request.headers.origin!).origin ===
          new URL(`${request.protocol}://${request.host}`).origin;
    } catch {
      /* A missing or malformed origin is not a mutation authority. */
    }
    if (!sameOrigin) throw fail(403, '需要有效应用来源。');
    const accountId = account(request);
    const parsed = command.safeParse(request.body);
    if (!parsed.success) throw fail(400, '日程操作参数无效。');
    const input = parsed.data;
    const current = service(request);
    switch (input.action) {
      case 'mutate-event':
        try {
          return await current.mutateEvent(
            accountId,
            input.sourceId,
            input.eventId,
            input.mutation
          );
        } catch (cause) {
          const review = cause as { code?: string; agendaExceptionCount?: number } | null;
          if (
            review?.code !== 'agenda_series_exception_loss' ||
            typeof review.agendaExceptionCount !== 'number'
          )
            throw cause;
          return {
            synchronization: 'confirmation-required',
            affectedOccurrences: review.agendaExceptionCount
          };
        }
      case 'create-personal-event':
        return {
          event: await current.createPersonalEvent(accountId, input.commandKey, input.event)
        };
      case 'connect-tencent-meetings': {
        const source = await current.connectProviderCalendar(
          accountId,
          'tencent-meeting',
          input.connectionId,
          'tencent-cli-meetings'
        );
        await current.syncCalendar(accountId, source.id);
        return { source };
      }
      case 'parse-invitation':
        return current.parseInvitation(accountId, { text: input.text, timeZone: input.timeZone });
      case 'save-invitation':
        return current.saveInvitation(accountId, input.commandKey, input.draft);
      case 'discover-calendars':
        return current.discoverCalendars(accountId);
      case 'connect-calendars':
        return current.connectCalendars(accountId, input.calendars);
      case 'connect-caldav-calendar': {
        const source = await current.connectProviderCalendar(
          accountId,
          input.provider,
          input.connectionId,
          input.calendarId
        );
        await current.syncCalendar(accountId, source.id);
        return { source };
      }
      case 'connect-feishu-calendar': {
        const source = await current.connectFeishuCalendar(
          accountId,
          input.connectionId,
          input.calendarId
        );
        await current.syncCalendar(accountId, source.id);
        return { source };
      }
      case 'sync-calendar':
        await current.syncCalendar(accountId, input.sourceId);
        return { synced: true };
      case 'open-project':
        return current.project(accountId, true);
      case 'create-event':
        return {
          event: await current.createEvent(accountId, input.sourceId, input.commandKey, input.event)
        };
      case 'create-source':
        return {
          source: await current.createSource(accountId, {
            provider: input.provider,
            label: input.label
          })
        };
      case 'set-enabled':
        return { source: await current.setEnabled(accountId, input.sourceId, input.enabled) };
      case 'import':
        return { event: await current.ingest(accountId, input.sourceId, input.event, 'manual') };
      case 'dismiss':
        return { event: await current.dismiss(accountId, input.eventId, input.until) };
      case 'join':
        return current.join(accountId, input.eventId);
      case 'open-meeting':
        return current.openMeeting(accountId, input.eventId);
      case 'prepare-meeting':
        return current.prepareMeeting(accountId, input.eventId);
      case 'launch-meeting':
        return current.launchMeeting(accountId, input.eventId, input.sessionId);
    }
  });
}
