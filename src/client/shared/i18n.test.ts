import { describe, expect, it } from 'vitest';
import { GATEWAY_ERROR_CODES, IDENTITY_ERROR_CODES } from './api/errorCodes';
import { setupI18n, type LanguageCode } from './i18n';
describe('backend error code translations', () => {
  it.each([
    ['zh-CN', '密码错误，请重新输入'],
    ['en-US', 'Incorrect password. Try again.']
  ] as const)('translates E100002 in %s', async (language, expected) => {
    const i18n = setupI18n('zh-CN');
    await i18n.changeLanguage(language as LanguageCode);
    expect(i18n.t('errors.E100002')).toBe(expected);
  });
  it.each(['zh-CN', 'en-US'] as const)(
    'defines every published identity code in %s',
    async (language) => {
      const i18n = setupI18n('zh-CN');
      await i18n.changeLanguage(language as LanguageCode);
      for (const code of Object.values(IDENTITY_ERROR_CODES)) {
        expect(i18n.exists(`errors.${code}`, { lng: language }), code).toBe(true);
      }
    }
  );
  it.each(['zh-CN', 'en-US'] as const)(
    'defines every published gateway code in %s',
    async (language) => {
      const i18n = setupI18n('zh-CN');
      await i18n.changeLanguage(language as LanguageCode);
      for (const code of Object.values(GATEWAY_ERROR_CODES)) {
        expect(i18n.exists(`errors.${code}`, { lng: language }), code).toBe(true);
      }
    }
  );
  it.each([
    [
      'zh-CN',
      '上游模型服务请求失败，请稍后重试',
      '当前请求没有可用的授权供应商路由，请联系管理员检查模型路由配置'
    ],
    [
      'en-US',
      'The upstream model service request failed. Try again later.',
      'No authorized provider route is available for this request. Ask an administrator to check the model route configuration.'
    ]
  ] as const)(
    'distinguishes an upstream error from a missing authorized route in %s',
    async (language, upstreamError, noAuthorizedRoute) => {
      const i18n = setupI18n('zh-CN');
      await i18n.changeLanguage(language as LanguageCode);
      expect(i18n.t('errors.E200006')).toBe(upstreamError);
      expect(i18n.t('errors.E200011')).toBe(noAuthorizedRoute);
    }
  );
  it('defines one shared gateway code for upstream errors', () => {
    const codes = GATEWAY_ERROR_CODES as Record<string, string>;
    expect(codes.upstreamError).toBe('E200006');
    expect(codes.providerUnavailable).toBeUndefined();
  });
  it.each([
    ['zh-CN', '密码错误，请重新输入，剩余重试次数（3/5），896 秒后重置'],
    ['en-US', 'Incorrect password. Try again. Remaining attempts (3/5); resets in 896s.']
  ] as const)('formats login attempt feedback in %s', async (language, expected) => {
    const i18n = setupI18n('zh-CN');
    await i18n.changeLanguage(language as LanguageCode);
    const message = i18n.t('errors.E100002');
    expect(
      i18n.t('errors.loginAttemptFeedback', {
        message,
        remaining: 3,
        maximum: 5,
        retryAfterSeconds: 896
      })
    ).toBe(expected);
  });
});
describe('analysis range translations', () => {
  it.each([
    ['zh-CN', ['今日', '本周', '本月', '本年']],
    ['en-US', ['Today', 'This week', 'This month', 'This year']]
  ] as const)('defines every analysis range label in %s', async (language, expected) => {
    const i18n = setupI18n('zh-CN');
    await i18n.changeLanguage(language as LanguageCode);
    expect(
      ['Today', 'Week', 'Month', 'Year'].map((suffix) => i18n.t(`common.dateRange${suffix}`))
    ).toEqual(expected);
  });
});
