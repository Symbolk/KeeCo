import { expect, it } from 'vitest';
import {
  capabilityDetailHref,
  capabilitySettingsHref,
  legacyCapabilityHref,
  safeCapabilityReturn
} from './capabilityNavigation';
it('retains category and filters but removes stale selections and management tabs on return', () => {
  const result = capabilityDetailHref(
    'agents',
    { external: 'codex' },
    '/market/agents?search=docs&section=installed&app=old&tab=permissions'
  );
  const url = new URL(result, 'https://example.test');
  expect(url.pathname).toBe('/market/agents');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    search: 'docs',
    section: 'installed',
    external: 'codex'
  });
});
it('accepts only local capability return destinations', () => {
  for (const value of [
    'https://evil.test',
    '//evil.test',
    '/profile',
    '/market/../../profile',
    '/marketplace'
  ])
    expect(safeCapabilityReturn(value)).toBeUndefined();
  expect(capabilitySettingsHref('agents', { external: 'codex' }, 'https://evil.test')).toBe(
    '/market/agents?external=codex&panel=config'
  );
});

it('migrates saved configuration links without losing installation, filters or return context', () => {
  const destination = legacyCapabilityHref(
    '/settings/capabilities/plugins',
    '?plugin=docs&installation=install-id&q=docs&tab=permissions&returnTo=%2Fmarket%2Fplugins%3Fview%3Dinstalled'
  );
  const url = new URL(destination, 'https://example.test');
  expect(url.pathname).toBe('/market/plugins');
  expect(Object.fromEntries(url.searchParams)).toEqual({
    plugin: 'docs',
    installation: 'install-id',
    q: 'docs',
    tab: 'permissions',
    returnTo: '/market/plugins?view=installed',
    panel: 'config'
  });
});
it.each(['agents', 'plugins', 'skills', 'mcp'])(
  'migrates the old %s management list to installed content',
  (category) => {
    expect(legacyCapabilityHref(`/settings/capabilities/${category}`, '?q=docs')).toBe(
      `/market/${category}?q=docs&view=installed`
    );
  }
);
