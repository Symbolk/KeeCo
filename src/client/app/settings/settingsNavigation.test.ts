import { expect, it } from 'vitest';
import { settingsSectionFor } from './settingsNavigation';

it.each([
  ['/market/plugin', 'plugins'],
  ['/market/skill', 'skills'],
  ['/market/agent', 'agents'],
  ['/market/workflow', 'workflows'],
  ['/market/models/detail', 'models'],
  ['/market/agents/detail', 'agents'],
  ['/market/workflows/detail', 'workflows'],
  ['/profile/connections', 'connections']
])('retains the settings category for nested destination %s', (path, section) => {
  expect(settingsSectionFor(path)).toBe(section);
});

it.each(['appearance', 'preferences', 'voice', 'performance', 'collaboration', 'decisions'])(
  'keeps the previous %s link in the consolidated general item',
  (section) => expect(settingsSectionFor('/settings', `?section=${section}`)).toBe('general')
);
