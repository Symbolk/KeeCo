import { expect, it, vi } from 'vitest';
import type { SystemCalendarEvent, SystemCalendarPort } from '@keeco/contracts';
import { HostKeyProvider } from '../apps/api/src/host-key-provider.js';
import { createCalendarPager } from '../apps/desktop/src/system-calendar.js';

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
it('pages one immutable native snapshot within the control-channel bound and binds cursors', async () => {
  let time = 0;
  const read = vi.fn<SystemCalendarPort>(async (request) =>
    request.action === 'status'
      ? { permission: 'granted' }
      : {
          permission: 'granted',
          events: Array.from({ length: 30 }, (_, index) =>
            event({ externalId: `external-${index}`, text: '中'.repeat(4000) })
          )
        }
  );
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
  expect(read.mock.calls.filter(([request]) => request.action === 'read')).toHaveLength(1);
  const expired = await port(request);
  time = 60_001;
  await expect(port({ ...request, cursor: expired.cursor! })).rejects.toThrow('过期');
});

it('refuses cached native pages after OS permission revocation and invalidates their cursors', async () => {
  let allowed = true;
  const port = createCalendarPager(async (request) => {
    if (request.action === 'status') return { permission: allowed ? 'granted' : 'denied' };
    return {
      permission: 'granted',
      events: Array.from({ length: 30 }, (_, index) =>
        event({ externalId: `external-${index}`, text: '中'.repeat(4000) })
      )
    };
  });
  const request = {
    action: 'read' as const,
    calendarId: 'os-calendar',
    from: clock,
    to: '2026-11-22T04:00:00.000Z'
  };
  const first = await port(request);
  expect(first.cursor).toBeTruthy();
  allowed = false;
  expect(await port({ ...request, cursor: first.cursor! })).toEqual({ permission: 'denied' });
  allowed = true;
  await expect(port({ ...request, cursor: first.cursor! })).rejects.toThrow('过期');
});

it('does not return a snapshot if OS permission changes while the helper reads it', async () => {
  const port = createCalendarPager(async (request) =>
    request.action === 'status'
      ? { permission: 'denied' }
      : { permission: 'granted', events: [event()] }
  );
  expect(
    await port({
      action: 'read',
      calendarId: 'os-calendar',
      from: clock,
      to: '2026-11-22T04:00:00.000Z'
    })
  ).toEqual({ permission: 'denied' });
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
