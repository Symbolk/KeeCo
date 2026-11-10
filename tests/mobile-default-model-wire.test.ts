import { describe, expect, it } from 'vitest';
import { nativeDefaultModelView } from '../apps/mobile/host/trusted-model-entries.js';
import { validateTrustedSettlement } from '../apps/mobile/src/trusted-abi.js';

describe('native default model wire projection', () => {
  it.each([
    { defaultModelId: 'auto', effectiveModelId: null, displayName: null, available: false },
    {
      defaultModelId: 'local/model',
      effectiveModelId: 'local/model',
      displayName: 'Local model',
      modelOrigin: 'local-personal' as const,
      modelAccessSource: 'self-connected' as const,
      i18n: undefined,
      available: true
    },
    {
      defaultModelId: 'connected/model',
      effectiveModelId: 'connected/model',
      displayName: 'Connected model',
      modelOrigin: 'cloud-personal' as const,
      modelAccessSource: 'account-authorized' as const,
      i18n: undefined,
      available: true
    }
  ])(
    'keeps unset, local and connected preferences valid without optional undefined members',
    (view) => {
      const result = nativeDefaultModelView(view);
      expect(Object.hasOwn(result, 'i18n')).toBe(false);
      expect(
        validateTrustedSettlement({ kind: 'completion', callId: 'test-default', ok: true, result })
          .ok
      ).toBe(true);
      expect(result.defaultModelId).toBe(view.defaultModelId);
      expect(result.modelOrigin).toBe('modelOrigin' in view ? view.modelOrigin : undefined);
      expect(result.modelAccessSource).toBe(
        'modelAccessSource' in view ? view.modelAccessSource : undefined
      );
      expect(result.effectiveModelId).toBe(view.effectiveModelId);
    }
  );

  it('retains actual localized asset names', () => {
    const i18n = { defaultLocale: 'zh-CN', translations: { 'en-US': { displayName: 'My model' } } };
    const result = nativeDefaultModelView({
      defaultModelId: 'auto',
      effectiveModelId: 'local/model',
      displayName: '我的模型',
      i18n,
      available: true
    });
    expect(result.i18n).toEqual(i18n);
    expect(
      validateTrustedSettlement({ kind: 'completion', callId: 'test-default', ok: true, result }).ok
    ).toBe(true);
  });
});
