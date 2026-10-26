import { expect, it, vi } from 'vitest';
import { newEntityId } from '@keeco/ids';
import { discoverCalendars } from '../packages/plugins/src/builtin/meeting-agenda/discovery.js';
it('discovers only supported meeting providers and retains per-provider failure state', async () => {
  const connectionId = newEntityId();
  const result = await discoverCalendars({
    accountId: newEntityId(),
    sources: [],
    validate: async () => {},
    providers: {
      feishu: {
        status: async () => ({
          connections: [{ id: connectionId, label: '飞书', status: 'active' }]
        }),
        calendars: async () => ({ calendars: [{ id: 'primary', title: '我的会议' }] })
      },
      'tencent-meeting': {
        status: async () => {
          throw new Error('private failure');
        },
        calendars: vi.fn()
      }
    }
  });
  expect(result.providers).toEqual([
    { provider: 'feishu', state: 'ready' },
    { provider: 'tencent-meeting', state: 'failed' }
  ]);
  expect(result.calendars).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain('private failure');
});
it('does not return discovered calendars after account revocation', async () => {
  let revoked = false;
  await expect(
    discoverCalendars({
      accountId: newEntityId(),
      sources: [],
      validate: async () => {
        if (revoked) throw new Error('revoked');
      },
      providers: {
        feishu: {
          status: async () => {
            revoked = true;
            return { connections: [] };
          },
          calendars: vi.fn()
        }
      }
    })
  ).rejects.toThrow('revoked');
});
