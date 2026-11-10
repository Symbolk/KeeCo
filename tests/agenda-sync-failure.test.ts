import { expect, it } from 'vitest';
import { agendaSyncFailure } from '../packages/plugins/src/builtin/meeting-agenda/sync-failure.js';

it('retains actionable categories without exposing remote error payloads', () => {
  expect(agendaSyncFailure(Object.assign(new Error('token=private'), { statusCode: 401 }))).toEqual(
    { syncErrorKind: 'authorization', syncError: '日历授权已失效，请重新连接。' }
  );
  expect(
    agendaSyncFailure(new Error('fetch failed', { cause: new Error('ECONNRESET') }))
  ).toMatchObject({ syncErrorKind: 'network' });
  expect(
    agendaSyncFailure(
      Object.assign(new Error('cli failure'), {
        calendarCliPublicMessage: '腾讯会议客户端未安装，请安装后重试。'
      })
    )
  ).toMatchObject({ syncError: '腾讯会议客户端未安装，请安装后重试。' });
  expect(agendaSyncFailure(new Error('remote body with private token'))).toEqual({
    syncErrorKind: 'provider',
    syncError: '日历服务未返回有效日程，请稍后重试。'
  });
});
