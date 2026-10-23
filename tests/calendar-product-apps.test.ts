import { expect, it } from 'vitest';
import { calendarProductAppsSchema, resolveCalendarProductApps } from '@keeco/config';

it('accepts only public product registrations, not secrets or custom authorization endpoints', () => {
  const google = { clientId: 'isolated-product.apps.googleusercontent.com' };
  expect(resolveCalendarProductApps({ google })).toMatchObject({ google });
  expect(
    calendarProductAppsSchema.safeParse({ google: { ...google, clientSecret: 'secret' } }).success
  ).toBe(false);
  expect(
    calendarProductAppsSchema.safeParse({
      google: { ...google, authorizationEndpoint: 'https://example.test' }
    }).success
  ).toBe(false);
  expect(
    calendarProductAppsSchema.safeParse({ google: { clientId: 'not-a-google-app' } }).success
  ).toBe(false);
  expect(
    calendarProductAppsSchema.safeParse({ outlook: { clientId: 'not-an-entra-app' } }).success
  ).toBe(false);
  expect(calendarProductAppsSchema.safeParse({ feishu: { clientSecret: 'secret' } }).success).toBe(
    false
  );
});
