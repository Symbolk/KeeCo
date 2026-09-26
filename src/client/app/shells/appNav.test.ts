import { describe, expect, it } from 'vitest';
import {
  appNavItems,
  appNavSelectedKey,
  isAppRootNavActive,
  isAppSettingsPath,
  settingsReturnPath
} from './appNav';

describe('appNav', () => {
  it('omits matters from the main navigation', () => {
    expect(appNavItems.some((item) => item.key === 'matters')).toBe(false);
    expect(appNavSelectedKey('/matters/matter-1')).toBeUndefined();
  });
  it('places capability conversion before the marketplace in the main menu', () => {
    const keys = appNavItems.map((item) => item.key);

    expect(keys.indexOf('conversion')).toBeLessThan(keys.indexOf('market'));
  });

  it('marks marketplace routes including legacy skill and plugin paths as active', () => {
    const market = appNavItems.find((item) => item.key === 'market');
    expect(market).toBeTruthy();
    expect(isAppRootNavActive(market!, '/market')).toBe(true);
    expect(isAppRootNavActive(market!, '/market/agents')).toBe(true);
    expect(isAppRootNavActive(market!, '/market/skills')).toBe(true);
    expect(isAppRootNavActive(market!, '/market/plugins')).toBe(true);
    expect(isAppRootNavActive(market!, '/market/skill')).toBe(true);
    expect(isAppRootNavActive(market!, '/market/plugin')).toBe(true);
    expect(isAppRootNavActive(market!, '/aaas')).toBe(true);
    expect(isAppRootNavActive(market!, '/aaas/launch/agent-1')).toBe(true);
    expect(isAppRootNavActive(market!, '/skills')).toBe(true);
    expect(isAppRootNavActive(market!, '/plugins')).toBe(true);
    expect(isAppRootNavActive(market!, '/memory')).toBe(false);
  });

  it('treats the workbench home as the new-collaboration entry', () => {
    const home = appNavItems.find((item) => item.key === 'new-collaboration');
    expect(isAppRootNavActive(home!, '/')).toBe(false);
    expect(isAppRootNavActive(home!, '/agent')).toBe(true);
    expect(isAppRootNavActive(home!, '/aaas')).toBe(false);
    expect(isAppRootNavActive(home!, '/', '?cid=collaboration-1')).toBe(false);
    expect(isAppRootNavActive(home!, '/agent', '?id=grant-primary&cid=collaboration-1')).toBe(
      false
    );
    expect(appNavSelectedKey('/')).toBe('desktop');
    expect(home?.to).toBe('/agent');
    expect(appNavSelectedKey('/', '?cid=collaboration-1')).toBeUndefined();
    expect(appNavSelectedKey('/', '?purpose=conversion')).toBe('conversion');
    expect(appNavSelectedKey('/', '?purpose=automation')).toBe('automation');
    expect(appNavSelectedKey('/market/skills')).toBe('market');
  });

  it('treats only the settings route as the swappable settings sidebar', () => {
    expect(isAppSettingsPath('/settings')).toBe(true);
    expect(isAppSettingsPath('/settings/')).toBe(true);
    expect(isAppSettingsPath('/profile')).toBe(false);
    expect(isAppSettingsPath('/notifications')).toBe(false);
  });

  it('returns to the previous app path and rejects settings or unsafe origins', () => {
    expect(settingsReturnPath('/market/agents')).toBe('/market/agents');
    expect(settingsReturnPath('/?cid=abc')).toBe('/?cid=abc');
    expect(settingsReturnPath('/settings')).toBe('/');
    expect(settingsReturnPath('/settings?section=account')).toBe('/');
    expect(settingsReturnPath('https://example.com')).toBe('/');
    expect(settingsReturnPath('//evil.example')).toBe('/');
    expect(settingsReturnPath(undefined)).toBe('/');
  });

  it('selects the notification center as its own user-layout entry', () => {
    const notifications = appNavItems.find((item) => item.key === 'notifications');

    expect(notifications?.to).toBe('/notifications');
    expect(isAppRootNavActive(notifications!, '/notifications')).toBe(true);
    expect(appNavSelectedKey('/notifications')).toBe('notifications');
  });

  it('keeps purpose-based and legacy conversion routes on the conversion nav item', () => {
    const conversion = appNavItems.find((item) => item.key === 'conversion');
    expect(conversion?.to).toBe('/?purpose=conversion');
    expect(isAppRootNavActive(conversion!, '/', '?purpose=conversion')).toBe(true);
    expect(isAppRootNavActive(conversion!, '/', '?purpose=conversion&cid=collab-1')).toBe(true);
    expect(isAppRootNavActive(conversion!, '/asset-conversion')).toBe(true);
    expect(isAppRootNavActive(conversion!, '/asset-conversion/create?kind=skill')).toBe(true);
    expect(
      isAppRootNavActive(conversion!, '/asset-conversion/create?kind=agent&cid=collab-1')
    ).toBe(true);
    expect(appNavSelectedKey('/asset-conversion/create?kind=plugin')).toBe('conversion');
  });

  it('keeps automation authoring on the automation nav item', () => {
    const automation = appNavItems.find((item) => item.key === 'automation');
    expect(isAppRootNavActive(automation!, '/', '?purpose=automation')).toBe(true);
    expect(isAppRootNavActive(automation!, '/', '?purpose=automation&cid=collab-1')).toBe(true);
  });
});
