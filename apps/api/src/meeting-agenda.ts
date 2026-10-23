import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AgendaService } from '@keeco/plugins/builtin/meeting-agenda';
import { calendarCallbackPage } from '@keeco/plugins/builtin/meeting-agenda';
import { z } from 'zod';

const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('discover-calendars') }).strict(),
  z
    .object({
      action: z.literal('connect-calendars'),
      calendars: z
        .array(
          z.discriminatedUnion('provider', [
            z
              .object({
                provider: z.literal('system-calendar'),
                calendarId: z.string().min(1).max(1024)
              })
              .strict(),
            z
              .object({
                provider: z.enum([
                  'feishu',
                  'google',
                  'outlook',
                  'dingtalk',
                  'wecom',
                  'tencent-meeting'
                ]),
                connectionId: z.string().uuid(),
                calendarId: z.string().min(1).max(1024)
              })
              .strict()
          ])
        )
        .min(1)
        .max(32)
    })
    .strict(),
  z
    .object({
      action: z.literal('connect-caldav'),
      provider: z.enum(['wecom', 'tencent-meeting']),
      username: z.string().max(512),
      password: z.string().max(1024),
      connectionId: z.string().uuid().optional()
    })
    .strict(),
  z
    .object({
      action: z.literal('disconnect-caldav'),
      provider: z.enum(['wecom', 'tencent-meeting']),
      connectionId: z.string().uuid()
    })
    .strict(),
  z
    .object({
      action: z.literal('connect-caldav-calendar'),
      provider: z.enum(['wecom', 'tencent-meeting']),
      connectionId: z.string().uuid(),
      calendarId: z.string().min(1).max(1024)
    })
    .strict(),
  z
    .object({
      action: z.literal('configure-feishu'),
      clientId: z.string(),
      clientSecret: z.string()
    })
    .strict(),
  z
    .object({ action: z.literal('authorize-feishu'), connectionId: z.string().uuid().optional() })
    .strict(),
  z.object({ action: z.literal('cancel-feishu') }).strict(),
  z.object({ action: z.literal('disconnect-feishu'), connectionId: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal('connect-feishu-calendar'),
      connectionId: z.string().uuid(),
      calendarId: z.string().min(1).max(1024)
    })
    .strict(),
  z
    .object({
      action: z.literal('configure-google'),
      clientId: z.string(),
      clientSecret: z.string()
    })
    .strict(),
  z
    .object({ action: z.literal('authorize-google'), connectionId: z.string().uuid().optional() })
    .strict(),
  z.object({ action: z.literal('cancel-google') }).strict(),
  z.object({ action: z.literal('disconnect-google'), connectionId: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal('connect-google-calendar'),
      connectionId: z.string().uuid(),
      calendarId: z.string().min(1).max(1024)
    })
    .strict(),
  z
    .object({
      action: z.literal('configure-outlook'),
      clientId: z.string(),
      clientSecret: z.string()
    })
    .strict(),
  z
    .object({ action: z.literal('authorize-outlook'), connectionId: z.string().uuid().optional() })
    .strict(),
  z.object({ action: z.literal('cancel-outlook') }).strict(),
  z.object({ action: z.literal('disconnect-outlook'), connectionId: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal('connect-outlook-calendar'),
      connectionId: z.string().uuid(),
      calendarId: z.string().min(1).max(1024)
    })
    .strict(),
  z
    .object({
      action: z.literal('configure-dingtalk'),
      clientId: z.string(),
      clientSecret: z.string()
    })
    .strict(),
  z
    .object({ action: z.literal('authorize-dingtalk'), connectionId: z.string().uuid().optional() })
    .strict(),
  z.object({ action: z.literal('cancel-dingtalk') }).strict(),
  z.object({ action: z.literal('disconnect-dingtalk'), connectionId: z.string().uuid() }).strict(),
  z
    .object({
      action: z.literal('connect-dingtalk-calendar'),
      connectionId: z.string().uuid(),
      calendarId: z.string().min(1).max(1024)
    })
    .strict(),
  z.object({ action: z.literal('open-project') }).strict(),
  z.object({ action: z.literal('authorize-calendar') }).strict(),
  z
    .object({ action: z.literal('connect-calendar'), calendarId: z.string().min(1).max(1024) })
    .strict(),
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
  Object.assign(new Error(message), { statusCode });

/** Only mounted by the personal local host. Renderer input can never claim native notification evidence. */
export function mountMeetingAgenda(
  app: FastifyInstance,
  resolve: () => AgendaService | undefined,
  accountFor: (request: FastifyRequest) => string | undefined
) {
  function service() {
    const current = resolve();
    if (!current) throw fail(503, '日程插件暂不可用。');
    return current;
  }
  function account(request: FastifyRequest) {
    const id = accountFor(request);
    if (!id) throw fail(401, '需要有效账号。');
    return id;
  }
  function providerAuth(provider: 'feishu' | 'google' | 'outlook' | 'dingtalk') {
    const current = service()[provider];
    if (!current) throw fail(503, '日历连接暂不可用。');
    return current;
  }
  const feishu = () => providerAuth('feishu');
  const google = () => providerAuth('google');
  const outlook = () => providerAuth('outlook');
  const dingtalk = () => providerAuth('dingtalk');
  function caldav(provider: 'wecom' | 'tencent-meeting') {
    const current = service()[provider];
    if (!current) throw fail(503, '日历连接暂不可用。');
    return current;
  }
  for (const provider of ['wecom', 'tencent-meeting'] as const) {
    app.get(`/api/v1/meeting-agenda/${provider}`, (request) =>
      caldav(provider).status(account(request))
    );
    app.get(`/api/v1/meeting-agenda/${provider}/calendars`, (request) => {
      const input = z.object({ connectionId: z.string().uuid() }).safeParse(request.query);
      if (!input.success) throw fail(400, '请选择日历连接。');
      return caldav(provider).calendars(account(request), input.data.connectionId);
    });
  }
  // Exact public callback ingress: one-time provider-bound state + PKCE. Never log authorization codes.
  for (const provider of ['feishu', 'google', 'outlook', 'dingtalk'] as const) {
    app.get(
      `/integrations/meeting-agenda/${provider}/callback`,
      { logLevel: 'silent' },
      async (request, reply) => {
        let success = false;
        try {
          await providerAuth(provider).complete(request.query);
          success = true;
        } catch {
          /* Fixed response only. */
        }
        const page = calendarCallbackPage(provider, success);
        return reply
          .code(success ? 200 : 400)
          .headers({
            'cache-control': 'no-store',
            'referrer-policy': 'no-referrer',
            'content-security-policy': page.csp,
            'x-content-type-options': 'nosniff'
          })
          .type('text/html')
          .send(page.html);
      }
    );
    app.get(`/api/v1/meeting-agenda/${provider}`, (request) =>
      providerAuth(provider).status(account(request))
    );
    app.get(`/api/v1/meeting-agenda/${provider}/calendars`, (request) => {
      const input = z.object({ connectionId: z.string().uuid() }).safeParse(request.query);
      if (!input.success) throw fail(400, '请选择日历连接。');
      return providerAuth(provider).calendars(account(request), input.data.connectionId);
    });
  }
  app.get('/api/v1/meeting-agenda', (request) => service().snapshot(account(request)));
  app.get('/api/v1/meeting-agenda/capability', async (request) => {
    // The same account validation as data reads; do not expose availability anonymously.
    await service().available(account(request));
    return { available: true, version: '0.1.0', ...service().capabilities() };
  });
  app.get<{ Params: { sessionId: string } }>(
    '/api/v1/meeting-agenda/sessions/:sessionId',
    (request) => service().sessionMeeting(account(request), request.params.sessionId)
  );
  app.get('/api/v1/meeting-agenda/system-calendars', (request) =>
    service().systemCalendars(account(request))
  );
  app.get('/api/v1/meeting-agenda/project', (request) => service().project(account(request)));
  app.get('/api/v1/meeting-agenda/due', async (request) => ({
    events: await service().due(account(request))
  }));
  app.post('/api/v1/meeting-agenda', { bodyLimit: 64 * 1024 }, async (request) => {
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
    const current = service();
    switch (input.action) {
      case 'discover-calendars':
        return current.discoverCalendars(accountId);
      case 'connect-calendars':
        return current.connectCalendars(accountId, input.calendars);
      case 'connect-caldav':
        return caldav(input.provider).connect(
          accountId,
          { username: input.username, password: input.password },
          input.connectionId
        );
      case 'disconnect-caldav':
        await caldav(input.provider).disconnect(accountId, input.connectionId);
        return { disconnected: true };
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
      case 'configure-feishu':
        await feishu().configure(accountId, {
          clientId: input.clientId,
          clientSecret: input.clientSecret
        });
        return { configured: true };
      case 'authorize-feishu':
        return feishu().begin(accountId, input.connectionId);
      case 'cancel-feishu':
        await feishu().cancel(accountId);
        return { cancelled: true };
      case 'disconnect-feishu':
        await feishu().disconnect(accountId, input.connectionId);
        return { disconnected: true };
      case 'connect-feishu-calendar': {
        const source = await current.connectFeishuCalendar(
          accountId,
          input.connectionId,
          input.calendarId
        );
        await current.syncCalendar(accountId, source.id);
        return { source };
      }
      case 'configure-google':
        await google().configure(accountId, {
          clientId: input.clientId,
          clientSecret: input.clientSecret
        });
        return { configured: true };
      case 'authorize-google':
        return google().begin(accountId, input.connectionId);
      case 'cancel-google':
        await google().cancel(accountId);
        return { cancelled: true };
      case 'disconnect-google':
        await google().disconnect(accountId, input.connectionId);
        return { disconnected: true };
      case 'connect-google-calendar': {
        const source = await current.connectProviderCalendar(
          accountId,
          'google',
          input.connectionId,
          input.calendarId
        );
        await current.syncCalendar(accountId, source.id);
        return { source };
      }
      case 'configure-outlook':
        await outlook().configure(accountId, {
          clientId: input.clientId,
          clientSecret: input.clientSecret
        });
        return { configured: true };
      case 'authorize-outlook':
        return outlook().begin(accountId, input.connectionId);
      case 'cancel-outlook':
        await outlook().cancel(accountId);
        return { cancelled: true };
      case 'disconnect-outlook':
        await outlook().disconnect(accountId, input.connectionId);
        return { disconnected: true };
      case 'connect-outlook-calendar': {
        const source = await current.connectProviderCalendar(
          accountId,
          'outlook',
          input.connectionId,
          input.calendarId
        );
        await current.syncCalendar(accountId, source.id);
        return { source };
      }
      case 'configure-dingtalk':
        await dingtalk().configure(accountId, {
          clientId: input.clientId,
          clientSecret: input.clientSecret
        });
        return { configured: true };
      case 'authorize-dingtalk':
        return dingtalk().begin(accountId, input.connectionId);
      case 'cancel-dingtalk':
        await dingtalk().cancel(accountId);
        return { cancelled: true };
      case 'disconnect-dingtalk':
        await dingtalk().disconnect(accountId, input.connectionId);
        return { disconnected: true };
      case 'connect-dingtalk-calendar': {
        const source = await current.connectProviderCalendar(
          accountId,
          'dingtalk',
          input.connectionId,
          input.calendarId
        );
        await current.syncCalendar(accountId, source.id);
        return { source };
      }
      case 'authorize-calendar':
        return current.systemCalendars(accountId, true);
      case 'connect-calendar': {
        const source = await current.connectSystemCalendar(accountId, input.calendarId);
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
      case 'prepare-meeting':
        return current.prepareMeeting(accountId, input.eventId);
      case 'launch-meeting':
        return current.launchMeeting(accountId, input.eventId, input.sessionId);
    }
  });
}
