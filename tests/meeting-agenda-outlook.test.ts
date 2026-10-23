import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEntityId } from '@keeco/ids';
import { SqliteDatabase } from '@keeco/storage/local';
import { SqliteCredentialStore, credentialKey } from '@keeco/credentials';
import { SecretsBox, generateMasterKey } from '@keeco/secrets';
import { ConnectionsService } from '@keeco/connections';
import {
  createOutlookCalendarApi,
  createOutlookCalendarConnector,
  createOutlookAuth,
  createFeishuAuth,
  createAgendaService,
  createSqliteAgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';

const clean: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const action of clean.splice(0).reverse()) await action();
});
const config = {
  clientId: '11111111-2222-4333-8444-555555555555',
  clientSecret: 'isolated-outlook-secret'
};
async function world(product = false) {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-outlook-'));
  clean.push(() => rm(directory, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(directory, 'calendar.sqlite'));
  clean.push(() => db.close());
  const store = await SqliteCredentialStore.open(
    db,
    new SecretsBox({ masterKey: generateMasterKey() })
  );
  const actor = { accountId: newEntityId(), tenantId: newEntityId(), userId: newEntityId() };
  let now = Date.parse('2026-10-22T04:00:00Z');
  const current = actor.accountId;
  let subject = 'outlook-subject',
    refreshFailure = '',
    pageFailure = false,
    duplicate = false;
  let cancelled = false,
    omitScope = false;
  let unsafeNext = '',
    changedAllDay = false;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.redirect).toBe('error');
    if (url.origin === 'https://login.microsoftonline.com') {
      expect(url.pathname).toBe('/common/oauth2/v2.0/token');
      expect(init?.method).toBe('POST');
      const body = new URLSearchParams(String(init?.body));
      const refresh = body.get('grant_type') === 'refresh_token';
      if (refresh && refreshFailure)
        return Response.json(
          { error: refreshFailure },
          { status: refreshFailure === 'invalid_grant' ? 400 : 503 }
        );
      return Response.json({
        access_token: 'isolated-outlook-access',
        expires_in: 3600,
        refresh_token: refresh ? 'isolated-outlook-rotated' : 'isolated-outlook-refresh',
        ...(!refresh && !omitScope ? { scope: 'openid profile Calendars.Read' } : {})
      });
    }
    expect(url.origin).toBe('https://graph.microsoft.com');
    expect((init?.headers as Record<string, string>).authorization).toBe(
      'Bearer isolated-outlook-access'
    );
    if (url.pathname === '/oidc/userinfo')
      return Response.json({ sub: subject, name: '测试 Microsoft 账号' });
    expect((init?.headers as Record<string, string>).Prefer).toContain('IdType="ImmutableId"');
    if (url.pathname === '/v1.0/me/calendars')
      return Response.json({
        value: [{ id: 'calendar@external', name: '工作日历' }],
        ...(duplicate ? { '@odata.nextLink': url.href } : {})
      });
    if (url.pathname.endsWith('/events/series-instance-2')) {
      expect((init?.headers as Record<string, string>).Prefer).toContain(
        'outlook.timezone="China Standard Time"'
      );
      return Response.json({
        id: 'series-instance-2',
        changeKey: changedAllDay ? 'changed' : 'all-day-version',
        isAllDay: true,
        isCancelled: false,
        start: { dateTime: '2026-10-23T00:00:00.0000000', timeZone: 'China Standard Time' },
        end: { dateTime: '2026-10-25T00:00:00.0000000', timeZone: 'China Standard Time' }
      });
    }
    expect(url.pathname).toBe('/v1.0/me/calendars/calendar%40external/calendarView');
    expect((init?.headers as Record<string, string>).Prefer).toContain('outlook.timezone="UTC"');
    expect(url.searchParams.has('startDateTime')).toBe(true);
    if (!url.searchParams.has('$skiptoken')) {
      url.searchParams.set('$skiptoken', 'opaque-next');
      return Response.json({ value: [], '@odata.nextLink': unsafeNext || url.href });
    }
    if (pageFailure)
      return Response.json({ error: { message: 'secret upstream response' } }, { status: 500 });
    return Response.json({
      value: [
        cancelled
          ? { id: 'series-instance-1', isCancelled: true }
          : {
              id: 'series-instance-1',
              type: 'occurrence',
              isCancelled: false,
              subject: 'Outlook 例会',
              start: { dateTime: '2026-10-22T04:02:00.0000000', timeZone: 'UTC' },
              end: { dateTime: '2026-10-22T05:00:00.0000000', timeZone: 'UTC' },
              onlineMeeting: {
                joinUrl: 'https://teams.microsoft.com/l/meetup-join/isolated-meeting/0'
              }
            },
        {
          id: 'series-instance-2',
          isCancelled: false,
          isAllDay: true,
          subject: '假期',
          changeKey: 'all-day-version',
          originalStartTimeZone: 'China Standard Time',
          start: { dateTime: '2026-10-22T16:00:00.0000000', timeZone: 'UTC' },
          end: { dateTime: '2026-10-24T16:00:00.0000000', timeZone: 'UTC' }
        },
        { id: 'never-observed', isCancelled: true }
      ]
    });
  });
  const api = createOutlookCalendarApi(fetcher, () => now);
  const connections = new ConnectionsService({
    store,
    adapters: [createOutlookCalendarConnector(api)],
    resolveAccountId: async () => current
  });
  clean.push(async () => connections.close());
  const common = {
    store,
    connections,
    actor: async () => ({ ...actor, accountId: current }),
    localOrigin: 'http://127.0.0.1:4310'
  };
  const auth = createOutlookAuth({ ...common, api, ...(product ? { productClientId: config.clientId } : {}) });
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)', []);
  await db.query('INSERT INTO identity_accounts VALUES(?)', [actor.accountId]);
  const agendaStore = await createSqliteAgendaStore(db);
  const agenda = createAgendaService({
    store: agendaStore,
    outlook: auth,
    now: () => new Date(now),
    validateAccount: async (id) => {
      if (id !== current) throw new Error('changed');
    }
  });
  if (!product) await auth.configure(actor.accountId, config);
  async function authorize(connectionId?: string) {
    const url = new URL((await auth.begin(actor.accountId, connectionId)).authorizeUrl);
    await auth.complete({ code: 'isolated-outlook-code', state: url.searchParams.get('state') });
    return { url, id: (await auth.status(actor.accountId)).connections[0]!.id };
  }
  return {
    unsafeNext: (value: string) => {
      unsafeNext = value;
    },
    changeAllDay: () => {
      changedAllDay = true;
    },
    auth,
    common,
    actor,
    connections,
    db,
    store,
    api,
    fetcher,
    agenda,
    agendaStore,
    authorize,
    advance: () => {
      now += 3600_000;
    },
    setCancelled: () => {
      cancelled = true;
    },
    failPage: () => {
      pageFailure = true;
    },
    loop: () => {
      duplicate = true;
    },
    refreshFailure: (value: string) => {
      refreshFailure = value;
    },
    omitScope: () => {
      omitScope = true;
    },
    changeSubject: () => {
      subject = 'different-outlook-subject';
    }
  };
}

it('uses explicit offline read-only consent and encrypted credentials without changing the KeeCo account', async () => {
  const w = await world();
  const { url, id } = await w.authorize();
  expect(url.origin + url.pathname).toBe(
    'https://login.microsoftonline.com/common/oauth2/v2.0/authorize'
  );
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('scope')).toBe(
    'openid profile offline_access https://graph.microsoft.com/Calendars.Read'
  );
  expect(url.searchParams.get('redirect_uri')).toBe(
    'http://127.0.0.1:4310/integrations/meeting-agenda/outlook/callback'
  );
  expect(url.toString()).not.toContain(config.clientSecret);
  const view = (await w.connections.listServices(w.actor.tenantId, w.actor.userId))[0]!;
  expect(view).toMatchObject({
    connectionId: id,
    ownerAccountId: w.actor.accountId,
    accountLabel: '测试 Microsoft 账号'
  });
  const ciphertext = JSON.stringify(
    (await w.db.query('SELECT sealed_payload FROM credential_records', [])).rows
  );
  expect(ciphertext).not.toMatch(/isolated-outlook-(access|refresh|secret)/);
  const old = createFeishuAuth(w.common);
  await old.configure(w.actor.accountId, {
    clientId: 'cli_isolated',
    clientSecret: 'isolated-test-secret'
  });
  const foreign = new URL((await old.begin(w.actor.accountId)).authorizeUrl);
  const pending = new URL((await w.auth.begin(w.actor.accountId)).authorizeUrl);
  await expect(
    w.auth.complete({ state: foreign.searchParams.get('state'), code: 'wrong-provider' })
  ).rejects.toThrow();
  await w.auth.cancel(w.actor.accountId);
  await expect(
    w.auth.complete({ state: pending.searchParams.get('state'), code: 'cancelled-code' })
  ).rejects.toThrow();
});

it('reads every page including empty pages, preserves recurrence IDs and applies ID-only cancellations', async () => {
  const w = await world();
  const { id } = await w.authorize();
  const source = await w.agenda.connectProviderCalendar(
    w.actor.accountId,
    'outlook',
    id,
    'calendar@external'
  );
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const before = (await w.agenda.snapshot(w.actor.accountId)).events;
  expect(before).toHaveLength(2);
  const meeting = before.find((item) => item.externalId === 'series-instance-1')!;
  expect(meeting.startsAt).toBe('2026-10-22T04:02:00.000Z');
  expect(meeting.joinUrl).toBe('https://teams.microsoft.com/l/meetup-join/isolated-meeting/0');
  expect(before.find((item) => item.externalId === 'series-instance-2')?.calendarDates).toEqual({
    start: '2026-10-23',
    end: '2026-10-25'
  });
  expect((await w.agenda.due(w.actor.accountId)).map((item) => item.id)).toEqual([meeting.id]);
  const sessionId = newEntityId();
  await w.agendaStore.saveEvent(w.actor.accountId, {
    ...meeting,
    meetingBinding: { sessionId, state: 'ready' }
  });
  w.setCancelled();
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const after = (await w.agenda.snapshot(w.actor.accountId)).events;
  expect(after).toHaveLength(2);
  expect(after.find((item) => item.id === meeting.id)).toMatchObject({
    status: 'cancelled',
    calendarMissing: false,
    meetingBinding: { sessionId }
  });
  expect(await w.agenda.due(w.actor.accountId)).toEqual([]);
});

it('retains the prior snapshot on a failed later page and rejects repeated cursors', async () => {
  const w = await world();
  const { id } = await w.authorize();
  const source = await w.agenda.connectProviderCalendar(
    w.actor.accountId,
    'outlook',
    id,
    'calendar@external'
  );
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const previous = (await w.agenda.snapshot(w.actor.accountId)).events;
  w.failPage();
  await expect(w.agenda.syncCalendar(w.actor.accountId, source.id)).rejects.toThrow();
  expect((await w.agenda.snapshot(w.actor.accountId)).events).toEqual(previous);
  expect(await w.agenda.due(w.actor.accountId)).toEqual([]);
  w.loop();
  await expect(w.auth.calendars(w.actor.accountId, id)).rejects.toThrow();
});

it('persists the rotated refresh token, does not expire on a transient error, and honors invalid_grant', async () => {
  const w = await world();
  const { id } = await w.authorize();
  w.advance();
  w.refreshFailure('server_error');
  await expect(w.auth.calendars(w.actor.accountId, id)).rejects.toThrow();
  expect((await w.auth.status(w.actor.accountId)).connections[0]?.status).toBe('active');
  w.refreshFailure('');
  await Promise.all([
    w.auth.calendars(w.actor.accountId, id),
    w.auth.calendars(w.actor.accountId, id)
  ]);
  const record = (await w.store.readRecord(w.actor.tenantId, credentialKey('connection', id))) as {
    credential: { refreshToken: string };
  };
  expect(record.credential.refreshToken).toBe('isolated-outlook-rotated');
  const refreshes = w.fetcher.mock.calls.filter(
    ([url, init]) =>
      String(url).endsWith('/token') && String(init?.body).includes('grant_type=refresh_token')
  );
  expect(refreshes).toHaveLength(2); // one transient failure, one serialized success
  w.advance();
  w.refreshFailure('invalid_grant');
  await expect(w.auth.calendars(w.actor.accountId, id)).rejects.toThrow();
  expect((await w.auth.status(w.actor.accountId)).connections[0]?.status).toBe('expired');
  w.refreshFailure('');
  await w.authorize(id);
  expect((await w.auth.status(w.actor.accountId)).connections.map((item) => item.id)).toEqual([id]);
  w.changeSubject();
  await expect(w.authorize(id)).rejects.toThrow();
});

it('refuses insufficient consent and stops all reads after local revocation', async () => {
  const w = await world();
  const { id } = await w.authorize();
  await w.auth.disconnect(w.actor.accountId, id);
  const count = w.fetcher.mock.calls.length;
  await expect(
    w.auth.read(
      w.actor.accountId,
      id,
      'calendar@external',
      '2026-10-22T00:00:00Z',
      '2026-10-23T00:00:00Z'
    )
  ).rejects.toThrow();
  expect(w.fetcher).toHaveBeenCalledTimes(count);
  w.omitScope();
  await expect(w.authorize()).rejects.toThrow();
});

it.each([
  'https://attacker.example/v1.0/me/calendars/calendar%40external/calendarView',
  'https://graph.microsoft.com/v1.0/users/other/calendarView',
  'https://graph.microsoft.com/v1.0/me/calendars/other/calendarView',
  'https://graph.microsoft.com/v1.0/me/calendars/calendar%40external/calendarView?$expand=attachments'
])('rejects untrusted nextLink before forwarding the credential: %s', async (next) => {
  const w = await world();
  const { id } = await w.authorize();
  w.unsafeNext(next);
  await expect(
    w.auth.read(
      w.actor.accountId,
      id,
      'calendar@external',
      '2026-10-22T00:00:00Z',
      '2026-10-23T00:00:00Z'
    )
  ).rejects.toThrow();
  expect(w.fetcher.mock.calls.some(([url]) => String(url) === next)).toBe(false);
});
it('rejects an all-day occurrence that changed between the UTC snapshot and original-zone read', async () => {
  const w = await world();
  const { id } = await w.authorize();
  const source = await w.agenda.connectProviderCalendar(
    w.actor.accountId,
    'outlook',
    id,
    'calendar@external'
  );
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const before = (await w.agenda.snapshot(w.actor.accountId)).events;
  w.changeAllDay();
  await expect(w.agenda.syncCalendar(w.actor.accountId, source.id)).rejects.toThrow();
  expect((await w.agenda.snapshot(w.actor.accountId)).events).toEqual(before);
});

it.each(['.', '..'])(
  'rejects a path-segment calendar reference without sending a request: %s',
  async (calendarId) => {
    const w = await world();
    const { id } = await w.authorize();
    const calls = w.fetcher.mock.calls.length;
    await expect(
      w.auth.read(w.actor.accountId, id, calendarId, '2026-10-22T00:00:00Z', '2026-10-23T00:00:00Z')
    ).rejects.toThrow();
    expect(w.fetcher).toHaveBeenCalledTimes(calls);
  }
);


it('uses a product desktop client without per-user application setup and keeps refresh free of app secrets', async () => {
  const w = await world(true);
  expect(await w.auth.status(w.actor.accountId)).toMatchObject({ configured: true, phase: 'idle' });
  await expect(w.auth.configure(w.actor.accountId, config)).rejects.toMatchObject({ statusCode: 403 });
  const { url, id } = await w.authorize();
  expect(url.searchParams.get('client_id')).toBe(config.clientId);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(new URL(url.searchParams.get('redirect_uri')!).hostname).toBe('localhost');
  w.advance();
  await w.auth.calendars(w.actor.accountId, id);
  const exchanges = w.fetcher.mock.calls.filter(([input]) => String(input).endsWith('/token'));
  expect(exchanges.length).toBeGreaterThanOrEqual(2);
  expect(exchanges.some(([, init]) => new URLSearchParams(String(init?.body)).get('grant_type') === 'refresh_token')).toBe(true);
  for (const [, init] of exchanges) expect(new URLSearchParams(String(init?.body)).has('client_secret')).toBe(false);
});
