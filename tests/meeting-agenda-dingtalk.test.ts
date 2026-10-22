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
  createDingTalkCalendarApi,
  createDingTalkCalendarConnector,
  createDingTalkAuth,
  createFeishuAuth,
  createAgendaService,
  createSqliteAgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';

const clean: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const action of clean.splice(0).reverse()) await action();
});
const config = {
  clientId: 'dingisolatedapp',
  clientSecret: 'isolated-dingtalk-secret'
};
async function world() {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-dingtalk-'));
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
  let subject = 'dingtalk-subject',
    refreshFailure = '',
    pageFailure = false,
    duplicate = false;
  let cancelled = false,
    denied = false,
    materialized = false,
    missingOrigin = false;
  const calendars = [
    { id: 'upstream-primary', summary: '我的钉钉日历', type: 'primary', privilege: 'owner' },
    { id: 'shared-calendar', summary: '项目日历', type: 'shared', privilege: 'reader' },
    {
      id: 'subscribed-calendar',
      summary: '订阅日历',
      type: 'subscribed',
      privilege: 'VIEW_DETAIL'
    },
    { id: 'busy-calendar', summary: '仅闲忙', type: 'shared', privilege: 'free_busy_reader' },
    { id: 'title-calendar', summary: '仅标题', type: 'shared', privilege: 'title_reader' }
  ];
  const occurrenceKey = JSON.stringify([
    'occurrence',
    'recurring-series',
    '2026-10-22T04:02:00.000Z'
  ]);
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe('https://api.dingtalk.com');
    expect(init?.redirect).toBe('error');
    if (url.pathname === '/v1.0/oauth2/userAccessToken') {
      expect(init?.method).toBe('POST');
      const body = JSON.parse(String(init?.body));
      expect(body.clientId).toBe(config.clientId);
      expect(body.clientSecret).toBe(config.clientSecret);
      expect(body).not.toHaveProperty('code_verifier');
      const refresh = body.grantType === 'refresh_token';
      if (refresh && refreshFailure)
        return Response.json(
          { code: 'upstream_private_error', message: 'secret must not escape' },
          { status: refreshFailure === 'denied' ? 401 : 503 }
        );
      return Response.json({
        accessToken: 'isolated-dingtalk-access',
        expireIn: 3600,
        ...(!refresh ? { refreshToken: 'isolated-dingtalk-refresh' } : {})
      });
    }
    expect((init?.headers as Record<string, string>)['x-acs-dingtalk-access-token']).toBe(
      'isolated-dingtalk-access'
    );
    if (url.pathname === '/v1.0/contact/users/me')
      return Response.json({ openId: subject, unionId: 'verified-union', nick: '我的钉钉' });
    if (denied)
      return Response.json({ code: 'Forbidden', message: 'secret response' }, { status: 403 });
    if (url.pathname === '/v1.0/calendar/users/verified-union/calendars')
      return Response.json({ response: { calendars } });
    if (url.pathname === '/v1.0/calendar/me/calendars/primary/eventsview') {
      expect(url.searchParams.get('maxResults')).toBe('1');
      return Response.json({ events: [], nextToken: null });
    }
    expect(url.pathname).toMatch(
      /^\/v1\.0\/calendar\/users\/verified-union\/calendars\/(primary|shared-calendar|subscribed-calendar)\/eventsview$/
    );
    expect(url.searchParams.get('maxResults')).toBe('100');
    if (!url.searchParams.has('nextToken'))
      return Response.json({ events: [], nextToken: 'next-page' });
    if (pageFailure) return Response.json({ code: 'upstream-private-error' }, { status: 500 });
    return Response.json({
      nextToken: duplicate ? 'next-page' : null,
      events: [
        {
          id: materialized ? 'persisted-instance' : 'virtual-instance',
          seriesMasterId: 'recurring-series',
          ...(!missingOrigin ? { originStart: { dateTime: '2026-10-22T12:02:00+08:00' } } : {}),
          status: cancelled ? 'cancelled' : 'confirmed',
          ...(!cancelled
            ? {
                summary: '钉钉例会',
                start: {
                  dateTime: materialized ? '2026-10-22T12:04:00+08:00' : '2026-10-22T12:02:00+08:00'
                },
                end: { dateTime: '2026-10-22T13:00:00+08:00' },
                onlineMeetingInfo: { url: 'https://meeting.dingtalk.com/j/isolated-meeting' }
              }
            : {})
        },
        {
          id: 'virtual-instance',
          seriesMasterId: 'recurring-series',
          originStart: { dateTime: '2026-10-23T12:02:00+08:00' },
          status: 'confirmed',
          summary: '次日例会',
          start: { dateTime: '2026-10-23T12:02:00+08:00' },
          end: { dateTime: '2026-10-23T13:00:00+08:00' }
        },
        {
          id: 'holiday',
          status: 'confirmed',
          isAllDay: true,
          summary: '假期',
          start: { date: '2026-10-23' },
          end: { date: '2026-10-25' }
        },
        { id: 'never-observed', status: 'cancelled' }
      ]
    });
  });
  const api = createDingTalkCalendarApi(fetcher, () => now);
  const connections = new ConnectionsService({
    store,
    adapters: [createDingTalkCalendarConnector(api)],
    resolveAccountId: async () => current
  });
  clean.push(async () => connections.close());
  const common = {
    store,
    connections,
    actor: async () => ({ ...actor, accountId: current }),
    localOrigin: 'http://127.0.0.1:4310'
  };
  const auth = createDingTalkAuth({ ...common, api });
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)', []);
  await db.query('INSERT INTO identity_accounts VALUES(?)', [actor.accountId]);
  const agendaStore = await createSqliteAgendaStore(db);
  const agenda = createAgendaService({
    store: agendaStore,
    dingtalk: auth,
    now: () => new Date(now),
    validateAccount: async (id) => {
      if (id !== current) throw new Error('changed');
    }
  });
  await auth.configure(actor.accountId, config);
  async function authorize(connectionId?: string) {
    const url = new URL((await auth.begin(actor.accountId, connectionId)).authorizeUrl);
    await auth.complete({
      authCode: 'isolated-dingtalk-code',
      state: url.searchParams.get('state')
    });
    return { url, id: (await auth.status(actor.accountId)).connections[0]!.id };
  }
  return {
    occurrenceKey,
    calendars,
    materialize: () => {
      materialized = true;
    },
    omitOrigin: () => {
      missingOrigin = true;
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
    failPage: (value = true) => {
      pageFailure = value;
    },
    loop: () => {
      duplicate = true;
    },
    refreshFailure: (value: string) => {
      refreshFailure = value;
    },
    denyCalendar: () => {
      denied = true;
    },
    changeSubject: () => {
      subject = 'different-dingtalk-subject';
    }
  };
}

it('uses the documented authCode and read-only consent and encrypted credentials without changing the KeeCo account', async () => {
  const w = await world();
  const { url, id } = await w.authorize();
  expect(url.origin + url.pathname).toBe('https://login.dingtalk.com/oauth2/auth');
  expect(url.searchParams.has('code_challenge')).toBe(false);
  expect(url.searchParams.has('code_challenge_method')).toBe(false);
  expect(url.searchParams.get('scope')).toBe('openid Calendar.Event.Read');
  expect(url.searchParams.get('redirect_uri')).toBe(
    'http://127.0.0.1:4310/integrations/meeting-agenda/dingtalk/callback'
  );
  expect(url.toString()).not.toContain(config.clientSecret);
  const view = (await w.connections.listServices(w.actor.tenantId, w.actor.userId))[0]!;
  expect(view).toMatchObject({
    connectionId: id,
    ownerAccountId: w.actor.accountId,
    accountLabel: '我的钉钉'
  });
  const ciphertext = JSON.stringify(
    (await w.db.query('SELECT sealed_payload FROM credential_records', [])).rows
  );
  expect(ciphertext).not.toMatch(/isolated-dingtalk-(access|refresh|secret)/);
  const old = createFeishuAuth(w.common);
  await old.configure(w.actor.accountId, {
    clientId: 'cli_isolated',
    clientSecret: 'isolated-test-secret'
  });
  const foreign = new URL((await old.begin(w.actor.accountId)).authorizeUrl);
  const pending = new URL((await w.auth.begin(w.actor.accountId)).authorizeUrl);
  await expect(
    w.auth.complete({ state: foreign.searchParams.get('state'), authCode: 'wrong-provider' })
  ).rejects.toThrow();
  await w.auth.cancel(w.actor.accountId);
  await expect(
    w.auth.complete({ state: pending.searchParams.get('state'), authCode: 'cancelled-code' })
  ).rejects.toThrow();
});

it('reads every page including empty pages, preserves recurrence IDs and applies ID-only cancellations', async () => {
  const w = await world();
  const { id } = await w.authorize();
  const source = await w.agenda.connectProviderCalendar(
    w.actor.accountId,
    'dingtalk',
    id,
    'primary'
  );
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const before = (await w.agenda.snapshot(w.actor.accountId)).events;
  expect(before).toHaveLength(3);
  const meeting = before.find((item) => item.externalId === w.occurrenceKey)!;
  expect(meeting.startsAt).toBe('2026-10-22T04:02:00.000Z');
  expect(meeting.joinUrl).toBe('https://meeting.dingtalk.com/j/isolated-meeting');
  expect(
    before.find((item) => item.externalId === JSON.stringify(['event', 'holiday']))?.calendarDates
  ).toEqual({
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
  expect(after).toHaveLength(3);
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
    'dingtalk',
    id,
    'primary'
  );
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const previous = (await w.agenda.snapshot(w.actor.accountId)).events;
  w.failPage();
  await expect(w.agenda.syncCalendar(w.actor.accountId, source.id)).rejects.toThrow();
  expect((await w.agenda.snapshot(w.actor.accountId)).events).toEqual(previous);
  expect(await w.agenda.due(w.actor.accountId)).toEqual([]);
  w.failPage(false);
  w.loop();
  await expect(
    w.auth.read(w.actor.accountId, id, 'primary', '2026-10-22T00:00:00Z', '2026-10-23T00:00:00Z')
  ).rejects.toThrow();
});

it('keeps a non-rotating refresh token, does not expire on a transient error, and expires after a rejected refresh', async () => {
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
  expect(record.credential.refreshToken).toBe('isolated-dingtalk-refresh');
  const refreshes = w.fetcher.mock.calls.filter(
    ([url, init]) =>
      String(url).endsWith('/userAccessToken') &&
      JSON.parse(String(init?.body)).grantType === 'refresh_token'
  );
  expect(refreshes).toHaveLength(2); // one transient failure, one serialized success
  w.advance();
  w.refreshFailure('denied');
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
    w.auth.read(w.actor.accountId, id, 'primary', '2026-10-22T00:00:00Z', '2026-10-23T00:00:00Z')
  ).rejects.toThrow();
  expect(w.fetcher).toHaveBeenCalledTimes(count);
  w.denyCalendar();
  await expect(w.authorize()).rejects.toThrow();
});

it('preserves the native meeting binding when a virtual instance materializes or moves', async () => {
  const w = await world();
  const { id } = await w.authorize();
  const source = await w.agenda.connectProviderCalendar(
    w.actor.accountId,
    'dingtalk',
    id,
    'primary'
  );
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const before = (await w.agenda.snapshot(w.actor.accountId)).events.find(
    (item) => item.externalId === w.occurrenceKey
  )!;
  const sessionId = newEntityId();
  await w.agendaStore.saveEvent(w.actor.accountId, {
    ...before,
    meetingBinding: { sessionId, state: 'ready' }
  });
  w.materialize();
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const after = (await w.agenda.snapshot(w.actor.accountId)).events;
  expect(after).toHaveLength(3);
  expect(after.find((item) => item.id === before.id)).toMatchObject({
    startsAt: '2026-10-22T04:04:00.000Z',
    meetingBinding: { sessionId }
  });
  w.omitOrigin();
  await expect(w.agenda.syncCalendar(w.actor.accountId, source.id)).rejects.toThrow();
  expect((await w.agenda.snapshot(w.actor.accountId)).events).toEqual(after);
});
it('rejects code aliases and replay, without disabling PKCE for other providers', async () => {
  const w = await world();
  const url = new URL((await w.auth.begin(w.actor.accountId)).authorizeUrl);
  const state = url.searchParams.get('state');
  await expect(w.auth.complete({ code: 'wrong-field', state })).rejects.toThrow();
  await expect(
    w.auth.complete({ code: 'conflict', authCode: 'conflict', state })
  ).rejects.toThrow();
  await w.auth.complete({ authCode: 'one-time', state });
  const count = w.fetcher.mock.calls.length;
  await expect(w.auth.complete({ authCode: 'replay', state })).rejects.toThrow();
  expect(w.fetcher).toHaveBeenCalledTimes(count);
});
it.each(['../other', '.', '%2e%2e', 'other/events', 'https://other.invalid', 'x?token=1', 'x\\y'])(
  'refuses unsafe calendar reference %s before any provider call',
  async (calendarId) => {
    const w = await world();
    const { id } = await w.authorize();
    const count = w.fetcher.mock.calls.length;
    await expect(
      w.auth.read(w.actor.accountId, id, calendarId, '2026-10-22T00:00:00Z', '2026-10-23T00:00:00Z')
    ).rejects.toThrow();
    expect(w.fetcher).toHaveBeenCalledTimes(count);
  }
);

it('lists authorized primary, shared and subscribed calendars using only the verified unionId', async () => {
  const w = await world(),
    { id } = await w.authorize();
  expect((await w.auth.calendars(w.actor.accountId, id)).calendars).toEqual([
    { id: 'primary', title: '我的钉钉日历' },
    { id: 'shared-calendar', title: '项目日历' },
    { id: 'subscribed-calendar', title: '订阅日历' }
  ]);
  const count = w.fetcher.mock.calls.length;
  for (const calendarId of ['busy-calendar', 'title-calendar', 'not-listed', 'upstream-primary']) {
    await expect(
      w.auth.read(w.actor.accountId, id, calendarId, '2026-10-22T00:00:00Z', '2026-10-23T00:00:00Z')
    ).rejects.toThrow();
  }
  expect(
    w.fetcher.mock.calls
      .slice(count)
      .every(([url]) => String(url).endsWith('/users/verified-union/calendars'))
  ).toBe(true);
  w.calendars.splice(0);
  expect((await w.auth.calendars(w.actor.accountId, id)).calendars).toEqual([]);
});

it.each(['shared-calendar', 'subscribed-calendar'])(
  'syncs %s independently and preserves its native binding through cancellation and lost access',
  async (calendarId) => {
    const w = await world(),
      { id } = await w.authorize();
    const primary = await w.agenda.connectProviderCalendar(
      w.actor.accountId,
      'dingtalk',
      id,
      'primary'
    );
    const source = await w.agenda.connectProviderCalendar(
      w.actor.accountId,
      'dingtalk',
      id,
      calendarId
    );
    await w.agenda.syncCalendar(w.actor.accountId, primary.id);
    await w.agenda.syncCalendar(w.actor.accountId, source.id);
    const before = (await w.agenda.snapshot(w.actor.accountId)).events;
    expect(before).toHaveLength(6);
    const selected = before.find(
      (item) => item.sourceId === source.id && item.externalId === w.occurrenceKey
    )!;
    const sessionId = newEntityId();
    await w.agendaStore.saveEvent(w.actor.accountId, {
      ...selected,
      meetingBinding: { sessionId, state: 'ready' }
    });
    w.setCancelled();
    await w.agenda.syncCalendar(w.actor.accountId, source.id);
    const cancelled = (await w.agenda.snapshot(w.actor.accountId)).events;
    expect(cancelled.find((item) => item.id === selected.id)).toMatchObject({
      status: 'cancelled',
      meetingBinding: { sessionId }
    });
    expect(
      cancelled.find((item) => item.sourceId === primary.id && item.externalId === w.occurrenceKey)
        ?.status
    ).toBe('scheduled');
    w.calendars.find((item) => item.id === calendarId)!.privilege = 'title_reader';
    const count = w.fetcher.mock.calls.length;
    await expect(w.agenda.syncCalendar(w.actor.accountId, source.id)).rejects.toThrow();
    expect((await w.agenda.snapshot(w.actor.accountId)).events).toEqual(cancelled);
    expect(
      w.fetcher.mock.calls.slice(count).every(([url]) => !String(url).includes('/eventsview'))
    ).toBe(true);
  }
);

it('rejects duplicate calendar IDs instead of ambiguously selecting a calendar', async () => {
  const w = await world(),
    { id } = await w.authorize();
  w.calendars.push({ ...w.calendars[0]!, type: 'shared' });
  await expect(w.auth.calendars(w.actor.accountId, id)).rejects.toThrow();
});

it('stops before fetching events if access is revoked after calendar discovery', async () => {
  const w = await world(),
    { id } = await w.authorize();
  const record = (await w.store.readRecord(w.actor.tenantId, credentialKey('connection', id))) as {
    credential: unknown;
  };
  const before = w.fetcher.mock.calls.length;
  await expect(
    createDingTalkCalendarConnector(w.api).invoke(
      'read-events',
      record.credential,
      { calendarId: 'shared-calendar', from: '2026-10-22T00:00:00Z', to: '2026-10-23T00:00:00Z' },
      {
        authority: {
          ...w.actor,
          connectionId: id,
          lifetime: new AbortController().signal,
          revalidate: async () => {
            if (w.fetcher.mock.calls.length > before) throw new Error('revoked');
          }
        }
      }
    )
  ).rejects.toThrow('revoked');
  expect(w.fetcher.mock.calls.slice(before).map(([url]) => new URL(String(url)).pathname)).toEqual([
    '/v1.0/calendar/users/verified-union/calendars'
  ]);
});

it('rejects oversized and malformed calendar listings without issuing event requests', async () => {
  const w = await world(),
    { id } = await w.authorize();
  w.calendars.splice(
    0,
    w.calendars.length,
    ...Array.from({ length: 129 }, (_, i) => ({
      id: `external-calendar-${i}`,
      summary: '订阅',
      type: 'subscribed',
      privilege: 'reader'
    }))
  );
  await expect(w.auth.calendars(w.actor.accountId, id)).rejects.toThrow();
  w.calendars.splice(1);
  w.calendars[0]!.id = '../escape';
  const count = w.fetcher.mock.calls.length;
  await expect(
    w.auth.read(w.actor.accountId, id, 'primary', '2026-10-22T00:00:00Z', '2026-10-23T00:00:00Z')
  ).rejects.toThrow();
  expect(
    w.fetcher.mock.calls.slice(count).every(([url]) => !String(url).includes('/eventsview'))
  ).toBe(true);
});
