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
  createGoogleCalendarApi,
  createGoogleCalendarConnector,
  createGoogleAuth,
  createFeishuAuth,
  createAgendaService,
  createSqliteAgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';

const clean: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const action of clean.splice(0).reverse()) await action();
});
const config = {
  clientId: 'isolated-google.apps.googleusercontent.com',
  clientSecret: 'isolated-google-secret'
};
async function world(product = false) {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-google-'));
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
  let subject = 'google-subject',
    refreshFailure = '',
    pageFailure = false,
    duplicate = false;
  let cancelled = false,
    omitScope = false;
  const fetcher = vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.redirect).toBe('error');
    if (url.origin === 'https://oauth2.googleapis.com') {
      expect(url.pathname).toBe('/token');
      expect(init?.method).toBe('POST');
      const body = new URLSearchParams(String(init?.body));
      const refresh = body.get('grant_type') === 'refresh_token';
      if (refresh && refreshFailure)
        return Response.json(
          { error: refreshFailure },
          { status: refreshFailure === 'invalid_grant' ? 400 : 503 }
        );
      return Response.json({
        access_token: 'isolated-google-access',
        expires_in: 3600,
        ...(!refresh ? { refresh_token: 'isolated-google-refresh' } : {}),
        ...(!refresh && !omitScope
          ? {
              scope:
                'openid https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/calendar.readonly'
            }
          : {})
      });
    }
    expect((init?.headers as Record<string, string>).authorization).toBe(
      'Bearer isolated-google-access'
    );
    if (url.origin === 'https://openidconnect.googleapis.com')
      return Response.json({ sub: subject, email: 'calendar@example.test', email_verified: true });
    expect(url.origin).toBe('https://www.googleapis.com');
    if (url.pathname.endsWith('/calendarList'))
      return Response.json({
        kind: 'calendar#calendarList',
        items: [{ id: 'calendar@external', summary: '工作日历', accessRole: 'owner' }],
        ...(duplicate ? { nextPageToken: 'repeat-page' } : {})
      });
    expect(url.pathname).toBe('/calendar/v3/calendars/calendar%40external/events');
    expect(url.searchParams.get('singleEvents')).toBe('true');
    expect(url.searchParams.get('showDeleted')).toBe('true');
    expect(url.searchParams.get('timeZone')).toBe('UTC');
    if (!url.searchParams.has('pageToken'))
      return Response.json({
        kind: 'calendar#events',
        accessRole: 'owner',
        nextPageToken: 'next-page',
        items: []
      });
    if (pageFailure)
      return Response.json({ error: { message: 'secret upstream response' } }, { status: 500 });
    return Response.json({
      kind: 'calendar#events',
      accessRole: 'reader',
      items: [
        cancelled
          ? { id: 'series-instance-1', status: 'cancelled' }
          : {
              id: 'series-instance-1',
              status: 'confirmed',
              summary: 'Google 例会',
              start: { dateTime: '2026-10-22T12:02:00+08:00' },
              end: { dateTime: '2026-10-22T13:00:00+08:00' },
              hangoutLink: 'https://meet.google.com/abc-defg-hij',
              conferenceData: {
                entryPoints: [
                  { entryPointType: 'video', uri: 'https://meet.google.com/abc-defg-hij' }
                ]
              }
            },
        {
          id: 'series-instance-2',
          status: 'confirmed',
          summary: '假期',
          start: { date: '2026-10-23' },
          end: { date: '2026-10-25' }
        },
        { id: 'never-observed', status: 'cancelled' }
      ]
    });
  });
  const api = createGoogleCalendarApi(fetcher, () => now);
  const connections = new ConnectionsService({
    store,
    adapters: [createGoogleCalendarConnector(api)],
    resolveAccountId: async () => current
  });
  clean.push(async () => connections.close());
  const common = {
    store,
    connections,
    actor: async () => ({ ...actor, accountId: current }),
    localOrigin: 'http://127.0.0.1:4310'
  };
  const auth = createGoogleAuth({ ...common, api, ...(product ? { productClientId: config.clientId } : {}) });
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)', []);
  await db.query('INSERT INTO identity_accounts VALUES(?)', [actor.accountId]);
  const agendaStore = await createSqliteAgendaStore(db);
  const agenda = createAgendaService({
    store: agendaStore,
    google: auth,
    now: () => new Date(now),
    validateAccount: async (id) => {
      if (id !== current) throw new Error('changed');
    }
  });
  if (!product) await auth.configure(actor.accountId, config);
  async function authorize(connectionId?: string) {
    const url = new URL((await auth.begin(actor.accountId, connectionId)).authorizeUrl);
    await auth.complete({ code: 'isolated-google-code', state: url.searchParams.get('state') });
    return { url, id: (await auth.status(actor.accountId)).connections[0]!.id };
  }
  return {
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
      subject = 'different-google-subject';
    }
  };
}

it('uses explicit offline read-only consent and encrypted credentials without changing the KeeCo account', async () => {
  const w = await world();
  const { url, id } = await w.authorize();
  expect(url.origin + url.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
  expect(url.searchParams.get('access_type')).toBe('offline');
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  expect(url.searchParams.get('scope')).toBe(
    'openid email https://www.googleapis.com/auth/calendar.readonly'
  );
  expect(url.searchParams.get('redirect_uri')).toBe(
    'http://127.0.0.1:4310/integrations/meeting-agenda/google/callback'
  );
  expect(url.toString()).not.toContain(config.clientSecret);
  const view = (await w.connections.listServices(w.actor.tenantId, w.actor.userId))[0]!;
  expect(view).toMatchObject({
    connectionId: id,
    ownerAccountId: w.actor.accountId,
    accountLabel: 'calendar@example.test'
  });
  const ciphertext = JSON.stringify(
    (await w.db.query('SELECT sealed_payload FROM credential_records', [])).rows
  );
  expect(ciphertext).not.toMatch(/isolated-google-(access|refresh|secret)/);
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
    'google',
    id,
    'calendar@external'
  );
  await w.agenda.syncCalendar(w.actor.accountId, source.id);
  const before = (await w.agenda.snapshot(w.actor.accountId)).events;
  expect(before).toHaveLength(2);
  const meeting = before.find((item) => item.externalId === 'series-instance-1')!;
  expect(meeting.startsAt).toBe('2026-10-22T04:02:00.000Z');
  expect(meeting.joinUrl).toBe('https://meet.google.com/abc-defg-hij');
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
    'google',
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

it('keeps a non-rotating refresh token, does not expire on a transient error, and honors invalid_grant', async () => {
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
  expect(record.credential.refreshToken).toBe('isolated-google-refresh');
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


it('uses a product desktop client without per-user application setup and keeps refresh free of app secrets', async () => {
  const w = await world(true);
  expect(await w.auth.status(w.actor.accountId)).toMatchObject({ configured: true, phase: 'idle' });
  await expect(w.auth.configure(w.actor.accountId, config)).rejects.toMatchObject({ statusCode: 403 });
  const { url, id } = await w.authorize();
  expect(url.searchParams.get('client_id')).toBe(config.clientId);
  expect(url.searchParams.get('code_challenge_method')).toBe('S256');
  w.advance();
  await w.auth.calendars(w.actor.accountId, id);
  const exchanges = w.fetcher.mock.calls.filter(([input]) => String(input).endsWith('/token'));
  expect(exchanges.length).toBeGreaterThanOrEqual(2);
  expect(exchanges.some(([, init]) => new URLSearchParams(String(init?.body)).get('grant_type') === 'refresh_token')).toBe(true);
  for (const [, init] of exchanges) expect(new URLSearchParams(String(init?.body)).has('client_secret')).toBe(false);
});

it('finishes a pending authorization with its original app after the bundled registration changes', async () => {
  const w = await world(true);
  const pending = new URL((await w.auth.begin(w.actor.accountId)).authorizeUrl);
  w.auth.dispose();
  const nextClient = 'isolated-next-product.apps.googleusercontent.com';
  const updated = createGoogleAuth({ ...w.common, api: w.api, productClientId: nextClient });
  await updated.complete({ code: 'isolated-code', state: pending.searchParams.get('state') });
  const exchange = w.fetcher.mock.calls.find(([input]) => String(input).endsWith('/token'))!;
  expect(new URLSearchParams(String(exchange[1]?.body)).get('client_id')).toBe(config.clientId);
  const nextAttempt = new URL((await updated.begin(w.actor.accountId)).authorizeUrl);
  expect(nextAttempt.searchParams.get('client_id')).toBe(nextClient);
  await updated.cancel(w.actor.accountId);
  updated.dispose();
});
