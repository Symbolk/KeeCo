import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { discoverCalendars } from '../packages/plugins/src/builtin/meeting-agenda/discovery.js';

it('discovers authorized calendars without credentials or events, preserves disabled choices and isolates provider failures', async () => {
  const accountId = newEntityId(),
    connectionId = newEntityId(),
    sourceId = newEntityId();
  const calendars = vi.fn(async () => ({ calendars: [{ id: 'shared', title: '项目日历' }] }));
  const result = await discoverCalendars({
    accountId,
    validate: async () => {},
    sources: [
      {
        id: sourceId,
        provider: 'google',
        label: '旧名称',
        enabled: false,
        connection: 'connected',
        createdAt: new Date().toISOString(),
        providerCalendar: { connectionId, calendarId: 'shared' }
      }
    ],
    systemCalendar: async (request) => {
      expect(request.action).toBe('list');
      return {
        permission: 'granted',
        calendars: [{ id: 'system-work', title: '工作日历', account: '系统账号' }]
      };
    },
    providers: {
      google: {
        status: async (id) => {
          expect(id).toBe(accountId);
          return {
            configured: true,
            connections: [
              { id: connectionId, label: '已授权 Google', status: 'active' },
              { id: newEntityId(), label: '已撤销', status: 'revoked' }
            ]
          };
        },
        calendars
      },
      feishu: { status: async () => ({ configured: false, connections: [] }), calendars: vi.fn() },
      outlook: {
        status: async () => {
          throw new Error('private provider details');
        },
        calendars: vi.fn()
      }
    }
  });
  expect(calendars).toHaveBeenCalledExactlyOnceWith(accountId, connectionId);
  expect(result.calendars).toHaveLength(2);
  expect(result.calendars.find((item) => item.reference.provider === 'google')).toMatchObject({
    sourceId,
    enabled: false,
    title: '项目日历'
  });
  expect(result.providers).toEqual(
    expect.arrayContaining([
      { provider: 'feishu', state: 'configure' },
      { provider: 'outlook', state: 'failed' },
      { provider: 'system-calendar', state: 'ready' },
      { provider: 'dingtalk', state: 'unavailable' }
    ])
  );
  expect(JSON.stringify(result)).not.toContain('private provider details');
});

it('does not request OS permission automatically or return results after account revocation', async () => {
  let revoked = false;
  const options = {
    accountId: newEntityId(),
    sources: [],
    providers: {},
    validate: async () => {
      if (revoked) throw new Error('revoked');
    },
    systemCalendar: vi.fn(async () => ({ permission: 'not-determined' as const }))
  };
  const result = await discoverCalendars(options);
  expect(result.providers).toContainEqual({ provider: 'system-calendar', state: 'authorize' });
  expect(options.systemCalendar).toHaveBeenCalledExactlyOnceWith({ action: 'list' });
  options.systemCalendar.mockImplementation(async () => {
    revoked = true;
    return { permission: 'not-determined' };
  });
  await expect(discoverCalendars(options)).rejects.toThrow('revoked');
});
