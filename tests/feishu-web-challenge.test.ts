import { it, expect } from 'vitest';
import { createFeishuApi } from '../packages/plugins/src/builtin/connections/feishu/api.js';
import { createFeishuWebAuthorization } from '../packages/plugins/src/builtin/connections/feishu/web-auth.js';

const app = { clientId: 'cli_testabcd', clientSecret: 'isolated-app-secret' };
function auth(timing: Record<string, unknown>) {
  return createFeishuWebAuthorization(
    createFeishuApi(
      async () =>
        Response.json({
          device_code: 'isolated-device',
          user_code: 'isolated-user',
          verification_uri_complete:
            'https://accounts.feishu.cn/oauth/v1/device/verify?user_code=isolated-user',
          ...timing
        }),
      () => 1_000
    )
  );
}

it.each([
  {},
  { expires_in: 0 },
  { expire_in: 0, expires_in: 600 },
  { expires_in: -1 },
  { expires_in: 0.5 },
  { expires_in: 600, interval: 0 },
  { expires_in: 600, interval: -1 },
  { expires_in: 600, interval: 0.5 },
  { expires_in: 600, expire_in: 300 }
])(
  'refuses missing, invalid or conflicting platform timing instead of extending authorization: %j',
  async (timing) => {
    await expect(auth(timing).begin(app)).rejects.toThrow();
  }
);

it('uses the exact platform lifetime and only defaults an absent polling interval', async () => {
  expect(await auth({ expires_in: 120 }).begin(app)).toMatchObject({
    expiresAt: 121_000,
    interval: 5_000,
    nextPollAt: 6_000
  });
  expect(await auth({ expire_in: 30, interval: 3 }).begin()).toMatchObject({
    expiresAt: 31_000,
    interval: 3_000,
    nextPollAt: 4_000
  });
});
