import { describe, expect, it } from 'vitest';
import { migratedSettingsHref } from './SettingsPage';

describe('migratedSettingsHref', () => {
  it.each([
    ['?section=authorizations', '/authorizations'],
    ['?section=external-agents', '/market/agents?tab=local'],
    ['?section=models', '/profile'],
    ['?section=model-access', '/profile/model-access'],
    ['?section=api-keys', '/profile/api-keys'],
    ['?section=notifications', '/notifications'],
    ['?section=memory', '/memory']
  ])('moves the retired settings section %s to %s', (search, expected) => {
    expect(migratedSettingsHref(search)).toBe(expected);
  });

  it('keeps current global settings sections in place', () => {
    expect(migratedSettingsHref('?section=appearance')).toBeUndefined();
    expect(migratedSettingsHref('?section=plugins')).toBeUndefined();
    expect(migratedSettingsHref('?section=account')).toBeUndefined();
    expect(migratedSettingsHref('?section=about')).toBeUndefined();
  });
});
