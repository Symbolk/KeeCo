import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import type { AgendaReminderBatch } from '@keeco/contracts';
import {
  AgendaNotifications,
  parseAgendaReminderBatch
} from '../apps/desktop/src/agenda-notifications.js';
import { HostKeyProvider } from '../apps/api/src/host-key-provider.js';

class Notification extends EventEmitter {
  show = vi.fn();
  close = vi.fn();
}
const batch = (): AgendaReminderBatch => ({
  accountId: newEntityId(),
  reminders: [
    {
      eventId: newEntityId(),
      revision: 'a'.repeat(64),
      title: '方案评审',
      startsAt: '2026-10-22T10:00:00.000Z',
      announce: true
    }
  ]
});
function world() {
  let now = 1000;
  const notifications: Notification[] = [];
  const open = vi.fn();
  const create = vi.fn(() => {
    const notification = new Notification();
    notifications.push(notification);
    return notification;
  });
  const native = new AgendaNotifications({ supported: () => true, create, open, now: () => now });
  return {
    native,
    notifications,
    open,
    create,
    time(value: number) {
      now = value;
    }
  };
}
it('requires bounded UUID v7 event references and cannot carry a URL, script or native path', () => {
  const input = batch();
  expect(parseAgendaReminderBatch(input)).toEqual(input);
  for (const value of [
    { ...input, url: 'file:///etc/passwd' },
    { ...input, accountId: null },
    { ...input, reminders: [{ ...input.reminders[0], eventId: 'other-id' }] },
    { ...input, reminders: [{ ...input.reminders[0], title: 'x'.repeat(501) }] },
    { ...input, reminders: [{ ...input.reminders[0], startsAt: 'tomorrow' }] },
    { ...input, reminders: [{ ...input.reminders[0], path: '/session/arbitrary' }] },
    { ...input, reminders: [input.reminders[0], input.reminders[0]] },
    { ...input, reminders: Array.from({ length: 33 }, () => batch().reminders[0]) }
  ])
    expect(parseAgendaReminderBatch(value)).toBeNull();
});
it('acknowledges only native show, deduplicates heartbeats and replaces changed reminders', () => {
  const w = world(),
    input = batch();
  expect(w.native.sync(input).shown).toEqual([]);
  w.native.sync(input);
  expect(w.create).toHaveBeenCalledOnce();
  w.notifications[0]!.emit('show');
  expect(w.native.sync(input).shown).toEqual([
    { eventId: input.reminders[0]!.eventId, revision: input.reminders[0]!.revision }
  ]);
  w.notifications[0]!.emit('click');
  expect(w.open).toHaveBeenCalledWith(input.reminders[0]!.eventId);
  const changed = { ...input, reminders: [{ ...input.reminders[0]!, revision: 'b'.repeat(64) }] };
  w.native.sync(changed);
  expect(w.notifications[0]!.close).toHaveBeenCalledOnce();
  expect(w.create).toHaveBeenCalledTimes(2);
  w.open.mockClear();
  w.notifications[0]!.emit('click');
  expect(w.open).not.toHaveBeenCalled();
  w.native.sync({ accountId: input.accountId, reminders: [] });
  w.notifications[1]!.emit('click');
  expect(w.open).not.toHaveBeenCalled();
});
it('clears stale account and expired notifications and does not replay durable receipts after restart', () => {
  const w = world(),
    input = batch();
  w.native.sync(input);
  w.native.sync({ ...input, accountId: newEntityId() });
  w.notifications[0]!.emit('click');
  expect(w.open).not.toHaveBeenCalled();
  w.time(61_001);
  w.notifications[1]!.emit('click');
  expect(w.open).not.toHaveBeenCalled();
  expect(w.notifications[1]!.close).toHaveBeenCalledOnce();
  w.native.sync({
    ...input,
    reminders: input.reminders.map((item) => ({ ...item, announce: false }))
  });
  expect(w.create).toHaveBeenCalledTimes(2);
  w.native.dispose();
  expect(w.native.sync(input).supported).toBe(false);
});
it('exposes failures and bounds retries when the OS rejects or never acknowledges display', () => {
  const w = world(),
    input = batch();
  w.native.sync(input);
  w.notifications[0]!.emit('failed');
  expect(w.native.sync(input).failed).toHaveLength(1);
  for (let tick = 1; tick < 20; tick++) {
    w.time(1000 + tick * 15_000);
    w.native.sync(input);
  }
  expect(w.create).toHaveBeenCalledOnce();
  w.time(301_000);
  w.native.sync(input);
  expect(w.create).toHaveBeenCalledTimes(2);
  w.time(316_000);
  expect(w.native.sync(input).failed).toHaveLength(1);
  expect(w.native.sync(input).shown).toEqual([]);
});
it('negotiates with older desktop hosts before sending a new operation', async () => {
  const request = vi.fn(async () => ({ protocol: 1 }));
  const provider = new HostKeyProvider({ transport: { request, close: async () => {} } });
  expect(await provider.syncAgendaReminders(batch())).toEqual({
    supported: false,
    shown: [],
    failed: []
  });
  await provider.syncAgendaReminders(batch());
  expect(request).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledWith('host.info', {}, expect.any(Number));
});
it('rejects malformed native receipts and propagates only the bounded result', async () => {
  const request = vi
    .fn()
    .mockResolvedValueOnce({ agendaReminders: true })
    .mockResolvedValueOnce({ supported: true, shown: [], failed: [] })
    .mockResolvedValueOnce({ supported: true, shown: ['forged'], failed: [] });
  const provider = new HostKeyProvider({ transport: { request, close: async () => {} } });
  expect((await provider.syncAgendaReminders(batch())).supported).toBe(true);
  await expect(provider.syncAgendaReminders(batch())).rejects.toThrow(
    'Invalid agenda notification receipt'
  );
});
