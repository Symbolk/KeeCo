import { expect, it, vi } from 'vitest';
import { meetingClientUrl } from '@keeco/contracts';
import { createMeetingLauncher } from '../apps/desktop/src/meeting-launch.js';

it('constructs only the official meeting routes and preserves Feishu invitation passwords', () => {
  expect(meetingClientUrl('https://vc.feishu.cn/j/123456789?pwd=a%26b')).toBe(
    'lark://client/videochat/meetingno/join?no=123456789&pwd=a%26b'
  );
  expect(meetingClientUrl('https://meeting.tencent.com/dm/example', '12345678901')).toBe(
    'wemeet://page/inmeeting?meeting_code=12345678901'
  );
  for (const link of [
    'file:///tmp/a',
    'https://vc.feishu.cn.evil.test/j/123456789',
    'lark://client/chat/open',
    'https://vc.feishu.cn/j/not-a-meeting-number'
  ])
    expect(meetingClientUrl(link, '123456789')).toBeNull();
  expect(
    meetingClientUrl('https://meeting.tencent.com/s/example', '123&user_code=secret')
  ).toBeNull();
});

it('prefers a registered client and returns an OS request receipt', async () => {
  const host = {
    applicationForProtocol: vi.fn(() => 'Feishu'),
    openExternal: vi.fn(async () => {})
  };
  expect(await createMeetingLauncher(host)('https://vc.feishu.cn/j/123456789')).toEqual({
    requested: true,
    target: 'client'
  });
  expect(host.openExternal.mock.calls).toEqual([
    ['lark://client/videochat/meetingno/join?no=123456789']
  ]);
});

it('opens the unchanged official link when the client is absent or the meeting number is unavailable', async () => {
  const host = { applicationForProtocol: vi.fn(() => ''), openExternal: vi.fn(async () => {}) };
  const url = 'https://meeting.tencent.com/s/example';
  expect((await createMeetingLauncher(host)(url, '123456789')).target).toBe('web');
  expect(host.openExternal).toHaveBeenCalledWith(url);
  host.applicationForProtocol.mockReturnValue('Tencent Meeting');
  expect((await createMeetingLauncher(host)(url)).target).toBe('web');
  expect(host.openExternal).toHaveBeenCalledTimes(2);
});

it('recovers from a stale protocol registration but propagates failure when neither route opens', async () => {
  const url = 'https://vc.feishu.cn/j/123456789';
  const host = {
    applicationForProtocol: () => 'Feishu',
    openExternal: vi
      .fn()
      .mockRejectedValueOnce(new Error('missing app'))
      .mockResolvedValueOnce(undefined)
  };
  expect((await createMeetingLauncher(host)(url)).target).toBe('web');
  expect(host.openExternal.mock.calls).toEqual([
    ['lark://client/videochat/meetingno/join?no=123456789'],
    [url]
  ]);
  host.openExternal.mockRejectedValue(new Error('OS denied'));
  await expect(createMeetingLauncher(host)(url)).rejects.toThrow('OS denied');
});

it('does not query handlers or open external resources for unsafe input', async () => {
  const host = { applicationForProtocol: vi.fn(), openExternal: vi.fn() };
  await expect(createMeetingLauncher(host)('https://evil.test/')).rejects.toThrow(
    'meeting_open_denied'
  );
  expect(host.applicationForProtocol).not.toHaveBeenCalled();
  expect(host.openExternal).not.toHaveBeenCalled();
});
