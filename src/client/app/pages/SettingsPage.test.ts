import { describe, expect, it } from 'vitest';
import { migratedSettingsHref } from './SettingsPage';

describe('migratedSettingsHref', () => {
  it.each([
    ['?section=authorizations', '/settings/capabilities/plugins'],
    ['?section=external-agents', '/market/agents?tab=local'],
    ['?section=models', '/settings/models'],
    ['?section=model-access', '/settings/models'],
    ['?section=api-keys', '/profile/api-keys'],
    ['?section=notifications', '/notifications'],
    ['?section=memory', '/memory'],
    ['?section=downloads', '/settings?section=about']
  ])('moves the retired settings section %s to %s', (search, expected) => {
    expect(migratedSettingsHref(search)).toBe(expected);
  });

  it('keeps current global settings sections in place', () => {
    expect(migratedSettingsHref('?section=appearance')).toBeUndefined();
    expect(migratedSettingsHref('?section=plugins')).toBe('/market/plugins');
    expect(migratedSettingsHref('?section=account')).toBe('/profile');
    expect(migratedSettingsHref('?section=about')).toBeUndefined();
  });
});
