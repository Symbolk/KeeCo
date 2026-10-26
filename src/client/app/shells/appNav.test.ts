import { describe, expect, it } from 'vitest';
import {
  appNavItems,
  appNavSelectedKey,
  isAppRootNavActive,
  isAppSettingsPath,
  settingsReturnPath
} from './appNav';

describe('appNav', () => {
  it('reserves the main navigation for conversations, files and automation', () => {
    expect(appNavItems.map((item) => item.key)).toEqual(['session', 'files', 'automation']);
    for (const path of [
      '/memory',
      '/notifications',
      '/authorizations',
      '/market/skills',
      '/knowledge',
      '/matters'
    ]) {
      expect(appNavSelectedKey(path)).toBeUndefined();
    }
  });
  it('keeps conversations and files active on their nested routes', () => {
    expect(appNavSelectedKey('/session')).toBe('session');
    expect(appNavSelectedKey('/session/server-issued-id')).toBe('session');
    expect(appNavSelectedKey('/files')).toBe('files');
    expect(appNavSelectedKey('/files/project')).toBe('files');
  });
  it('keeps automation authoring and legacy purpose links on the automation item', () => {
    const automation = appNavItems.find((item) => item.key === 'automation')!;
    expect(isAppRootNavActive(automation, '/', '?purpose=automation')).toBe(true);
    expect(appNavSelectedKey('/automations')).toBe('automation');
    expect(appNavSelectedKey('/automations/edit')).toBe('automation');
  });
  it('recognizes the settings route and rejects unsafe return destinations', () => {
    expect(isAppSettingsPath('/settings')).toBe(true);
    expect(isAppSettingsPath('/settings/')).toBe(true);
    expect(isAppSettingsPath('/profile')).toBe(false);
    expect(settingsReturnPath('/market/agents')).toBe('/market/agents');
    expect(settingsReturnPath('/?cid=abc')).toBe('/?cid=abc');
    for (const value of [
      '/settings',
      '/settings?section=account',
      'https://example.com',
      '//evil.example',
      undefined
    ])
      expect(settingsReturnPath(value)).toBe('/');
  });
});
