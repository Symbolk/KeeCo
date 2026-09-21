import { describe, expect, it } from 'vitest';
import { GATEWAY_ERROR_CODES, IDENTITY_ERROR_CODES } from './api/errorCodes';
import { setupI18n, type LanguageCode } from './i18n';

describe('backend error code translations', () => {
  it.each([
    ['zh-CN', '密码错误，请重新输入'],
    ['zh-TW', '密碼錯誤，請重新輸入'],
    ['en-US', 'Incorrect password. Try again.'],
    ['ja-JP', 'パスワードが正しくありません。もう一度入力してください'],
    ['ko-KR', '비밀번호가 올바르지 않습니다. 다시 입력해 주세요']
  ] as const)('translates E100002 in %s', async (language, expected) => {
    const i18n = setupI18n('zh-CN');
    await i18n.changeLanguage(language as LanguageCode);

    expect(i18n.t('errors.E100002')).toBe(expected);
  });

  it.each(['zh-CN', 'zh-TW', 'en-US', 'ja-JP', 'ko-KR'] as const)(
    'defines every published identity code in %s',
    async (language) => {
      const i18n = setupI18n('zh-CN');
      await i18n.changeLanguage(language as LanguageCode);

      for (const code of Object.values(IDENTITY_ERROR_CODES)) {
        expect(i18n.exists(`errors.${code}`, { lng: language }), code).toBe(true);
      }
    }
  );

  it.each(['zh-CN', 'zh-TW', 'en-US', 'ja-JP', 'ko-KR'] as const)(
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
      'zh-TW',
      '上游模型服務請求失敗，請稍後再試',
      '目前請求沒有可用的授權供應商路由，請聯絡管理員檢查模型路由設定'
    ],
    [
      'en-US',
      'The upstream model service request failed. Try again later.',
      'No authorized provider route is available for this request. Ask an administrator to check the model route configuration.'
    ],
    [
      'ja-JP',
      '上流モデルサービスへのリクエストに失敗しました。しばらくしてから再試行してください',
      'このリクエストで利用できる承認済みプロバイダールートがありません。管理者にモデルルート設定の確認を依頼してください'
    ],
    [
      'ko-KR',
      '상위 모델 서비스 요청에 실패했습니다. 잠시 후 다시 시도해 주세요',
      '이 요청에 사용할 수 있는 승인된 공급자 라우트가 없습니다. 관리자에게 모델 라우트 설정 확인을 요청해 주세요'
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
    ['zh-TW', '密碼錯誤，請重新輸入，剩餘重試次數（3/5），896 秒後重置'],
    ['en-US', 'Incorrect password. Try again. Remaining attempts (3/5); resets in 896s.'],
    [
      'ja-JP',
      'パスワードが正しくありません。もう一度入力してください 残り試行回数（3/5）、896秒後にリセットされます'
    ],
    [
      'ko-KR',
      '비밀번호가 올바르지 않습니다. 다시 입력해 주세요 남은 재시도 횟수(3/5), 896초 후 초기화됩니다'
    ]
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
