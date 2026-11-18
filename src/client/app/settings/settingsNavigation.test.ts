import { expect, it } from 'vitest';
import {
  settingsSectionFor,
  isSettingsManagedPath,
  translatedSettingsGroups
} from './settingsNavigation';

it.each([
  ['/market/plugin', 'plugins'],
  ['/market/skill', 'skills'],
  ['/market/agent', 'agents'],
  ['/market/workflow', 'workflows'],
  ['/market/models/detail', 'models'],
  ['/market/agents/detail', 'agents'],
  ['/market/workflows/detail', 'workflows'],
  ['/settings/capabilities/plugins', 'capability-plugins']
])('retains the settings category for nested destination %s', (path, section) => {
  expect(settingsSectionFor(path)).toBe(section);
});

it.each(['appearance', 'preferences', 'voice', 'performance', 'collaboration', 'decisions'])(
  'keeps the previous %s link in the consolidated general item',
  (section) => expect(settingsSectionFor('/settings', `?section=${section}`)).toBe('general')
);

it('exposes the existing connection page on desktop and native mobile', () => {
  expect(isSettingsManagedPath('/profile/connections')).toBe(true);
  expect(
    translatedSettingsGroups({ native: true, local: true })
      .flatMap((g) => g.items)
      .some((i) => String(i.id) === 'connections')
  ).toBe(true);
});

it.each([{ local: true }, { native: true }, { native: true, local: true }])(
  'does not expose account-only destinations for a client host: %j',
  (options) => {
    const groups = translatedSettingsGroups(options);
    const destinations = groups.flatMap((group) => group.items.map((item) => item.href));
    expect(destinations).not.toContain('/profile');
    expect(destinations).not.toContain('/profile/api-keys');
    expect(destinations).not.toContain('/profile/token');
    expect(destinations).not.toContain('/profile/billing');
    expect(destinations).toContain('/profile/devices');
    expect(destinations).toContain('/profile/connections');
  }
);

it('keeps the account and account resource destinations for Web', () => {
  const destinations = translatedSettingsGroups().flatMap((group) =>
    group.items.map((item) => item.href)
  );
  expect(destinations).toContain('/profile');
  expect(destinations).toContain('/profile/api-keys');
  expect(destinations).toContain('/profile/token');
  expect(destinations).toContain('/profile/billing');
});

it('exposes a dedicated model destination on Web, desktop and native hosts', () => {
  for (const options of [{}, { native: true, local: true }]) {
    expect(
      translatedSettingsGroups(options)
        .flatMap((group) => group.items)
        .some((item) => item.href === '/settings/models')
    ).toBe(true);
  }
  expect(isSettingsManagedPath('/settings/models')).toBe(true);
  expect(settingsSectionFor('/settings/models')).toBe('models');
  expect(settingsSectionFor('/profile/model-access')).toBe('models');
});

it.each(['agents', 'plugins', 'skills', 'mcp'])(
  'exposes %s management on all hosts without conflating discovery',
  (category) => {
    const path = `/settings/capabilities/${category}`;
    expect(isSettingsManagedPath(path)).toBe(true);
    expect(isSettingsManagedPath(`/market/${category}`)).toBe(false);
    expect(settingsSectionFor(path)).toBe(`capability-${category}`);
    for (const options of [{}, { native: true }])
      expect(
        translatedSettingsGroups(options)
          .flatMap((group) => group.items)
          .some((item) => item.href === path)
      ).toBe(true);
  }
);

it('keeps permissions within each capability and exposes no authorization overview', () => {
  for (const options of [{}, { local: true }, { native: true }]) {
    const items = translatedSettingsGroups(options).flatMap((group) => group.items);
    expect(items.some((item) => item.id === 'authorizations')).toBe(false);
    expect(items.some((item) => item.href === '/settings/capabilities/applications')).toBe(false);
  }
});

it('uses the App groups for the personal desktop while retaining category resolution for old routes', () => {
  expect(translatedSettingsGroups({ local: true }).map((group) => group.label)).toEqual([
    '基础设置',
    '设备与连接',
    '关于'
  ]);
  expect(
    translatedSettingsGroups({ local: true }).flatMap((group) => group.items.map((item) => item.id))
  ).toEqual(['general', 'companion', 'notifications', 'devices', 'connections', 'about']);
  expect(settingsSectionFor('/settings/models')).toBe('models');
  expect(settingsSectionFor('/settings/capabilities/plugins')).toBe('capability-plugins');
});
