import { expect, it } from 'vitest';
import { AUTH_METHOD_IDS, authStepInputSchema, authStepSchema } from '@keeco/contracts';

it('declares the client credentials method identity', () => {
  expect(AUTH_METHOD_IDS).toContain('client-credentials');
});
it('declares an explicit confirmation step without credential fields', () => {
  const step = {
    kind: 'confirm',
    title: '授权外部应用',
    description: '使用当前应用身份申请所列权限。'
  };
  expect(authStepSchema.parse(step)).toEqual(step);
  expect(authStepInputSchema.parse({ kind: 'confirm' })).toEqual({ kind: 'confirm' });
  for (const invalid of [
    { ...step, title: '' },
    { ...step, description: '' },
    { ...step, title: 'x'.repeat(121) },
    { ...step, description: 'x'.repeat(2001) },
    { ...step, clientSecret: 'must-not-cross-ui' },
    { kind: 'confirm' }
  ])
    expect(authStepSchema.safeParse(invalid).success).toBe(false);
  expect(
    authStepInputSchema.safeParse({ kind: 'confirm', grantedScopes: ['forged'] }).success
  ).toBe(false);
});
