import { describe, expect, it } from 'vitest';
import { migratedSettingsHref } from './SettingsPage';

describe('migratedSettingsHref', () => {
  it.each([
    ['?section=advanced', '/settings?section=preferences'],
    ['?section=authorizations', '/settings/capabilities/plugins'],
    ['?section=external-agents', '/market/agents?tab=local'],
    ['?section=models', '/settings/models'],
    ['?section=model-access', '/settings/models'],
    ['?section=api-keys', '/profile/api-keys'],
    ['?section=notifications', '/notifications'],
    ['?section=memory', '/memory']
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

it.each([
  ['#settings-appearance', 'appearance'],
  ['#settings-home-layout', 'appearance'],
  ['#settings-task-preferences', 'preferences'],
  ['#settings-document-operations', 'preferences'],
  ['#settings-decisions', 'preferences'],
  ['#settings-voice', 'voice'],
  ['#settings-performance', 'performance']
])('keeps the old settings bookmark %s reachable in its detail page', (hash, section) => {
  expect(migratedSettingsHref('', hash)).toBe(`/settings?section=${section}${hash}`);
  expect(migratedSettingsHref('?section=general&from=bookmark', hash)).toBe(
    `/settings?section=${section}&from=bookmark${hash}`
  );
});
