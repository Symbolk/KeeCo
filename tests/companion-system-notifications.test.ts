import { EventEmitter } from 'node:events';
import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { companionNotificationBatchSchema, companionTaskAllows } from '@keeco/contracts';
import { CompanionSystemNotifications } from '../apps/desktop/src/companion-notifications.js';
import { HostKeyProvider } from '../apps/api/src/host-key-provider.js';

class Native extends EventEmitter {
  show = vi.fn();
  close = vi.fn();
}
const batch = () => ({
  accountId: newEntityId(),
  policy: { quiet: false, paused: false },
  notifications: [{ id: newEntityId(), sessionId: newEntityId(), questionId: null, announce: true }]
});
function world() {
  let now = 1000;
  const notifications: Native[] = [];
  const open = vi.fn();
  const create = vi.fn(() => {
    const n = new Native();
    notifications.push(n);
    return n;
  });
  const native = new CompanionSystemNotifications({
    supported: () => true,
    create,
    open,
    now: () => now
  });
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
it('accepts only bounded account and entity references, never native paths, routes or content', () => {
  const input = batch();
  expect(companionNotificationBatchSchema.safeParse(input).success).toBe(true);
  for (const value of [
    { ...input, accountId: null },
    { ...input, route: 'file:///tmp/private' },
    { ...input, policy: { quiet: false, paused: true } },
    { ...input, notifications: [{ ...input.notifications[0], body: 'sensitive' }] },
    { ...input, notifications: [input.notifications[0], input.notifications[0]] },
    { ...input, notifications: Array.from({ length: 33 }, () => batch().notifications[0]) }
  ])
    expect(companionNotificationBatchSchema.safeParse(value).success).toBe(false);
});
it('waits for native show, deduplicates and navigates only to the exact session', async () => {
  const w = world(),
    input = batch();
  expect((await w.native.sync(input)).shown).toEqual([]);
  await w.native.sync(input);
  expect(w.create).toHaveBeenCalledOnce();
  expect(w.create).toHaveBeenCalledWith({ title: '考拉', body: '有新的结果或待处理事项' });
  w.notifications[0]!.emit('show');
  expect((await w.native.sync(input)).shown).toEqual([input.notifications[0]!.id]);
  w.notifications[0]!.emit('click');
  expect(w.open).toHaveBeenCalledWith(`/session/${input.notifications[0]!.sessionId}?panel=goals`);
  await w.native.sync({ accountId: newEntityId(), notifications: [] });
  w.open.mockClear();
  w.notifications[0]!.emit('click');
  expect(w.open).not.toHaveBeenCalled();
});
it('clears stale delivery, respects durable acknowledgements, and bounds failure retries', async () => {
  const w = world(),
    input = batch();
  await w.native.sync(input);
  w.notifications[0]!.emit('failed');
  expect((await w.native.sync(input)).failed).toHaveLength(1);
  for (let n = 1; n < 20; n++) {
    w.time(1000 + n * 15000);
    await w.native.sync(input);
  }
  expect(w.create).toHaveBeenCalledOnce();
  w.time(301000);
  await w.native.sync(input);
  expect(w.create).toHaveBeenCalledTimes(2);
  w.time(362000);
  w.notifications[1]!.emit('click');
  expect(w.open).not.toHaveBeenCalled();
  await w.native.sync({
    ...input,
    notifications: input.notifications.map((item) => ({ ...item, announce: false }))
  });
  expect(w.create).toHaveBeenCalledTimes(2);
});
it('does not send an unsupported operation to an older host and validates native receipts', async () => {
  const request = vi.fn(async (op: string) => (op === 'host.info' ? { protocol: 1 } : null));
  const provider = new HostKeyProvider({ transport: { request, close: async () => {} } });
  expect(await provider.syncCompanionNotifications(batch())).toEqual({
    supported: false,
    shown: [],
    failed: []
  });
  expect(request).toHaveBeenCalledTimes(1);
});
it('requires explicit delegation for device discovery and sealed continuation', () => {
  for (const tool of [
    'session.targets',
    'session.continue.remote',
    'session.delegations',
    'session.delegation.cancel'
  ]) {
    expect(companionTaskAllows(tool, [])).toBe(false);
    expect(companionTaskAllows(tool, [tool])).toBe(true);
  }
});

it('uses account quiet policy and imports a legacy host pause before clearing it', async () => {
  let legacyQuiet = true;
  const create = vi.fn(() => new Native());
  const consumeLegacyQuiet = vi.fn(async () => {
    legacyQuiet = false;
  });
  const host = new CompanionSystemNotifications({
    supported: () => true,
    legacyQuiet: () => legacyQuiet,
    consumeLegacyQuiet,
    create,
    open: vi.fn()
  });
  const input = batch();
  expect(await host.sync(input)).toEqual({
    supported: true,
    legacyQuiet: true,
    shown: [],
    failed: []
  });
  expect(create).not.toHaveBeenCalled();
  expect(consumeLegacyQuiet).not.toHaveBeenCalled();
  consumeLegacyQuiet.mockRejectedValueOnce(new Error('disk_full'));
  await expect(host.sync({ ...input, policy: { quiet: true, paused: true } })).rejects.toThrow(
    'disk_full'
  );
  expect(legacyQuiet).toBe(true);
  expect(await host.sync({ ...input, policy: { quiet: true, paused: true } })).toEqual({
    supported: true,
    shown: [],
    failed: []
  });
  expect(legacyQuiet).toBe(false);
  expect(create).not.toHaveBeenCalled();
  await host.sync(input);
  expect(create).toHaveBeenCalledOnce();
  await host.sync({ ...input, policy: { quiet: true, paused: false } });
  expect(create.mock.results[0]!.value.close).toHaveBeenCalledOnce();
  // A missing policy cannot accidentally resume old cached notifications.
  await host.sync({ accountId: input.accountId, notifications: input.notifications });
  expect(create).toHaveBeenCalledOnce();
  host.dispose();
});
