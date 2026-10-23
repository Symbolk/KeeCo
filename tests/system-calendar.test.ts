import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newEntityId } from '@keeco/ids';
import type {
  SystemCalendarEvent,
  SystemCalendarPort,
  SystemCalendarReply
} from '@keeco/contracts';
import { SqliteDatabase } from '@keeco/storage/local';
import {
  createAgendaService,
  createSqliteAgendaStore
} from '@keeco/plugins/builtin/meeting-agenda';
import { HostKeyProvider } from '../apps/api/src/host-key-provider.js';
import { createCalendarPager } from '../apps/desktop/src/system-calendar.js';

const clean: (() => Promise<unknown>)[] = [];
afterEach(async () => {
  for (const close of clean.splice(0).reverse()) await close();
});
const clock = '2026-10-22T04:00:00.000Z';
const event = (change: Partial<SystemCalendarEvent> = {}): SystemCalendarEvent => ({
  externalId: 'external-calendar-item|instance-A',
  title: '同步会议',
  text: 'https://meet.google.com/abc-defg-hij',
  startsAt: '2026-10-22T04:05:00.000Z',
  endsAt: '2026-10-22T05:00:00.000Z',
  revisionAt: '2026-10-22T03:00:00.000Z',
  status: 'scheduled',
  allDay: false,
  ...change
});
async function world() {
  const directory = await mkdtemp(join(tmpdir(), 'keeco-calendar-test-'));
  clean.push(() => rm(directory, { recursive: true, force: true }));
  const db = await SqliteDatabase.open(join(directory, 'isolated.sqlite'));
  clean.push(() => db.close());
  await db.query('CREATE TABLE identity_accounts(id TEXT PRIMARY KEY)', []);
  const account = newEntityId();
  await db.query('INSERT INTO identity_accounts(id) VALUES(?)', [account]);
  let current = account;
  const read = vi.fn<SystemCalendarPort>(async (request) =>
    request.action === 'read'
      ? { permission: 'granted', events: [event()] }
      : {
          permission: 'granted',
          calendars: [{ id: 'os-calendar', title: '工作日历', account: '系统账号' }]
        }
  );
  const store = await createSqliteAgendaStore(db);
  const service = createAgendaService({
    store,
    systemCalendar: read,
    now: () => new Date(clock),
    validateAccount: async (id) => {
      if (id !== current) throw new Error('account revoked');
    }
  });
  const source = await service.connectSystemCalendar(account, 'os-calendar');
  return {
    service,
    source,
    store,
    read,
    account,
    switchAccount: () => {
      current = newEntityId();
    }
  };
}

it('batch-connects idempotently, reports partial failure, starts sync and respects later disable', async () => {
  const { service, source, account, store, read } = await world();
  const discovery = await service.discoverCalendars(account);
  expect(discovery.calendars[0]).toMatchObject({ sourceId: source.id, enabled: true });
  await service.setEnabled(account, source.id, false);
  const references = [{ provider: 'system-calendar' as const, calendarId: 'os-calendar' }];
  const result = await service.connectCalendars(account, [...references, ...references, { provider: 'system-calendar', calendarId: 'missing' }]);
  expect(result.results).toHaveLength(2);
  expect(result.results[0]?.sourceId).toBe(source.id);
  expect(result.results[1]?.error).toBeTruthy();
  await vi.waitFor(async () => expect((await store.events(account))[0]?.title).toBe('同步会议'));
  expect(await store.sources(account)).toHaveLength(1);
  const id = (await store.events(account))[0]!.id;
  await service.connectCalendars(account, references);
  await vi.waitFor(async () => expect((await store.sources(account))[0]?.connection).toBe('connected'));
  expect((await store.events(account))[0]!.id).toBe(id);
  await service.setEnabled(account, source.id, false);
  read.mockClear();
  await service.syncCalendars(account);
  expect(read).not.toHaveBeenCalled();
  await expect(service.connectCalendars(account, [])).rejects.toThrow('1–32');
});

it('syncs actual SQLite state idempotently and distinguishes absence, cancellation and all-day events', async () => {
  const { service, source, account, read, store } = await world();
  await service.syncCalendar(account, source.id);
  const first = (await store.events(account))[0]!;
  expect(first.evidence).toBe('calendar');
  expect(first.joinUrl).toBe('https://meet.google.com/abc-defg-hij');
  expect((await service.due(account)).map((item) => item.id)).toEqual([first.id]);
  expect((await service.connectSystemCalendar(account, 'os-calendar')).id).toBe(source.id);
  expect(await service.due(account)).toEqual([]); // Reconnect needs a fresh complete snapshot.
  read.mockResolvedValue({ permission: 'granted', events: [] });
  await service.syncCalendar(account, source.id);
  expect((await store.events(account))[0]).toMatchObject({
    id: first.id,
    status: 'scheduled',
    calendarMissing: true
  });
  expect(await service.due(account)).toEqual([]);
  await expect(service.join(account, first.id)).rejects.toThrow('同步范围');
  // Identical provider revision reappears after deletion/move: current snapshot wins.
  read.mockResolvedValue({ permission: 'granted', events: [event()] });
  await service.syncCalendar(account, source.id);
  expect((await store.events(account))[0]).toMatchObject({ id: first.id, calendarMissing: false });
  read.mockResolvedValue({ permission: 'granted', events: [event({ allDay: true })] });
  await service.syncCalendar(account, source.id);
  expect(await service.due(account)).toEqual([]);
  read.mockResolvedValue({ permission: 'granted', events: [event({ status: 'cancelled' })] });
  await service.syncCalendar(account, source.id);
  expect((await store.events(account))[0]?.status).toBe('cancelled');
});

it('does not apply incomplete pages or treat revoked permission as an empty calendar', async () => {
  const { service, source, account, read, store } = await world();
  await service.syncCalendar(account, source.id);
  read
    .mockResolvedValueOnce({
      permission: 'granted',
      events: [event({ title: '未完成更新' })],
      cursor: 'a'.repeat(48)
    })
    .mockResolvedValueOnce({ permission: 'denied' });
  await expect(service.syncCalendar(account, source.id)).rejects.toThrow('授权');
  expect((await store.events(account))[0]).toMatchObject({
    title: '同步会议',
    calendarMissing: false
  });
  expect((await store.sources(account))[0]?.connection).toBe('error');
  expect(await service.due(account)).toEqual([]);
  read.mockResolvedValue({ permission: 'granted', events: [event()] });
  await service.syncCalendar(account, source.id);
  expect((await store.sources(account))[0]).toMatchObject({
    connection: 'connected',
    lastSyncedAt: clock
  });
});

it.each(['disable-enable', 'account', 'unload'])(
  'rejects late snapshots after %s',
  async (change) => {
    const { service, source, account, read, store, switchAccount } = await world();
    let finish!: (value: SystemCalendarReply) => void;
    read.mockImplementation((request) =>
      request.action === 'read'
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve({ permission: 'granted' })
    );
    const work = service.syncCalendar(account, source.id);
    const rejected = expect(work).rejects.toThrow();
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    if (change === 'disable-enable') {
      await service.setEnabled(account, source.id, false);
      await service.setEnabled(account, source.id, true);
    } else if (change === 'account') switchAccount();
    else service.dispose();
    finish({ permission: 'granted', events: [event()] });
    await rejected;
    expect(await store.events(account)).toEqual([]);
  }
);

it('pages one immutable native snapshot within the control-channel bound and binds cursors', async () => {
  let time = 0;
  const read = vi.fn<SystemCalendarPort>(async () => ({
    permission: 'granted',
    events: Array.from({ length: 30 }, (_, index) =>
      event({ externalId: `external-${index}`, text: '中'.repeat(4000) })
    )
  }));
  const port = createCalendarPager(read, () => time);
  const request = {
    action: 'read' as const,
    calendarId: 'os-calendar',
    from: clock,
    to: '2026-11-22T04:00:00.000Z'
  };
  const first = await port(request);
  expect(first.cursor).toBeTruthy();
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(64 * 1024);
  await expect(port({ ...request, calendarId: 'another', cursor: first.cursor! })).rejects.toThrow(
    '过期'
  );
  let page = first;
  const ids = first.events!.map((item) => item.externalId);
  while (page.cursor) {
    page = await port({ ...request, cursor: page.cursor });
    expect(Buffer.byteLength(JSON.stringify(page))).toBeLessThan(64 * 1024);
    ids.push(...page.events!.map((item) => item.externalId));
  }
  expect(ids).toHaveLength(30);
  expect(new Set(ids).size).toBe(30);
  expect(read).toHaveBeenCalledOnce();
  const expired = await port(request);
  time = 60_001;
  await expect(port({ ...request, cursor: expired.cursor! })).rejects.toThrow('过期');
});

it('negotiates old hosts and sends typed requests on an independent permission channel', async () => {
  const transport = { request: vi.fn(async () => ({})), close: vi.fn(async () => {}) };
  const permission = {
    request: vi.fn(async () => ({ permission: 'granted' })),
    close: vi.fn(async () => {})
  };
  const provider = new HostKeyProvider({ transport, projectTransport: () => permission });
  expect(await provider.systemCalendar({ action: 'status' })).toEqual({
    permission: 'unavailable'
  });
  expect(permission.request).not.toHaveBeenCalled();
  transport.request.mockResolvedValue({ systemCalendar: true });
  expect(await provider.systemCalendar({ action: 'authorize' })).toEqual({ permission: 'granted' });
  expect(permission.request).toHaveBeenCalledWith(
    'agenda.calendar',
    { request: { action: 'authorize' } },
    185000
  );
  expect(permission.close).toHaveBeenCalledOnce();
  permission.request.mockResolvedValue({ permission: 'invalid' });
  await expect(provider.systemCalendar({ action: 'status' })).rejects.toThrow();
  expect(permission.close).toHaveBeenCalledTimes(2);
});
