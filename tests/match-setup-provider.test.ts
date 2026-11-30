import { expect, it } from 'vitest';
import { matchSetupProvider } from '../packages/contracts/src/omniroute/match-setup-provider.js';

it('matches a catalog provider when the entered base omits its version', () => {
  expect(matchSetupProvider('https://api.openai.com')?.id).toBe('openai');
  expect(matchSetupProvider('https://open.bigmodel.cn/api/paas/')?.id).toBe('bigmodel');
  expect(matchSetupProvider('https://ark.cn-beijing.volces.com/api/coding')?.id).toBe(
    'volcengine-coding-plan'
  );
  expect(matchSetupProvider('https://generativelanguage.googleapis.com')?.id).toBe('gemini');
});

it('matches an unversioned catalog provider when the entry adds /v1', () => {
  expect(matchSetupProvider('https://api.deepseek.com/v1')?.id).toBe('deepseek');
});

it('does not treat a different version as the same provider', () => {
  expect(matchSetupProvider('https://generativelanguage.googleapis.com/v1')).toBeUndefined();
  expect(matchSetupProvider('https://open.bigmodel.cn/api/paas/v1')).toBeUndefined();
  expect(matchSetupProvider('https://unknown.example/v1')).toBeUndefined();
});
